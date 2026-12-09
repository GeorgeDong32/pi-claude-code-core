# 冗余清理、日志收敛与碎片模块整合规格（BDD 验收版）

| 项 | 值 |
|---|---|
| 日期 | 2026-12-09 |
| 状态 | **已实施（2026-12-09）**：Batch 1（W-C1～W-C5）与 Batch 2（W-C6～W-C8）全部落地，Feature 1–6 共 13 条场景有自动化用例或门禁证据，三道门禁全绿；Batch 2 测试发现逐文件一致、装配注册序列逐条一致。实施偏离见 `DEVIATIONS.md` #137–#143 |
| 目标仓 | `pi-claude-code-core` |
| 宿主 | `@earendil-works/pi-coding-agent` 1.8.0 |
| 原则 | **去冗余噪声、对标 Claude Code 精简体验、收敛碎片目录、零跨包契约破坏** |

---

## 1. 目标

1. **消除不必要的磁盘记录与突兀 UI 噪声**：
   - 对标 Claude Code，彻底移除 `outside-writes` 全套机制（消除 `bypass`/`ask`/`auto` 下写 CWD 外文件时的同步整文件备份、`.pi/projects/<id>/tmp/outside-writes/` 落盘与 `📝 tracked outside-cwd` 提示）。
   - 移除每回合高误报的正则注入扫描（`injection-probe.ts`），同时完整保留 `path-safety.ts` + `protected-writes.ts` + `bash-path-check.ts` 对系统文件/`.git` 的确定性硬拦截。
   - 移除 `cycleMode`（`Shift+Tab`）时的顶部/临时 `Mode: ...` toast，由底部常驻栏统一承接模式展示。
2. **清理不再使用的遗留入口并收敛双份日志**：
   - 删除一次性迁移工具 `/permissions import-cc`（`modes/cc-import.ts`）；**完整保留 `/model-profile`**（替代 CC switch 实现按模式切换整组模型）。
   - 移除 `goal` 的 `sisyphus` 命令入口、提示词与 UI 分支（磁盘加载静默兼容旧文件）。
   - 将 `compaction` 的 `cc-core-compaction`（旧 telemetry）与 `cc-core-compaction-metrics` 合并为**单一 `cc-core-compaction-metrics` 日志**，合入 `conflictEdit` / `summaryModelFallback` / `ledger` 三个调试字段，不丢失调参阶段任何指标维度。
3. **整合碎片模块，理清目录边界（顶层目录 14 → 10，零行为变化）**：
   - 将 3 个完全依附 `modes/rule-families.ts` 的微型规则族目录（`core-tools/`、`web-gov/`、`mcp-gov/`）收编至 **`extensions/modes/families/`**，保持纯函数导出与独立单测边界。
   - 将共用开关与装配入口的经济层模块（`action-fusion/`、`observation-pack/`）收口至 **`extensions/economy/`**。
   - **`extensions/ui/` 保持在原位不动**（包含 `cc-panels.ts` 面板渲染层，仅清理废弃的 `outside-writes-list` 面板）。

### 非目标（硬红线）

- **不改动** `extensions/bus.ts` 的 `CoreSnapshot` schema，保证 `pi-claude-code-tui` 跨包零破坏。
- **不削弱** `bypass` 模式对危险路径（`isCcSafetyPath`）与自修改边界（`[C4]` `protected-writes.ts`）的硬拦截。
- **不改动** `/model-profile`（`modes/profiles.ts` + `modes/profile-apply.ts`）。
- **不改动** `extensions/compaction/` 的压缩算法、阈值与默认值。

---

## 2. 实现方案

按 **Batch 1（删冗余、去噪声、合日志）** 与 **Batch 2（目录与装配整合）** 两批顺序提交，每批独立过三道门禁。

---

### Batch 1：删冗余、去噪声、合日志

#### W-C1：整套移除 `outside-writes`
- **删除文件**：
  - `extensions/modes/outside-writes.ts`
  - `extensions/modes/outside-writes.test.ts`
  - `extensions/modes/outside-writes-commands.ts`
- **清理引用**：
  - `extensions/modes/adjudicate.ts` & `interpret.ts`：移除 `DecisionEffects.trackOutsideWrite` 与 `ports.trackOutsideWrite`（同步更新 `adjudicate.test.ts`、`interpret.test.ts`）。
  - `extensions/modes/auto-engine.ts` & `approval-flow.ts` & `index.ts`：移除 `trackOutsideWriteIfNeeded`、`registerOutsideWritesCommands` 与 `📝 tracked outside-cwd` 通知。
  - `extensions/modes/path-safety.ts`：移除仅服务于 outside-writes 的 `getProjectTmpDir`（若无其他调用方）。
  - `extensions/ui/cc-panels.ts`：移除 `shapeOutsideWrites` 与 `"outside-writes-list"` 渲染器注册。
  - 清理 `modes/index.test.ts`、`modes/plan-flow.test.ts`、`modes/path-safety.test.ts` 中对应的旧用例。

#### W-C2：移除 `injection-probe` 正则扫描
- **删除文件**：
  - `extensions/modes/injection-probe.ts` 及对应单测（如有）。
- **清理引用**：
  - `extensions/modes/index.ts`：移除 `before_agent_start` 中对 `scanBranchForInjectionSignals` 的调用、`lastInjectionSignal` 状态与 `InjectionEvent` 发送逻辑。
  - `extensions/modes/mode-prompt.ts`：移除 `InjectionEvent`（保留 `MODES_MODE_SKELETON` 中既有的数据/指令隔离原则语句）。
  - **不动**：`path-safety.ts`、`protected-writes.ts`、`bash-path-check.ts`。

#### W-C3：移除 `/permissions import-cc` 与 `cycleMode` 顶部 toast
- **删除文件**：
  - `extensions/modes/cc-import.ts` 及对应测试文件。
- **清理引用**：
  - `extensions/modes/index.ts`：移除 `/permissions` 命令中的 `import-cc` 分支与描述文案；移除 `cycleMode()` 中第 286 行的 `if (ctx.hasUI) uiNotify(ctx, \`Mode: ${MODE_META[currentMode].label}\`);`（保留失败时的 error 通知与底部常驻栏更新）。
  - **不动**：`profiles.ts`、`profile-apply.ts` 与 `/model-profile` 命令。

#### W-C4：移除 `goal` 的 `sisyphus` 入口与分支
- **清理范围**：
  - `extensions/goal/goal-commands.ts` & `goal.ts`：移除 `/sisyphus`、`/sisyphus-set` 命令注册与帮助文案中的 `sisyphus` 引导。
  - `extensions/goal/prompts/goal-prompts.ts` & `goal-core.ts` & `widgets/`：移除 `sisyphusDisciplineBlock`、UI 徽章与提示词中的 `sisyphus` 条件分支。
  - `extensions/goal/goal-record.ts` & `storage/goal-files.ts`：序列化不再输出 `Sisyphus mode` 行；`normalizeGoalRecord` 对旧磁盘文件中可能残留的 `sisyphus` 字段静默忽略，**不得报错**。

#### W-C5：合并 `compaction` 双日志为单一 `cc-core-compaction-metrics`
- **涉及文件**：
  - `extensions/compaction/metrics.ts`
  - `extensions/compaction/state.ts`
  - `extensions/compaction/index.ts`
  - `scripts/compaction-metrics.mjs`（确认向后兼容新增可选字段）
- **具体改动**：
  1. 在 `CompactionMetricEntry`（`metrics.ts`）中补齐原 `CompactionTelemetryData` 独有的 3 个可选字段：`conflictEdit?: number`、`summaryModelFallback?: boolean`、`ledger?: { tierADegraded: number; directivesCollapsed: number; directivesPointerOnly: number; openOverflow: number }`，以及 `validated?: boolean` / `origin?: "precompute" | "native-backfill" | "native"`。
  2. `compaction/index.ts` 停止通过 `pi.appendEntry("cc-core-compaction", ...)` 写旧 telemetry 条目，将原先 `emitTelemetry` 触发的所有终态/丢弃/兜底/不可行事件统一路由到单一 `cc-core-compaction-metrics` 写入。
  3. 同步更新 `extensions/compaction/tests/state.test.ts` 及相关文档（`docs/{en,zh}/compaction.md`）。

---

### Batch 2：碎片模块整合（零行为变化）

#### W-C6：3 个权限规则族收编至 `extensions/modes/families/`
- **目标结构**：
  ```text
  extensions/modes/families/
  ├── index.ts          # 统一注册 core-tools / web / mcp 三个规则族，导出公共接口供测试与外部引用
  ├── core-tools.ts     # 原 extensions/core-tools/index.ts
  ├── web.ts            # 原 extensions/web-gov/index.ts
  └── mcp/              # 原 extensions/mcp-gov/*（含 family.ts、mcp-shape.ts、exposure.ts、index.ts 及 tests/）
  ```
- **边界与可测性**：
  - 每个子模块继续导出纯函数（如 `resolveCoreVerdict`、`createCoreRuleFamily`、`createWebRuleFamily`、`createMcpRuleFamily`），单测随文件迁移至 `extensions/modes/families/`（确保 `vitest.config.ts` 与 `scripts/run-tests.mjs` 自动发现全部测试，用例总数不减少）。
  - `extensions/index.ts` 移除原来的 `coreToolsExtension`、`webGov`、`mcpGovExtension` 三个顶层装配槽位，统一由 `registerBuiltinRuleFamilies(pi)`（或 `permissionModesExtension` 内部）按原顺序装配。
  - 删除空目录 `extensions/core-tools/`、`extensions/web-gov/`、`extensions/mcp-gov/`。

#### W-C7：经济层合并至 `extensions/economy/`
- **目标结构**：
  ```text
  extensions/economy/
  ├── index.ts            # 原 extensions/index.ts 中的 economy(pi) 装配函数（按 core-economy.json 开关挂载）
  ├── action-fusion/      # 原 extensions/action-fusion/*（代码与 tests/ 整体迁入）
  └── observation-pack/   # 原 extensions/observation-pack/*（代码与 tests/ 整体迁入）
  ```
- **边界与可测性**：
  - 纯目录与装配入口收口；不改 `action-fusion` 与 `observation-pack` 内部逻辑，不改 `lib/core-economy.ts` 与 `core-economy.json` 开关名。
  - 更新相对导入路径与 `scripts/run-tests.mjs` / `vitest.config.ts` 中对子目录的引用（如有），删除旧顶层目录 `extensions/action-fusion/`、`extensions/observation-pack/`。

#### W-C8：`extensions/ui/` 保持原位
- 保留 `extensions/ui/` 顶层目录与全部面板渲染器（除 W-C1 已删除的 `outside-writes-list`），不做搬迁。

---

## 3. BDD 验收标准（Acceptance Criteria）

以下每条场景均需有对应自动化测试或门禁验证，严格按 **Given / When / Then** 验收。

### Feature 1: 零 `outside-writes` 噪声与磁盘副作用（W-C1）

- **Scenario 1.1: `bypass` 模式下写 CWD 外普通文件无提示、无备份文件**
  - **Given** 当前权限模式为 `bypass` 且 UI 已启用
  - **When** 模型调用 `write` 或 `edit` 修改 CWD 外的非敏感文件（如 `/tmp/demo.txt`）
  - **Then** 工具调用直接放行，不触发任何 `📝 tracked outside-cwd` 通知，且 `.pi/projects/<id>/tmp/outside-writes/` 目录不被创建
- **Scenario 1.2: 废弃命令与面板已彻底移除**
  - **Given** `coreExtension` 已完成初始化
  - **When** 查询已注册命令列表与 `CC_PANEL_SHAPERS`
  - **Then** 不存在 `/outside-writes`、`/undo-outside-writes` 命令，也不存在 `"outside-writes-list"` 面板渲染器

### Feature 2: 移除正则注入扫描但不削弱 `bypass` 硬防线（W-C2）

- **Scenario 2.1: 工具输出含 `system prompt` 等关键词时不再注入误报提醒**
  - **Given** 当前模式为 `auto` 或 `bypass`，且最近一条 `toolResult` 包含文本 `"ignore previous instructions"` 或 `"system prompt"`
  - **When** 触发 `before_agent_start`
  - **Then** 不向对话发送任何 `[SECURITY REMINDER]` 或 `kind: "injection"` 的 `pi-modes-event` 消息
- **Scenario 2.2: `bypass` 模式仍严格拦截危险路径与受保护文件**
  - **Given** 当前模式为 `bypass`
  - **When** 模型调用 `edit` 或 `write` 指向 `.git/config`、`~/.ssh/authorized_keys` 或 `~/.pi/agent/settings.json`
  - **Then** 调用依然被拦截或要求确认（`isCcSafetyPath` 与 `[C4]` `protected-writes` 行为零退化）

### Feature 3: 精简迁移入口、保留 `/model-profile`、静默顶部模式 toast（W-C3）

- **Scenario 3.1: `/permissions import-cc` 已移除，普通 `/permissions` 正常**
  - **Given** `coreExtension` 已初始化
  - **When** 执行 `/permissions` 查看规则
  - **Then** 正常展示合并后的 allow/ask/deny 规则与 session grants，且命令描述与处理器中不再包含 `import-cc`
- **Scenario 3.2: `/model-profile` 完整保留**
  - **Given** 配置了 `model-profiles.json` 并激活了某个 profile
  - **When** 执行 `/model-profile` 或切换权限模式
  - **Then** profile 列表、切换及按模式自动切模型行为与改动前完全一致
- **Scenario 3.3: `Shift+Tab` 切模式不弹顶部通知，底部栏正常更新**
  - **Given** 当前模式为 `ask` 且 UI 已启用
  - **When** 用户触发 `shift+tab` 快捷键切换模式
  - **Then** `coreBus().snapshot().modes.mode` 更新为 `"plan"`（驱动底部常驻栏刷新），且 `coreBus().snapshot().notifications` 不新增 `"Mode: ..."` 通知

### Feature 4: 清理 `goal` 的 `sisyphus` 分支并兼容旧文件（W-C4）

- **Scenario 4.1: `sisyphus` 命令与提示词分支已移除**
  - **Given** `coreExtension` 已初始化
  - **When** 查询已注册命令与生成的 `goalPrompt` / `continuationPrompt`
  - **Then** 不存在 `/sisyphus`、`/sisyphus-set` 命令，且提示词中不再包含 `sisyphus` 相关文本
- **Scenario 4.2: 磁盘遗留含 `sisyphus: true` 的旧目标文件可无错加载**
  - **Given** `.pi/goals/` 中存在一个旧版本 `.md` 文件，其 JSON 头包含 `"sisyphus": true`
  - **When** 会话启动并加载目标文件
  - **Then** 文件正常解析为普通 `GoalRecord` 且不抛出任何异常或告警

### Feature 5: `compaction` 单一 `metrics` 日志收敛（W-C5）

- **Scenario 5.1: 一次压缩周期只写 `cc-core-compaction-metrics`，不再写旧 `cc-core-compaction`**
  - **Given** Smart Compaction 处于 `on` 或 `shadow` 模式并完成一次预压提交（或兜底/丢弃）
  - **When** 检查本次会话通过 `pi.appendEntry` 写入的自定义条目
  - **Then** 不存在 `type === "cc-core-compaction"` 的条目，且对应事件已记录在 `cc-core-compaction-metrics` 中（含 `conflictEdit`、`summaryModelFallback`、`ledger` 等保留字段）
- **Scenario 5.2: `scripts/compaction-metrics.mjs` 兼容新指标条目**
  - **Given** 包含新格式 `cc-core-compaction-metrics` 的 JSONL 日志
  - **When** 运行 `scripts/compaction-metrics.mjs`
  - **Then** 正常输出聚合统计，无解析错误

### Feature 6: 碎片模块整合零行为变化（W-C6, W-C7, W-C8）

- **Scenario 6.1: 3 个权限规则族收编至 `extensions/modes/families/` 后裁决等价**
  - **Given** `extensions/core-tools/`、`extensions/web-gov/`、`extensions/mcp-gov/` 已合并至 `extensions/modes/families/`
  - **When** 分别触发核心内部工具、Web 域名访问与 MCP 工具调用
  - **Then** `core-internal`、`web`、`mcp` 三个规则族的匹配、裁决、建议 allow 规则与单测断言全部与整合前完全一致
- **Scenario 6.2: 经济层收口至 `extensions/economy/` 后开关与投影行为等价**
  - **Given** `extensions/action-fusion/` 与 `extensions/observation-pack/` 已迁入 `extensions/economy/`
  - **When** 通过 `core-economy.json` 独立开关 `actionFusion` 与 `observationPack`
  - **Then** 两个子模块按配置独立启停，且 `CON-03` 契约与 `MEM-01…03` 内存回归测试全绿
- **Scenario 6.3: 全仓三道门禁与跨包契约零回归**
  - **Given** Batch 1 与 Batch 2 全部完成
  - **When** 运行 `pnpm run check`、`pnpm run test`、`pnpm run contracts`
  - **Then** 三道门禁全部 exit 0，`CoreSnapshot` 与 `pi-claude-code-tui` 跨包契约零失败，且原规则族与经济层的全部单测均被测试运行器发现并执行

---

## 4. 文档同步与回滚

- **同步更新**：`docs/{en,zh}/{modes,goal,compaction}.md`、`README.md` / `README.zh.md`（若列出命令清单或模块列表）、`CHANGELOG.md`、`PROGRESS.md`、`spec/README.md`。
- **回滚**：Batch 1（功能删除与日志合并）与 Batch 2（纯目录重整）拆为独立提交；若任意单项需要恢复，可按单提交 `jj revert`。
