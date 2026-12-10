# Spec: 工具面瘦身与 Schema 压缩（基于 2026-12-10 历史会话审计）

- **日期**：2026-12-10
- **依据**：`~/Coding/Pi-Extension/research/2026-12-10-tool-usage-audit.md`（本机统计数据，不进仓库历史；mini + Air 共 1,470 会话 / 49,256 轮 / 53,639 次工具调用）
- **状态**：**已实施（2026-12-10）**：Batch 1（T1.1–T1.4）、Batch 2（T2.1–T2.4）、Batch 3（五个常驻工具文案压缩 + TOOL-BUDGET-01 门禁）全部落地；常驻 core 工具 11 → 5，审计口径 estTok 2,711 → 978（core 净增 2,093 → 467），三道门禁全绿；偏离与适配见 `DEVIATIONS.md` #144–#159
- **基线**：core 进模型工具表的常驻工具 11 个，共 **2,711 estTok/轮**（扣除 Pi 内置 `bash` 148 + `edit` 363 + `write` 107 = 618 tok 底座后，**core 净增 2,093 estTok/轮**；其中 `bg-shell` 一家净增 864 tok，占比 41.3%）

## 1. 目标与量化预期

在不损失高频能力、不破坏 prompt cache 前缀恒定（全程不动态开关 declared tool set）的前提下：

1. **常驻工具精简**：`pi-claude-code-core` 进模型工具表的常驻工具从 **11 个 → 5 个**（`bash`、`edit`、`TaskOutput`、`obs_recall`、`TaskStop`）；`write` 取消覆写回归 Pi 内置；`create_goal` 彻底删除；其余 10 个核心工具统一走 `exposure: "codemode"`。
2. **Token 预算门禁**：
   - core 净增 `estTok`（扣除内置 `bash` 148 + `edit` 363）：**2,093 → ≤ 500 estTok/轮（净减 ~76%–78%）**
   - 工具表总量（含内置底座）：**2,711 → ≤ 1,120 estTok/轮（净减 ~59%）**
3. **硬不变量**：
   - 会话全程 declared tool set 静态恒定，不新增任何运行时 `setActiveTools` 抖动。
   - 所有迁入 `codemode` 的工具，其触发入口（`/plan`、`/review`、`/goals`、后台任务错误提示）必须附带准确的 `tools.<name>({ ... })` 一行调用签名，避免拉高 `codemode` 误用率。
   - 保持 `scripts/tool-usage-audit.mjs` 兼容，完成后复跑对比改造前后 `estTok` 与 `idleTurnTok`。

## 2. 实施方案（分 3 个独立 Batch）

### Batch 1：低频工具迁入 `codemode` + 删除死工具 `create_goal`（立省 672 tok/轮）

| 项 | 涉及文件 | 改动内容 |
|---|---|---|
| **T1.1** | `extensions/modes/plan-session.ts`<br>`extensions/modes/mode-prompt.ts` | `plan_ready` 改为 `exposure: "codemode"`，移除其 `promptSnippet` 与 4 条 `promptGuidelines`。在 `modeEventText()` 当 `event.mode === "plan"` 时追加一行指引：`When the plan in plan.md is ready for review, call tools.plan_ready({ summary }) via codemode and wait for user approval.`（仅在进入 plan 模式时随事件消息出现，不污染全局 system prompt）。 |
| **T1.2** | `extensions/review/src/tool-wrapper.ts`<br>`extensions/review/src/directive.ts` | `pi_review_report` 改用 `defineTool({ ..., exposure: "codemode" })` 注册，精简 `description` 为 1 句。`buildReviewDirective()` 的 Step 2 明确指示通过 `codemode` 调用 `tools.pi_review_report({ runId: "${input.runId}", workflowReturn })`（同步更新 `directive.test.ts`、`workflow-contract.test.ts`、`review-run.test.ts`）。 |
| **T1.3** | `extensions/goal/goal-tools.ts`<br>`extensions/goal/goal.ts`<br>`extensions/goal/goal-tool-names.ts`<br>`extensions/goal/goal-draft.ts` | 1. **删除 `create_goal` 工具注册**、`CREATE_GOAL_TOOL_NAME` 及 `goal-draft.ts` 里针对 `create_goal` 的拒绝对照文案，清理 `syncGoalTools()` 中围绕 `create_goal` 的隐藏逻辑。<br>2. 将 `propose_goal_draft` 与 `get_goal` 均改为 `exposure: "codemode"`（至此 goal 全部 8 个工具统一走 `codemode`，常驻工具表零 goal 工具）。<br>3. 在 `/goals` 起草提示（`goal-draft.ts`）中明确写出 `tools.propose_goal_draft({ objective, autoContinue })` 的 codemode 调用签名，删除 `propose_goal_draft` 冗余 `promptGuidelines`。 |
| **T1.4** | `extensions/bg-shell/index.ts` | `TaskList` 改用 `defineTool({ ..., exposure: "codemode" })`，`description` 压为 1 句；`TaskOutput` / `TaskStop` 报错文案提示通过 `codemode` 调用 `tools.TaskList({})` 查看会话任务列表。 |

### Batch 2：删除 < 2.5% 命中的冗余参数与 `write` 覆写

| 项 | 涉及文件 | 改动内容 |
|---|---|---|
| **T2.1** | `extensions/bg-shell/index.ts`<br>`extensions/bg-shell/foreground.ts` | **删除 `bash.waitFor` 参数**（全量命中 0.1%，Air 0%）及 `foreground.ts` 中 `waitFor` 输出匹配/提前 promote 分支、`waitFor` 与 `background: true` 的互斥校验与对应单测（完整保留 `timer` 与 `ctrl+shift+b` `shortcut` promote）。 |
| **T2.2** | `extensions/bg-shell/index.ts`<br>`extensions/bg-shell/output.ts` | **删除 `TaskOutput.filter` 参数**（全量命中 0.8%，Air 0%）及 `output.ts` 中对应的正则过滤分支（若无其他调用方一并清理）。 |
| **T2.3** | `extensions/economy/observation-pack/index.ts`<br>`extensions/economy/observation-pack/observation.ts` | **删除 `obs_recall.tail`（0.0%）与 `obs_recall.context`（2.5%）参数**；保留 `id`、`offset`（91.9%）、`filter`（12.6%，过滤命中行内置默认 2 行上下文或直接返回命中行，不再暴露 `context` 参数）。 |
| **T2.4** | `extensions/economy/action-fusion/index.ts` | **移除 `write` 的 `then_run` 覆写**（近 60 天命中 1.5%，Air 0%）：不再注册覆写 builtin `write`，移除 `WRITE_THEN_RUN_DESCRIPTION`、`baseWrite`、`writeTemplate` 及 `selfCheck()` 中对 `write` 的检查（改为检查 `edit` 是否带 `then_run`）；**完整保留 `edit.then_run`**（mini 10.4%）。 |

### Batch 3：压缩剩余 5 个常驻核心工具的 Description / Schema

**文案原则**：正文只写「职责 + 关键行为约束」，参数细节仅在 `parameters.*.description` 写一次，**消除正文、promptSnippet/promptGuidelines 与参数表之间的重复复述**；不写 CLI 教程示例或底层信号（SIGTERM/SIGKILL）实现细节。

| 工具 | 目标 estTok | 压缩后参考文案 |
|---|---:|---|
| **`bash`**（`extensions/bg-shell/index.ts`） | **≤ 288**<br>（内置 148 + 净增 ≤ 140） | 追加描述：<br>`Set background: true for long-running commands; returns a task id immediately and notifies on exit (do not poll/sleep). Foreground commands running over ${PROMOTE_MS / 1000}s auto-promote to background; an explicit timeout becomes the task deadline. Read output with TaskOutput; stop with TaskStop.`<br>参数描述：<br>- `timeout`: `Seconds (not ms). Deadline for foreground or promoted background task.`<br>- `background`: `Run detached in background and return task id.`<br>- `description`: `Short 3-6 word task label.` |
| **`TaskOutput`**（`extensions/bg-shell/index.ts`） | **≤ 120** | 描述：`Read unread output and status of a background bash task.`<br>参数描述：<br>- `id`: `Task id from background bash.`<br>- `latest`: `Jump to newest unread output.`<br>- `block`: `Wait for task exit before returning (default false).`<br>- `timeout`: `Max wait seconds when block: true (default 30, max 600).` |
| **`TaskStop`**（`extensions/bg-shell/index.ts`） | **≤ 50** | 描述：`Stop a background bash task and its process group; returns final state.`<br>参数描述：<br>- `id`: `Task id from background bash.` |
| **`edit`**（`extensions/economy/action-fusion/index.ts`） | **≤ 453**<br>（内置 363 + 净增 ≤ 90） | 移除 `TOOL_DESCRIPTION_GUIDANCE` 重复句，仅保留 `then_run` 参数说明：<br>`Optional short verification command to run after a successful edit (e.g. test/build; skipped on edit failure; non-zero exit keeps the edit).`（`timeout` 简写 `Seconds (default 600).`）。 |
| **`obs_recall`**（`extensions/economy/observation-pack/index.ts`） | **≤ 115** | 移除冗余 `promptSnippet`（或压缩至 ≤ 10 词），描述压为：<br>`Read a stored large tool result by observation id. Page with byte offset, or filter lines by regex.`<br>参数描述：<br>- `id`: `Observation id (obs_<hex>).`<br>- `offset`: `Byte offset to resume from (default 0).`<br>- `filter`: `Regex to keep matching lines (with 1-based line numbers).` |

## 3. BDD 验收标准

### Feature 1：工具表瘦身与 Prefix Cache 恒定
- **Scenario 1.1 — 常驻工具集精简**
  - **Given** 启动 `pi-claude-code-core` 默认扩展（`actionFusion` 与 `observationPack` 启用）
  - **When** 检查 `pi.registerTool` 注册后处于激活态且非 `codemode` 的工具列表
  - **Then** core 注册的常驻工具仅为 `bash`、`edit`、`TaskOutput`、`obs_recall`、`TaskStop`（共 5 个）；`write` 不再被 core 覆写；`create_goal` 不存在；其余 10 个核心工具均为 `exposure: "codemode"`
- **Scenario 1.2 — Token 预算门禁**
  - **Given** 使用 `scripts/tool-usage-audit.mjs` 的静态测量口径计算所有常驻 core 工具的 `estTok`
  - **Then** core 净增 `estTok`（扣除内置 `bash` 148 + `edit` 363）**≤ 500 tok**，且满足单工具上限：`bash` 净增 ≤ 140、`TaskOutput` ≤ 120、`TaskStop` ≤ 50、`edit` 净增 ≤ 90、`obs_recall` ≤ 115
- **Scenario 1.3 — 工具集全程静态**
  - **Given** 会话在 `ask` / `plan` / `auto` / `bypass` 之间切换，或启动/完成 `/goals` 与 `/review`
  - **Then** declared tool set 全程不增删工具，不触发 prompt cache 失效

### Feature 2：Codemode 迁移后工作流不退化
- **Scenario 2.1 — `/plan` 审批流**
  - **Given** 用户进入 `/plan` 模式
  - **When** `modeEventText()` 发出 `[PERMISSION MODE plan ...]` 事件
  - **Then** 事件正文包含 `tools.plan_ready({ summary })` 指引；经 codemode 调用 `plan_ready` 仍正常触发审批对话框，且非 plan 模式下调用被拒绝
- **Scenario 2.2 — `/review` 汇报流**
  - **Given** 用户执行 `/review`
  - **When** `buildReviewDirective()` 生成指令
  - **Then** Step 2 明确指示通过 `codemode` 调用 `tools.pi_review_report({ runId, workflowReturn })`；调用后仍正常产出报告并写入 session entry
- **Scenario 2.3 — `/goals` 起草与查询**
  - **Given** 用户执行 `/goals`
  - **When** 进入起草流程
  - **Then** 提示词明确指示通过 `codemode` 调用 `tools.propose_goal_draft({ objective, autoContinue })`；`create_goal` 已彻底移除；`get_goal` 通过 codemode 可正常读取当前 goal

### Feature 3：冗余参数清理与高频能力保留
- **Scenario 3.1 — `bg-shell` 精简后核心能力完整**
  - **Given** `bash` 移除 `waitFor`、`TaskOutput` 移除 `filter`
  - **When** 执行 `bash({ command, background: true, description, timeout })`、`TaskOutput({ id, block: true, timeout, latest })` 及 `TaskStop({ id })`
  - **Then** 后台启动、自动 promote（超时 & `ctrl+shift+b`）、阻塞等待、增量读取、进程组终止全部通过回归测试
- **Scenario 3.2 — `action-fusion` 仅覆写 `edit`**
  - **Given** `action-fusion` 加载完成
  - **When** 检查工具注册表与执行 `edit({ ..., then_run: { command } })`
  - **Then** `write` 未被 `action-fusion` 覆写；`edit` 带 `then_run` 仍按既有串行文件队列与结果回传逻辑正常工作
- **Scenario 3.3 — `obs_recall` 精简后召回完整**
  - **Given** `obs_recall` 移除 `tail` 与 `context`
  - **When** 通过 `id` + `offset` 分页或 `id` + `filter` 正则过滤召回大结果
  - **Then** 字节分页、行号标注、硬上限截断与错误提示全部通过测试

### Feature 4：工程验证与前后对比
- **Given** 3 个 Batch 全部完成
- **When** 执行 `pnpm run check`、`pnpm run test`、`pnpm run contracts` 以及 `pnpm exec tsx scripts/tool-usage-audit.mjs --days 60`
- **Then** 全部检查与测试 100% 通过；在结果总结中附上改造前（`2,711 tok` / 净增 `2,093 tok`）与改造后实测 `estTok` 及 `idleTurnTok` 对比表。
