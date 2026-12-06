# 插件内存占用优化规格（零行为变化）

| 项 | 值 |
|---|---|
| 日期 | 2026-12-06 |
| 状态 | **Phase 1 已实施（2026-12-06）**，MEM-01～05 落地，三门禁全绿；Phase 2（预打包 ESM）未立项，待真实宿主启动/`/reload` 的 `process.memoryUsage()` 基线 |
| 目标仓 | `pi-claude-code-core` |
| 宿主 | `@earendil-works/pi-coding-agent` 1.8.0 |
| 核心原则 | **零外部行为变化、零契约破坏、零测试语义偏移**——只消除已确认的死字符串常驻与无界缓存，所有优化均可由内存回归测试定量验证 |

---

## 0. 口径与目标

先区分两个经常被混为一谈的指标：

1. **插件自身运行态堆内存（长会话）**：本规格 **Phase 1 目标直接降低 ≥ 50%（长会话大工具输出场景可达 70%–90%）**。已通过全仓静态排查确认 2 处大字符串永久驻留热点与多处无界缓存。
2. **整个 `pi` 进程总 RSS（启动/空闲期）**：主要由 Node/V8、`pi` 宿主、会话全量 transcript 与 `jiti` 运行时转译 TS 构成，单靠改插件业务代码无法把整进程基线 RSS 砍半；若要显著压低启动与 `/reload` 峰值 RSS，需进入 **Phase 2（预打包 ESM 跳过 `jiti` 现场转译）**，先测再做。

---

## 1. 安全核验结论（为什么本计划不会引入异常）

所有改动点均已逐一核验调用方与既有测试断言：

| 优化项 | 核验结果 | 关键保护点 |
|---|---|---|
| `observation-pack` 去掉 `identity` 中的 `text` | **安全** | `projection.test.ts` 断言 `state.placeholderConstructions === 0`（full-send 阶段不构造）和 `state.identity.size` / `get() === null`。因此保持 `placeholder` 在 `send >= FULL_SENDS` 时惰性构造，构造与 `store` 时从当前 `args.messages[index]` 实时取 `textFromResult(message)`，用完即释放 |
| `observation-pack` 会话切换清理状态 | **安全** | `projection.ts:90` 本就支持通过 `priorAssistantCounts[index]` 恢复 `previousSends`，`ensureStored` 对磁盘已有对象走 `EEXIST` + hash 校验；`session_start`/`session_tree`/`session_shutdown` 清空状态无副作用 |
| `notes-dir` 非 pinned 笔记不驻留 `body` | **安全** | 全仓 grep `extensions/notes/` 中 `.body` 仅 `index-block.ts:12,19` 两处读取，且前置条件严格为 `n.pinned && n.body.length <= PINNED_BODY_MAX (1200)`；非 pinned 笔记提取完 `firstHeading(body)` 后置 `""` 与原行为完全等价 |
| `rules` 避免双次读盘 & 只缓存 glob 规则 | **安全** | `cachedRules` 仅在 `tool_call` 中过滤 `rule.globs !== undefined` 使用，常驻非 glob 规则的正文无需在 `cachedRules` 里保存第二份 |
| 无界模块级 `Map` 加 FIFO/LRU 上限 | **安全** | `cachedReads`、`agentsMdCache`、`globRegExpCache`、`projectIdCache` 均为纯幂等 memoization，miss 时退回原读盘/编译路径，零语义变化 |
| `bg-shell/registry.ts`（**刻意不动**） | **跳过** | `TaskOutput` 与 `/bg` 允许在同一会话内读取已退出任务的日志，且 `endSession()` 已在 `session_shutdown` 全量清理；会话中裁剪已完成任务会改变行为，故**不纳入本批** |

---

## 2. Phase 1：运行态堆内存优化（直接实施）

### W-M1：`observation-pack` 消除大输出原文常驻 + 会话生命周期清理（收益最大）

- **涉及文件**：
  - `extensions/observation-pack/observation.ts`
  - `extensions/observation-pack/projection.ts`
  - `extensions/observation-pack/index.ts`
  - `extensions/observation-pack/tests/projection.test.ts`
- **现状问题**：
  - `Observation` 携带 `readonly text: string`（单条 10 KB–数 MB）。
  - `projectionState.identity`（`Map<string, Observation | null>`）永久持有整个 `Observation`，即使 `store()` 已写盘、`placeholder` 已缓存为 1 KB 摘要，`text` 仍无法被 GC。
  - `projectionState` 与 `ledgers` 从未在 `session_start` / `session_tree` / `session_shutdown` 释放，跨会话与跨压缩持续累积。
- **具体改动**：
  1. 在 `observation.ts` 导出 `textFromResult(message: ToolResultMessage): string` 与轻量元数据接口 `ObservationMeta = Omit<Observation, "text">`（保留 `Observation` 导出兼容既有调用方）。
  2. `ProjectionState.identity` 类型改为 `Map<string, ObservationMeta | null>`：
     - 首次遇到 `memoKey` 时调用 `createObservation(message, args.root)`；若非 `null`，将不含 `text` 的 `meta` 写入 `args.state.identity.set(memoKey, meta)`，仅在当次迭代中把局部变量 `text` 传给 `args.ports.store({ ...meta, text })`。
     - 后续 `previousSends >= FULL_SENDS` 且 `!args.state.placeholder.has(memoKey)` 时，用 `textFromResult(message)` 临时拼出 `{ ...meta, text }` 传入 `placeholderFor(...)`，构造完 1 KB 占位符后 `text` 立即脱离作用域可被 GC。
     - 严格保持 `placeholderConstructions` 在 `previousSends < FULL_SENDS` 时为 `0`（不破坏 `OB-01` 单测）。
  3. 在 `projection.ts` 导出 `resetProjectionState(state: ProjectionState): void`（清空 5 个 `Map`/`Set` 并归零计数）与 `pruneProjectionState(state: ProjectionState, activeMemoKeys: ReadonlySet<string>): void`（可选：压缩后按当前窗口清理已出窗的旧 `memoKey`）。
  4. 在 `extensions/observation-pack/index.ts` 注册：
     - `pi.on("session_start", ...)`、`pi.on("session_tree", ...)`、`pi.on("session_shutdown", ...)`：调用 `resetProjectionState(projectionState)` 与 `ledgers.clear()`。
     - `pi.on("session_compact", ...)`：标记下一次 `context` 结束后执行一次 `pruneProjectionState`，清掉已被压缩移除的历史条目（保留仍在窗口内的条目及其 `sentCounts`，绝不误伤保留尾部）。

---

### W-M2：`notes-dir` 停止缓存非 pinned 笔记全文 + 限制目录缓存上限

- **涉及文件**：
  - `extensions/notes/notes-dir.ts`
  - `extensions/notes/index-block.ts`（导出 `PINNED_BODY_MAX` 供共用）
  - `extensions/notes/tests/`（补充缓存内存与行为单测）
- **现状问题**：`scanNotesDirCached` 将 Vault 下所有 `.md` 的完整正文 `body` 永久缓存在模块级 `cache` 中，实际仅 `pinned === true && body.length <= 1200` 的极少数笔记需要 `body`。
- **具体改动**：
  1. 在 `index-block.ts` 导出 `PINNED_BODY_MAX`（保持值 `1_200` 不变）。
  2. 在 `notes-dir.ts#loadNote` 中：提取完 `title`（`firstHeading(body)`）与 `description` 后，仅当 `pinned && body.length <= PINNED_BODY_MAX` 时保留 `body`，否则存 `""`。
  3. 给 `notes-dir.ts` 的模块级 `cache` 加小容量上限（`MAX_CACHED_DIRS = 4`，超出时删最旧 key）。

---

### W-M3：`rules` 消除双次读盘与冗余全文常驻 + 模块级无界 `Map` 统一封顶

- **涉及文件**：
  - `extensions/rules/index.ts`
  - `extensions/rules/glob.ts`
  - `lib/settings.ts`
  - `extensions/modes/classifier-client.ts`
  - `extensions/modes/path-safety.ts`
- **具体改动**：
  1. **`extensions/rules/index.ts`**：
     - `cachedRules` 只保留 `r.globs !== undefined` 的规则子集（`tool_call` 中仅按 glob 匹配激活），不再为常驻规则保留第二份正文；
     - 在 `session_shutdown` 清空 `fingerprint`、`cachedOutput`、`cachedRules`；
     - 若 `renderRules` 返回值已能提供规则集合（或通过一次 `collectRules` 喂给渲染），消除 `renderFor()` 中先 `renderRules` 再 `collectRules` 的双次磁盘读取。
  2. **4 处模块级无界缓存加 FIFO 上限**（miss 自动退化为原逻辑，零行为变化）：
     - `lib/settings.ts#cachedReads`：上限 `64`；
     - `extensions/modes/classifier-client.ts#agentsMdCache`：上限 `32`；
     - `extensions/rules/glob.ts#globRegExpCache`：上限 `256`；
     - `extensions/modes/path-safety.ts#projectIdCache`：上限 `64`。

---

## 3. Phase 2（可选 / 先测再做）：预打包 ESM 降低启动与 `/reload` 峰值 RSS

- **动机**：当前 `package.json` 的 `pi.extensions` 指向 `./extensions/index.ts`，Pi 经 `jiti`（`moduleCache: false`）在每次启动和 `/reload` 时实时转译 15 个模块（100+ `.ts` 文件），这是启动期和 `/reload` 峰值 RSS 的主要来源。
- **执行前提**：完成 Phase 1 后，在真实 `pi` 宿主中记录一次启动 + 3 次 `/reload` 的 `process.memoryUsage()` 基线；仅当 `jiti` 转译造成的启动/重载 RSS 仍高于预期时再立项实施。
- **方案轮廓**（不进入本批代码改动）：增加 `pnpm run build` 将 `extensions/index.ts` 打成 `dist/index.mjs`（external `@earendil-works/*`、`typebox`、`node:*`），保持源码测试与类型导出不变。

---

## 4. 验收矩阵与门禁

### 4.1 自动化回归测试（先红后绿）

| 用例 ID | 落点 | 验证内容 |
|---|---|---|
| **MEM-01** | `extensions/observation-pack/tests/projection.test.ts` | `state.identity.get(memoKey)` 不含 `text` 属性；`send 0/1` 时 `placeholderConstructions === 0`，`send 2` 时 `placeholderConstructions === 1` 且占位符正文与原实现字节一致 |
| **MEM-02** | `extensions/observation-pack/tests/projection.test.ts` | 模拟 200 条 100 KB 工具输出经 3 轮 `projectContext` 后，检查 `state.identity` 与 `state.placeholder` 中序列化总字节数 < 350 KB（较优化前 > 20 MB 降幅 > 98%）；`resetProjectionState` 后全部集合归零 |
| **MEM-03** | `extensions/observation-pack/tests/` | 触发 `session_start` / `session_tree` / `session_shutdown` 后状态被清空；`session_compact` 后仅裁剪出窗条目、保留仍在窗口内消息的 `sentCounts` |
| **MEM-04** | `extensions/notes/tests/` | 普通大笔记（如 50 KB，`pinned: false`）经 `scanNotesDirCached` 后 `note.body === ""`，但 `title`（取自首标题）与 `description` 与优化前完全一致；`pinned: true` 且 ≤ 1200 B 的笔记完整保留 `body`；超过 4 个目录时旧目录被淘汰 |
| **MEM-05** | `test/lib/settings.test.ts` 等 | `readJsonCached` / `globRegExpCache` / `agentsMdCache` / `projectIdCache` 写入超过上限条数后，`size` 不突破上限且功能结果完全一致 |

### 4.2 门禁要求

1. `pnpm run check` exit 0（`lint-comments` + 双 `tsc`）。
2. `pnpm run test` exit 0（vitest + node:test 零失败）。
3. `pnpm run contracts` exit 0（特别确认 `test/contracts/pi-host-semantics.test.ts` 中 `CON-03` observation-pack 契约全绿）。
4. 全部改动保持零行为变化，无需修改 `DEVIATIONS.md`；在 `CHANGELOG.md`（Unreleased / Fixed 或 Changed）与 `PROGRESS.md` 记录实测前后堆内存对比数据。

---

## 5. 回滚策略

W-M1、W-M2、W-M3 互相独立，可按模块拆成 3 个独立提交或 1 个干净提交；若任意模块在真实长跑会话出现异常，可单提交 `jj revert`，零数据格式兼容风险。
