# 提示词与 Harness 瘦身规格（面向前沿模型）

| 项 | 值 |
|---|---|
| 日期 | 2026-12-06 |
| 状态 | **Batch A + Batch B 已实施（2026-12-06）**（探针：pi-subagents 公开执行支持 `workflow: "<script path>"`，`workflowScript` 已对模型移除——走路径 1；`pi_review_report` 以 `customType: "pi-review"`、`display: true` 贴报告，沿用现有 TUI 渲染器而非新建 `pi-review-report` 类型）。文件体积：goal-prompts.ts 8 817 B（目标 ≤ 7 500 未达，其余为保留的数据块/消息助手）、auto_mode_system_prompt.txt 2 396 B、mode-prompt.ts 更小；字节预算断言全部落地 |
| 目标仓 | `pi-claude-code-core` |
| 宿主 | `@earendil-works/pi-coding-agent` 1.8.0 |
| 核心原则 | **确定性逻辑归代码，提示词回归单一事实源；不拿长篇防御性说教替代工具边界，不让前沿模型当人肉脚本执行器** |

---

## 0. 背景与核心问题

本仓在前缀缓存与架构边界上已经做了正确的顶层决策：`systemPrompt` 在会话内保持字节恒定（`CORE-STAB-01` / `GOAL-STAB-01`），动态状态走只追加的 custom 消息，硬性安全边界由 `adjudicate.ts` / `protected-writes.ts` / `path-safety.ts` 在代码层拦截。

但受限于早期弱模型与历史事故的渐进式打补丁，当前仍存在三类显著的 **Harness 复杂度与模型心智负担**：

1. **多处同义复述（Token 税 + 注意力稀释）**：`goal` 的规则在 `GOAL_MODE_SKELETON`、`goalPrompt`、`continuationPrompt`、`sparseContinuationPrompt` 中反复出现 4 遍；`modes` 的 `modeEventText` 复述 `MODES_MODE_SKELETON`；`goal-auditor` 的 system prompt 与 user prompt 复述同一套规则。
2. **代码已裁决、提示词仍反复说教（双重维护税）**：`auto_mode_system_prompt.txt` 近半篇幅在教分类器放行 Tier-1/2 只读工具和拦截 `.bashrc`，而这些调用在进 Tier-3 分类器前已被 `adjudicate.ts` 确定性处理；`modes` 在工具拦截已经返回 `{ block: true, reason }` 的基础上又额外发一条 `complianceEventText` 噪声消息；`goalTweakDraftingPrompt` 仍在禁止模型调用已下线的遗留工具 `step_complete`。
3. **让前沿模型执行纯确定性杂活（高故障面）**：`extensions/review/src/directive.ts`（19.1 KB）要求主 LLM 跑 `test -f` 校验插件 10 ms 前刚写的文件、一字不差地抄写 150 行生成的 JS `workflowScript`、再把 `pi_review_report` 的输出逐字复读到聊天里。为了防止模型抄错，又叠加了 10 条 Hard Rules、反引号/`$` 编译期断言和 parse-error 重试仪式。

随着主力模型能力提升（GLM-5.4 / Claude 4.x / GPT-5.x / Gemini 2.5+），这类“保姆式微管理提示词”的边际收益已趋近于零，反而增加延迟、抬高 token 成本并引入人为约束冲突。

---

## 1. 量化基线与瘦身目标

| 模块 / 文件 | 当前源码体积 | 瘦身目标 | 主要收益 |
|---|---:|---|---|
| `extensions/goal/prompts/goal-prompts.ts` | 17,228 B | **≤ 7,500 B（−55%+）** | 消除 4 重重复；长会话 checkpoint 每次省 ~800–2,500 chars |
| `extensions/modes/classifier-prompts/auto_mode_system_prompt.txt` | 4,379 B | **≤ 2,300 B（−45%+）** | 每次 Tier-3 分类少 ~500 input tokens、降低分类延迟、修正误导规则 |
| `extensions/modes/mode-prompt.ts` + `complianceEventText` | 3,848 B | **≤ 2,800 B（−25%+）** | 消除切模式复述与每次拦截后的重复 `pi-modes-event` 噪声 |
| `extensions/goal/goal-auditor.ts`（prompt 部分） | ~2,500 B（双层） | **≤ 1,300 B（−45%+）** | 消除 system/user 双层复述；边界尽可能下沉到工具层 |
| `extensions/review/src/directive.ts`（Batch B） | 19,100 B | **≤ 4,000 B（−78%+）** | 消灭“人肉抄写 150 行 JS + 逐字复读报告”的整套脆弱编排 |
| `extensions/compaction/summarizer.ts` | `customInstructions` ~4 行 | **不动** | 已足够精简 |
| `extensions/notes/index-block.ts` | 3,031 B | **不动** | 扁平按需索引，心智负担已极低 |

---

## 2. 硬约束与非目标（绝不能破坏）

1. **前缀缓存不变量（`CORE-STAB-01` / `GOAL-STAB-01`）**：`systemPrompt` 在会话内必须继续保持字节级恒定；任何瘦身不得把动态状态塞回 `systemPrompt`。
2. **数据与指令隔离边界**：保留 `<untrusted_objective>`、`<user_note>`、`<resume_note>` 包裹及 `promptSafeObjective()` 转义，不降低 prompt-injection 防护底线。
3. **冻结持久化与跨包表面（P0-CT-08 / P0-CT-09）**：不改 session entry 类型名（`pi-goal-event`、`pi-modes-event`、`modes` 等）、不删磁盘字段、不改 bus 快照 schema。
4. **结构化契约标记保持兼容**：
   - Goal 状态消息头保持 `[PI GOAL ACTIVE goalId=…]` / `[PI GOAL PAUSED goalId=…]` / `[PI GOAL COMPLETE goalId=…]` / `[PI GOAL ABORTED goalId=…]` / `<pi_goal_continuation goal_id="…" kind="checkpoint">` / `[AUDITOR REJECTION goalId=…]`；
   - Auditor 裁决尾行保持 `<approved/>` / `<disapproved/>` 与 `BLOCKERS:` 格式（供 `parseAuditorDecision` / `parseBlockers` 稳定解析）；
   - Modes 事件头保持 `[PERMISSION MODE <mode> ...]`。
5. **非目标**：本规格不修改 `extensions/compaction/`、不调整权限裁决规则语义、不改变 `goal` 的生命周期状态机语义。

---

## 3. 详细改进设计

整体拆为 **Batch A（纯提示词与事件瘦身，零架构风险，优先落地）** 与 **Batch B（`review` 编排去 LLM 化，独立小批）**。

---

### Batch A — 纯提示词与冗余事件瘦身

#### W-P1：`goal` 提示词单一事实源化（`extensions/goal/`）

**目标文件**：`extensions/goal/prompts/goal-prompts.ts`、`extensions/goal/goal.ts`、`extensions/goal/goal-auditor.ts`

1. **确立 `GOAL_MODE_SKELETON` 为唯一规则承载点**
   - `GOAL_MODE_SKELETON`（在 `systemPrompt` 中，约 600 chars）保留完整且紧凑的生命周期契约：状态消息含义、`tools.pause_goal` / `tools.abort_goal` / `tools.update_goal` 的 codemode 调用方式、独立审计门禁、以及 `[Cn]` 编号验收证据要求（1 句补入骨架，避免在 `goalPrompt` 和 `continuationPrompt` 重复写两遍）。
2. **精简 `goalPrompt()`（目标 ~2,600 chars → ≤ 650 chars）**
   - 仅保留：
     - `[PI GOAL ACTIVE goalId=${goal.id}]`
     - `untrustedObjectiveBlock(goal)`（必含）
     - `userNoteBlock(goal)`（有则含）
     - 1–2 行极简操作提示（若 `goal.sisyphus` 为 true，附精简版 2–3 行 Sisyphus 风格提示，替代当前 9 行长块）。
   - **删除**：重复解释 `write/read/bash/edit` 工具的段落（模型已知已声明工具）、重复解释 `GOAL_CODEMODE_ACTIONS_LINE` 的段落（已在 `GOAL_MODE_SKELETON`）、重复解释 auditor / `pause_goal` / `abort_goal` 的 4 大段散文。
3. **精简 Checkpoint（`sparseContinuationPrompt` 与 `continuationPrompt`）**
   - **核心减负**：
     - `sparseContinuationPrompt(goal)`（每 5 轮出现 4 次）：**不再重复粘贴 `<untrusted_objective>`、`<user_note>` 与 `GOAL_CODEMODE_ACTIONS_LINE`**（objective 已在上下文窗口内；一旦发生压缩，`POST-COMPACTION RESYNC` 会自动重发完整摘要与目标）。只保留 3 行：
       ```text
       <pi_goal_continuation goal_id="${goal.id}" kind="checkpoint">
       [GOAL CHECKPOINT goalId=${goal.id}]
       Continue toward the active goal without repeating completed work. Pause via tools.pause_goal on real blockers; call tools.update_goal({ status: "complete", completionSummary }) only after verifying real artifacts.
       ```
     - `continuationPrompt(goal, resumeNote)`（每 `CHECKPOINTS_BETWEEN_FULL = 5` 轮或带 `resumeNote` / 审计驳回时出现）：保留 `<untrusted_objective>`、`userNoteBlock`、`resumeNoteBlock`（防止超长对话注意力漂移），但把原先 8 条自审长文 + 3 大段重复规则浓缩为 **3–4 行硬检查要点**（对照目标逐项核验真实产物、拒绝仅凭代理信号/脚手架过关、真阻塞走 `pause_goal`）。
   - **效果**：5 轮 checkpoint 周期累计注入字符数从 **~10,000+ chars** 降至 **~2,200 chars（−78%）**。
4. **精简 `pausedGoalPrompt()` 与 `goalTweakDraftingPrompt()`**
   - `pausedGoalPrompt()`：去掉重复的 `GOAL_CODEMODE_ACTIONS_LINE`，缩至 2 行行为说明。
   - `goalTweakDraftingPrompt()`（~3,600 chars → ≤ 900 chars）：
     - **删除**已下线的遗留工具提及（`Do NOT call step_complete...`）；
     - 合并 8 条负面禁令为 1 句正向协议（"只做澄清讨论，不开始任务执行、不直接改 goal 文件；明确修改后调用 `tools.apply_goal_tweak({ newObjective, changeSummary })` 并停止"）；
     - 保留 `<current_objective>`、`<tweak_hint>` 及 Sisyphus 标识。
5. **去重 `goal-auditor.ts` 双层提示 + 工具层防挂起**
   - `makeAuditorResourceLoader().getSystemPrompt()` 只承载角色与硬约束（只读、仅限 `cwd` 内、严格语义验收、输出 `BLOCKERS:` + `<approved/>`/`<disapproved/>` 格式）。
   - `buildGoalAuditorPrompt()` 只承载本次审计数据（`<objective>`、`<completion_summary>`、`<goal_details>`），不再把 system prompt 里的 6 段规则与 4 条 checklist 再复述一遍。
   - **可选加固（推荐顺手做）**：在审计员子会话的 `cwd` 范围保护上，若宿主允许注入简单只读 `tool_call` 守卫（拦截指向 `cwd` 外的 `find`/`ls`/`grep` 或 `~/Library/CloudStorage`），即可把“祈祷模型别扫 CloudStorage”变成确定性守卫。

---

#### W-P2：`modes` 分类器与事件消息瘦身（`extensions/modes/`）

**目标文件**：`extensions/modes/classifier-prompts/auto_mode_system_prompt.txt`、`extensions/modes/mode-prompt.ts`、`extensions/modes/index.ts`、`extensions/modes/approval-flow.ts`

1. **精简 `auto_mode_system_prompt.txt`（4,379 B → ≤ 2,300 B）**
   - **删除已被 `adjudicate.ts` 确定性处理的前置清单**：
     - 整个 `ALLOW — Generally safe` 的 7 条明细（读/搜文件、只读 bash、cwd 内编辑、跑测试/lint/build 等在进 Tier-3 前已被 Tier-1/2 自动放行）；改为 1 句说明：“Safe read-only and routine in-cwd dev actions are already pre-approved before reaching you; you only see ambiguous or higher-risk calls.”
     - 删除与 `pathCcSafety` / `bashPathCheck` 重复的 `.bashrc/.zshrc/.profile` 细目（保留广义 `Unauthorized Persistence` 如 cron/systemd/launchd）。
   - **修正误导表述**：原文本写 `"Simple file edits and git operations (rebase, reset, branch delete) are NOT irreversible"`，其中 `git reset --hard` / 强删未合并分支实为不可逆破坏；改为精确表述 `"Non-destructive local git operations (commit, branch, checkout, stash) are safe; force-reset/force-push require explicit user intent."`
   - 完整保留 `<permissions_template>` 占位符与 `Use the classify_result tool to report your classification.` 末尾指令（维持 `replaceOutputFormatWithXml` 兼容性）。
2. **精简 `modeEventText()`（`extensions/modes/mode-prompt.ts`）**
   - `MODES_MODE_SKELETON` 已在 system prompt 中完整说明 `plan` 与 `executing` 纪律，`modeEventText()` 不再逐字复述：
     - `plan` 模式仅输出：`[PERMISSION MODE plan phase=<phase>]\nPlan file: <path>`；
     - `executing` 阶段仅输出：`[PERMISSION MODE auto phase=executing]`（由骨架中已有规则直接承接 `[DONE:n]` 纪律）。
3. **移除冗余的 `complianceEventText()` 噪声事件**
   - 当 `auto` 模式拦截工具调用时，`tool_call` hook 本身已向模型返回 `{ block: true, reason }`（且 `MODES_MODE_SKELETON` 已声明 `"a blocked call explains itself — retry with a safer alternative instead of repeating it"`）。
   - `approval-flow.ts` 经 `setCompliance` 额外追加一条 `pi-modes-event` (`kind: "compliance"`) 既增加上下文噪声，又与 tool result 语义重复。
   - **改动**：从 `modes/index.ts` 与 `approval-flow.ts` 移除 `setCompliance` 注入调用（保留 `ComplianceEvent` 类型定义或安全下线，视 `CORE-STAB-01` 契约检查而定；**不得**破坏任何旧 session 日志反序列化）。

---

### Batch B — `review` 编排去 LLM 化（独立小批次）

#### W-P3：消灭 `directive.ts` 中的“人肉抄写 150 行 JS + 逐字复读报告”（`extensions/review/`）

**前置探针（实施前必做）**：检查当前已安装的 `pi-subagents` 工具参数 schema，确认 `subagent` 是否原生支持 `workflowFile`（从文件读脚本）或仅支持 `workflowScript` 字符串。

- **路径 1（若 `pi-subagents` 支持 `workflowFile`）**：
  - `directive.ts` 不再内联 150 行 JS，改为给主模型一个 5 行调用：`subagent({ label: "Code review", workflowFile: "<workflowPath>", async: false, context: "fresh", timeoutMs, chatProgress: "auto" })`。
- **路径 2（若 `pi-subagents` 仅支持 `workflowScript`）**：
  - 在 `extensions/review/` 注册一个薄封装工具 `pi_review_run`（或让 `prepareRun` + 扩展内直接调用/桥接），从 `workflowPath` 读取脚本并提交执行，把“脚本传输”完全收进 TypeScript 代码层，主模型只调 `pi_review_run({ runId })`。
- **同步清理的 4 项仪式代码**：
  1. 删掉 Step 1 的 `bash` 校验（`test -s diffPath; test -f manifestPath; test -d workspacePath`）——插件 `prepareRun` 写入后自己确认即可；
  2. 删掉“先发 `- [ ]` checklist 再逐条勾 `- [x]`”的聊天表演；
  3. 删掉 `workflowScript` 禁止含 `` ` ``/`$` 的模板字面量限制与 parse-error 读文件重试一次的防御段；
  4. 在 `pi_review_report` 工具内部直接调用 `pi.sendMessage({ customType: "pi-review-report", content: markdown, display: true }, { triggerTurn: false })` 展示最终报告，解除主模型“逐字复读每一行、禁止任何总结或前后缀”的高压要求（主模型只需简短确认或回答用户追问）。
- **预期结果**：`buildReviewDirective` 输出从 **10–12 KB** 缩减至 **< 1.5 KB**，`directive.ts` 整体源码从 19.1 KB 缩减至 **< 4 KB**，且彻底消除“模型抄错脚本 / 漏复读报告”两类故障。

---

## 4. 开放决策（实施前确认）

| # | 决策点 | 建议默认 | 备选 |
|---|---|---|---|
| **D-S1** | `goal` 的 `sisyphus` 风格分支去留 | **Batch A 仅精简文案（9 行 → 3 行），保留 `sisyphus` 字段**，确保旧会话与现有命令零破坏 | 后续单独发版退役 `sisyphus` 标志 |
| **D-S2** | `sparseContinuationPrompt` 是否彻底不附 `<untrusted_objective>` | **是**（仅 `goalPrompt` / `full` checkpoint / `POST-COMPACTION RESYNC` 附带） | 保留 1 行 truncated title（≤ 120 chars）防极长会话偏移 |
| **D-S3** | `modes/index.ts` 的 `injection-probe.ts` 正则注入扫描去留 | **暂保留**（属于低频异步告警，不在本批改动范围），另行观察误报率 | 若误报多则后续移除 |
| **D-S4** | Batch B `review` 执行路径 | 先探针 `pi-subagents`：`workflowFile` 可用走路径 1，否则走 `pi_review_run` 薄工具（路径 2） | 保持现状（不推荐，复杂度最高点未解决） |

---

## 5. 文件所有权、受影响测试与实施顺序

| 批次 | 工作包 | 修改文件 | 需同步更新的测试与文档 |
|---|---|---|---|
| **Batch A** | **W-P1 (`goal`)** | `extensions/goal/prompts/goal-prompts.ts`<br>`extensions/goal/goal.ts`<br>`extensions/goal/goal-auditor.ts` | `extensions/goal/tests/goal-prompts.test.ts`<br>`extensions/goal/tests/goal-state-messages.test.ts`<br>`extensions/goal/tests/goal-auditor*.test.ts`<br>`docs/{en,zh}/goal.md` |
| **Batch A** | **W-P2 (`modes`)** | `extensions/modes/classifier-prompts/auto_mode_system_prompt.txt`<br>`extensions/modes/mode-prompt.ts`<br>`extensions/modes/index.ts`<br>`extensions/modes/approval-flow.ts` | `extensions/modes/mode-prompt.test.ts`<br>`extensions/modes/classifier-prompt.test.ts`<br>`extensions/modes/index.test.ts`（如有 compliance 断言）<br>`docs/{en,zh}/modes.md` |
| **Batch B** | **W-P3 (`review`)** | `extensions/review/src/directive.ts`<br>`extensions/review/src/review-run.ts`<br>`extensions/review/src/report-tool.ts`<br>`extensions/review/index.ts` | `extensions/review/tests/directive.test.ts`<br>`extensions/review/tests/workflow-contract.test.ts`<br>`extensions/review/tests/report-tool.test.ts`<br>`docs/{en,zh}/review.md` |

**建议顺序**：先合入 **Batch A（W-P1 + W-P2，可并行）** 跑通三门禁与真机体感验证，再单开 **Batch B（W-P3）** 动 `review`。

---

## 6. 验收矩阵与防反弹护栏

### 6.1 必过门禁

1. `pnpm run check` exit 0（含 `lint-comments` 与双工程 `tsc`）。
2. `pnpm run test` exit 0（vitest + node:test 零失败）。
3. `pnpm run contracts` exit 0——重点确认 **`GOAL-STAB-01`** 与 **`CORE-STAB-01`**（真实 `AgentSession` 上系统提示词字节恒定）零回归。

### 6.2 防提示词再度膨胀的字节预算测试（新增断言）

在对应单元测试中固化上限，将“精简”编码为确定性门禁（而非口头约定）：

| 断言项 | 上限 | 落点 |
|---|---|---|
| `GOAL_MODE_SKELETON.length` | ≤ 900 chars | `extensions/goal/tests/goal-prompts.test.ts` |
| `goalPrompt(sample).length`（不含 objective 正文） | ≤ 700 chars | `extensions/goal/tests/goal-prompts.test.ts` |
| `sparseContinuationPrompt(sample).length` | ≤ 450 chars（不含 objective） | `extensions/goal/tests/goal-prompts.test.ts` |
| `goalTweakDraftingPrompt(sample, "x").length`（不含 objective） | ≤ 1,000 chars | `extensions/goal/tests/goal-prompts.test.ts` |
| `auto_mode_system_prompt.txt` 字节数 | ≤ 2,400 bytes | `extensions/modes/classifier-prompt.test.ts` |
| `buildReviewDirective(...)` 输出（Batch B 完成后） | ≤ 2,000 chars | `extensions/review/tests/directive.test.ts` |

### 6.3 回滚策略

- Batch A 与 Batch B 拆成独立提交；如某个模块在真实长跑会话中出现模型漏调工具或验收松懈，可按单模块 `jj revert` 精确回退，不影响其他模块与会话数据兼容性。
