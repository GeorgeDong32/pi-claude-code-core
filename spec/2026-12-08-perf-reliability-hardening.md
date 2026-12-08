# 核心性能与可靠性加固规格（热路径提速 + 故障面清零 + 预打包评估）

| 项 | 值 |
|---|---|
| 日期 | 2026-12-08 |
| 状态 | **Phase A 已实施、Phase B 步骤 1 已做（2026-12-08）**，提交 `c87becbf`（perf-bench）+ `b1cdc2ba`（W-PR1.1～1.4、W-PR2.1～2.5）；W-PR3 不采用（pi 在 reload/new/resume 前必发 `session_shutdown`，各模块已清理），W-PR4 步骤 2/3 暂不做（工具/命令须在工厂期注册，收益无基线）。前后数据见 PROGRESS.md |
| 前置基线 | `83d2ff9f`（Memory Phase 1 已落地）；`c488dde0`（Prompt Slimming Batch A/B 已落地） |
| 目标仓 | `pi-claude-code-core` |
| 宿主 | `@earendil-works/pi-coding-agent` 1.8.0 |
| 核心目标 | ① 热路径 CPU/同步 I/O 耗时降低 **60%–85%**（`message_update` 广播风暴、每回合 `SettingsManager.create`、重复规则合并与符号链接遍历）；② 清零 **5 类真实稳定性/竞态故障面**；③ Phase B 预打包 ESM 与冷模块懒加载降低启动与 `/reload` 峰值内存 |

---

## 0. 自审裁剪记录（先说清楚为什么不做某些项）

在正式落规格前，对初版规划逐项核验了源码与测试契约，**主动砍掉 3 项有风险或低收益改动**：

1. **不做 `protected-paths.ts` 受保护条目永久缓存**：`protected-writes.ts` 仅在低频 `write`/`edit` 上运行；若缓存 5 个受保护路径的 `realpathNearestExisting`，会话中新建指向 `.pi/rules` 的符号链接会被漏检，得不偿失。
2. **不做 `permission-forwarding.ts` 轮询器指数退避**：`createForwardingPoller` 已有 `statSync(dir).mtimeMs` 短路（~3 µs/次），且 `permission-forwarding.test.ts` 钉死了轮询节奏；改退避会增加子代理权限确认延迟并破坏既有测试。保留对 **`pollForwardedResponse` 补齐 `AbortSignal`** 的真实可靠性修复。
3. **不用 250 ms 定时器节流 `message_update`，改用纯值等值去重**：`working-stats.ts` 已在流式期间返回缓存对象；纯值等值短路零定时器、零异步竞态、与 `test/contracts/globalthis.test.ts` 完全兼容。

---

## 1. Phase A：热路径提速与稳定性清零（零架构风险，直接实施）

### W-PR1：热路径速度优化（消除流式风暴与高频同步 I/O）

#### 1.1 `stats-presenter.ts` 等值去重，终结 `message_update` 广播风暴
- **位置**：`extensions/modes/stats-presenter.ts:68-74`、`extensions/modes/index.ts:540`
- **根因**：`message_update` 在流式输出期间每秒触发 30–100 次；虽然 `workingStats.snapshot()` 命中缓存返回同一份数据，但 `refreshWorkingMessage()` 仍每次调用 `deps.publishCapability(...)` → `coreBus().publish(...)` → 递归 `deepFreeze()` 整棵总线快照树 → 触发全部监听器和 `fallbackAdapter.onSnapshot()`。
- **改动**：
  - 在 `createStatsPresenter` 内部维护 `lastPublishedStats: string | undefined` 与 `lastPublishedUsageKey: string | undefined`（拼装 `input|output|cacheRead|cacheWrite|cost|tps|ctxTokens|ctxPercent|contextWindow`）。
  - `refreshWorkingMessage()` 计算出 `stats` 与 `usageKey` 后，若两者均与上次完全一致且非 `reset()` 后首次发布，直接 `return`（跳过 `publishCapability` 与 `fallbackAdapter.onSnapshot`）。
  - `reset()` 与 `invalidate()` 时清零 `lastPublishedStats` / `lastPublishedUsageKey`，确保会话切换、首条 `message_update`（`globalthis.test.ts`）和压缩后必发一次。

#### 1.2 `compaction/index.ts` 缓存 `SettingsManager` 读取，消除每回合同步读盘
- **位置**：`extensions/compaction/index.ts:116-133`（`nativeCompactionEnabled`、`thresholdOf`）
- **根因**：每次 `turn_end`、`agent_before_settle`、以及每次 `measure()` 埋点都调用 `SettingsManager.create(ctx.cwd, agentDirOf(ctx))`，同步读取并解析全局与项目两份 `settings.json`。
- **改动**：
  - 封装 `cachedPiSettings(cwd, agentDir)`：以 `${cwd}\0${agentDir}` + 全局/项目两份 `settings.json` 的 `mtimeMs` 指纹为 key 缓存 `SettingsManager` 实例（上限 8 条，文件不存在时指纹记 `-1`）。
  - `session_start` / `session_shutdown` 时清空该缓存；文件被外部修改时 `mtimeMs` 变化自动穿透重建，保持热更新语义 100% 一致。

#### 1.3 `permissions-loader.ts` 按文件指纹缓存合并规则
- **位置**：`extensions/modes/permissions-loader.ts:79-85`（`loadMergedPermissionRules`）
- **根因**：每次 `before_agent_start`（每轮用户发言）均重新解析并合并 `global` + `project` + `local` 三份规则。
- **改动**：按 `cwd` 与三份规则文件的 `mtimeMs:size` 指纹缓存合并结果（上限 16 条，写入接口 `writePermissionsToFile` / `writeProjectPermissionsFile` / `writeGlobalPermissionsConfig` 调用时主动失效缓存），未修改时直接返回缓存数组（只读副本或冻结数组，防外部误改）。

#### 1.4 `path-safety.ts` 优化 `pathEscapesCwdViaSymlink` 减少重复 `realpathSync`
- **位置**：`extensions/modes/path-safety.ts:44-63`
- **根因**：当前在每次文件工具调用时对 `cwdAbs` 调 `realpathSync` 并逐级向上对每个路径段调 `existsSync` + `realpathSync`。
- **改动**：使用 `realpathNearestExisting(target)` 单次解析目标路径，并对 `realCwd` 做轻量 `mtimeMs`/小上限缓存（保留既有安全语义：若目标解析结果不等于 `realCwd` 且不以 `realCwd + path.sep` 开头，返回 `true`）。

---

### W-PR2：稳定性与可靠性加固（清零 5 类真实故障面）

#### 2.1 `goal.ts` 事件钩子补齐 fail-open 隔离
- **位置**：`extensions/goal/goal.ts`（`session_start`、`session_tree`、`before_agent_start`、`turn_end`、`agent_end`、`session_shutdown`）
- **改动**：为上述事件处理器补齐顶层 `try/catch`（与 `compaction` / `observation-pack` 同口径），异常时打单行 `console.warn("[pi-goal] <event> failed open:", err)` 而不中断宿主回合（`before_agent_start` 异常时仍尽量返回带 `GOAL_MODE_SKELETON` 的系统提示或 `undefined`，绝不抛未捕获异常）。

#### 2.2 `goal-files.ts` 原子写入防碰撞与残骸清理
- **位置**：`extensions/goal/storage/goal-files.ts:86-90`（`atomicWriteGoalFile`）
- **改动**：将临时文件名从 `${filePath}.${process.pid}.${Date.now()}.tmp` 改为 `${filePath}.${process.pid}.${randomUUID()}.tmp`，并在 `writeFileSync`/`renameSync` 失败的 `catch` 中执行 `try { fs.unlinkSync(tempPath); } catch {}` 后重抛（与 `lib/settings.ts#writeJsonAtomic` 一致）。

#### 2.3 `permission-forwarding.ts` 轮询接入 `AbortSignal`
- **位置**：`extensions/modes/permission-forwarding.ts:173-207`（`pollForwardedResponse`）及调用方 `extensions/modes/approval-flow.ts:165`
- **改动**：
  - `pollForwardedResponse` 的 `opts` 增加可选 `signal?: AbortSignal`。
  - 每次循环及 `sleep(pollIntervalMs)` 期间监听 `signal`：一旦 aborted 立即终止等待、尝试清理未消费的 request 文件并返回 `null`（不再空转最长 10 分钟）。
  - `approval-flow.ts` 调用时透传 `ctx.signal`。

#### 2.4 `compaction/index.ts` 修复 `regenerateNow` 代次竞态
- **位置**：`extensions/compaction/index.ts:436-520`
- **改动**：`regenerateNow` 在 `await Promise.race([outcomePromise, deadlinePromise])` 返回后，显式校验 `if (generation !== runtime.state.generation) return undefined;`（当前第 504 行只有 `void generation;` 占位），防止在 `session_tree` / `session_start` 切换分支后返回陈旧摘要。

#### 2.5 `review/src/tool-wrapper.ts` 报告直出兜底 + `adjudication-parity.test.ts` 环境解耦
- **`extensions/review/src/tool-wrapper.ts:56`**：将 `pi.sendMessage(...)` 包入 `try/catch`；若宿主发送失败，在 tool result 中直接回退返回 `result.markdown`，确保用户不会丢报告。
- **`test/lib/adjudication-parity.test.ts`**：在 `normalize()` 中补齐 `homedir()` → `<HOME>` 归一化并同步更新 golden fixture，消除硬编码 `/Users/gd32` 导致的异机/CI 必败问题。

---

## 2. Phase B：加载/重载内存与生命周期卫生（独立批次，基准驱动）

### W-PR3：`/reload` 统一 teardown 注册表（防热重载定时器与闭包泄漏）
- **位置**：`extensions/bus.ts`、`extensions/modes/index.ts`、`extensions/goal/goal.ts`
- **问题**：Pi 以 `jiti (moduleCache: false)` 执行 `/reload` 时，若未先触发 `session_shutdown`，上一代模块创建的 `goalUi` 定时器（1 s）和 `permission-forwarding` 轮询器可能继续持有旧 `ExtensionContext` 闭包。
- **改动**：在 `globalThis[Symbol.for("cc-core.teardown")]` 维护一个轻量 `Set<() => void>`；`extensions/index.ts` 每次装配前先执行并清空上一代注册的 teardown 回调，各长寿命定时器/监听器（`goalUi.dispose`、`forwarding.shutdown`、`fallbackAdapter.shutdown`）在启动时注册自身清理函数。

### W-PR4：冷模块懒加载 + 预打包 `dist/index.mjs`（先基准后决策）
- **步骤 1（轻量离线基准脚本 `scripts/perf-bench.mjs`）**：
  - 测两项指标（纯离线、确定性、零网络）：
    1. **热路径基准**：模拟 100 轮（5,000 次 `message_update` + 300 次 `tool_call` + 20 次 `before_agent_start`），输出 `wallMs`、`busPublishes`、`heapDeltaMB`；
    2. **重载基准**：连续初始化 + teardown 5 次，输出每次 `heapUsed` 与增量。
- **步骤 2（冷模块懒加载）**：将低频重型模块（`review` 执行器、`goal-auditor`、`goal-questionnaire`、`modes/cc-import`、`modes/classifier-client`）改为首次触发时 `await import(...)`，保持入口只注册轻量命令/工具壳。
- **步骤 3（预打包 ESM，视基准决定）**：若真机 `/reload` 基准显示 `jiti` 转译仍占启动/重载 RSS 30%+，再增加 `pnpm run build`（`esbuild` 打包 `dist/index.mjs`，external `@earendil-works/*`、`typebox`、`node:*`），并更新 `package.json` 的 `pi.extensions` 与 `files`。

---

## 3. 验收矩阵与门禁

### 3.1 自动化回归测试（Phase A 必含，先红后绿）

| 用例 ID | 落点 | 验证内容 |
|---|---|---|
| **PR-01** | `extensions/modes/working-stats.test.ts` 或新建 `stats-presenter.test.ts` | 连续触发 100 次内容未变的 `message_update`，断言 `coreBus().snapshot().revision` 仅增长 1 次（首次）；`message_end` 更新数据或 `reset()` 后能立即再次发布 |
| **PR-02** | `extensions/compaction/tests/` | 连续调用 `thresholdOf` 10 次只创建 1 次 `SettingsManager`；修改 `settings.json` `mtimeMs` 后自动刷新 |
| **PR-03** | `extensions/modes/permissions-loader.test.ts` | 连续调用 `loadMergedPermissionRules(cwd)` 命中缓存；调用 `addPermissionRule` 写入后缓存立即失效并读到新规则 |
| **PR-04** | `extensions/goal/tests/` | `goal.ts` 的 `turn_end`/`agent_end`/`before_agent_start` 遇到损坏状态或异常 `ctx` 时 fail-open 不抛错；`atomicWriteGoalFile` 失败时无残留 `.tmp` 文件 |
| **PR-05** | `extensions/modes/permission-forwarding.test.ts` | `pollForwardedResponse` 在 `AbortSignal` 触发后 `< 50 ms` 内立即返回 `null`（不再等 timeout） |
| **PR-06** | `extensions/compaction/tests/` | `regenerateNow` 在等待期间触发 `session_tree` 导致 `generation` 变化时返回 `undefined` |
| **PR-07** | `extensions/review/tests/tool-wrapper.test.ts` | `pi.sendMessage` 抛错时 `pi_review_report` 不崩溃且在 tool result 中回退返回完整 `markdown` |
| **PR-08** | `test/lib/adjudication-parity.test.ts` | 在自定义临时 `HOME` 下运行 parity 测试全绿（无 `/Users/gd32` 硬编码依赖） |

### 3.2 门禁要求

1. `pnpm run check` exit 0（`lint-comments` + 双 `tsc`）。
2. `pnpm run test` exit 0（vitest + node:test 零失败）。
3. `pnpm run contracts` exit 0（`globalthis.test.ts`、`CORE-STAB-01`、`GOAL-STAB-01`、`CON-03` 全部零回归）。
4. Phase A 与 Phase B 分开提交，分别记录 `scripts/perf-bench.mjs` 优化前后的定量对比数据到 `PROGRESS.md`。

---

## 4. 回滚策略

W-PR1、W-PR2、W-PR3、W-PR4 彼此解耦，按工作包提交；任何单点优化若在真机出现意外，可独立 `jj revert` 对应提交，不影响其余优化与用户数据格式。
