# PROGRESS

## 2027-01-02 命令面收口（spec `2027-01-02-slash-command-consolidation.md`，双仓库）

- `extensions/core-panel.ts`（新）：`CorePanelRegistry` + 唯一 `/core` 命令（交互面板 / 无 UI 时 MCP 状态面板 / 直调子命令 `compact` `permissions` `profile` `rules` `exposure` `mcp` `goal-settings`）；`extensions/index.ts` 先建 registry、最后统一注册。
- modes：`/mode` 唯一顶层（带补全）；`/ask` `/plan` `/auto` `/bypass` `/permissions*` `/model-profile` `/plan-execute` 删除，前两者并入 `/core`。
- goal：`/goal` 13 合 1（裸状态 / `<topic>` / `pause|resume|clear [note]`）；`goal-settings` 进 `/core`；提示文案全部改指 `/goal …`。
- review：`/review` 4 合 1（`config|agents|show` 子命令）。
- compaction / rules / mcp-gov：子命令化；`cc-panels` 与 `session-exclusivity` 文案同步。
- 契约：`test/contracts/README.md` 新增 CMD-SURFACE-01（`test/lib/command-surface.test.ts`），SC-CMD-NOW / GOAL-STAB-01 / LOOP-EXCL-01 改名；`goal-registration-order` 只钉 `["goal"]`；新增 `extensions/goal/tests/goal-command.test.ts`。
- 门禁：check 0 / test 0 / contracts 0（见 rex-flow 报告）；TUI 侧对应改动在 `pi-claude-code-tui` 同名 bookmark。

## 2026-12-27 SC 与 OBS 改进（spec `2026-12-26-context-economics.md`，P0–P6）

- **打回 1（R1–R5，2026-12-27）**：
  - R1 信号格式：`signals/commands.ts` 新增 `toolResultInfo(message)`（`toolCallId` / `toolName` / `isError` 在消息上，text 块拼输出），`owningToolCall` 走回溯时跳过夹在中间的空消息 / custom 条目，`commitSucceeded` / `testPassed` 以 `isError` 为准，文本只用强失败特征（非零计数、`FAIL` / `✖`、`test result: FAILED`、AssertionError、Traceback、`exit=N` N≠0；eslint 的 `✖ N problems (0 errors)` 不算）；台账 `ledger/verification.ts` 复用同一判定。测试：`tests/helpers.ts` 的 `toolResultEntry` / `toolResultFor` 改成真实格式（先在旧代码上跑红：4 个用例失败，再修绿）；契约 `test/contracts/compaction-signals.test.ts`（SC-SIG-REAL，3 条）用真实 `AgentSession` + `probe.fakeBash` 产生工具结果，不手写消息。真实会话回测（`research/.../sig_rate.mts`，1119 个会话、41540 个工具结果）：git 提交 371 个结果触发 94.9%，未触发的 14 个 isError、5 个 nothing-to-commit；测试 2038 个结果触发 64.6%，未触发 131 个 isError + 约 590 个掩盖失败。抽查 24 条分歧（8 条 isError=false 但文本判失败且输出像成功、8 条 isError=true 但提交 / 测试已发生、8 条掩盖失败）：文本判定几乎都对（`npm test exit=1`、SyntaxError、Unhandled error 都是掩盖的真失败），真误判只有 eslint 的 `✖ N problems (0 errors)`（已修）和「测试过了、链尾另一条命令失败」（保守算失败）。
  - R2 切模型：`resolveSummaryModel` 只在新模型装不下时用切换前的模型；`previousSessionModel` 在提交成功（reconcile committed）与会话重置时清除。测试：单测 `§2.3 resolveSummaryModel after a model switch`（改写）、契约「切换后第一次用旧模型、第二次用当前模型」（真实 `setModel`）。
  - R3 按需：`policy.ts#onDemandComputeDecision` 给每个阶段一个诚实的答复；`/smart-compact now` 在 refused 时按用户要求重新开始（`compute-start` 事件 `onDemand` 允许 refused→computing 并清掉 `refusedUntilP`），infeasible-window / degraded 直接说不能开始；`launchCompute` 失败路径统一走 `failCompute` 复位 `commitAsap`；`model_select` / `session_start` 走同一入口（onDemand）。测试：policy 1 组、state 1 条、契约 2 条（拒算后复位并二次重启、不可行窗口不谎报）。
  - R4 报告：按 §5.2 重写（见 CHANGELOG）。本机核对：refused 11（全是 `ledger-self-check-failed`，与 `local_sc_cycles.py` 一致）；`--since 2026-12-06T12:30Z` 的回退行 threshold 3 / manual 3 / overflow 1，与原始 `fallback-start` 行逐条一致（`local_sc_cycles.py` 的 2 是其文件过滤所致）。
  - R5 口径：见 P4 条目的更正；锚点退路 1 个。
  - 其他：`growthSamples` 在 `session_start` 清空；pi-subagents 的 prunable worktree 记录已清理。
- **打回 2（4 处小缺陷，2026-12-27）**：(1) 新增 `forgetSessionState()`，`session_start` / `session_shutdown` / `session_tree` 三个重置处理器都调用（清 `commitAsap`、`previousSessionModel`、`growthSamples` / `growthModel` / `tokensAtComputeStart`）——打回 1 时写在报告里但代码里确实漏了。(2) `model_select` 只在 `commitWindow === "auto"` 时算窗口计划，否则用 `settings.precomputeRatio * tn`；契约「model_select launches on the window plan only under commitWindow auto」：切到 47K 窗口后 12.8K token 的上下文，off 不启动、auto 启动。(3) `sc-report.mjs`：outcome 枚举改成 `fellthrough` / `served`（本机复核：magpie glm-5.4 fellthrough 2、CPA glm-5.4 supplied-to-native 1，与 `local_sc_cycles.py` 一致）；压缩后长度只记一次（compaction 条目 + 其后首条带 usage 的 assistant 消息，缺则 outcome / applied 行兜底；本机 CPA glm-5.4 的 p90 从 150.9K 回到 132.9K，magpie glm-5.4 p50 从 70K 变 64K）；`--since` 保留 `session` / `model_change` 行；单测 `test/lib/sc-report.test.ts` 加到 6 条（枚举、兜底、`--since` 保留 sessionId 并让 OBS 重读归到有 pack）。(4) SC-SIG-REAL 第一个用例给 `pnpm run check` 返回通过输出并断言 `verified`；顺带修了契约夹具：pi 调 `execute(toolCallId, params, …)`，假工具之前把 id 当成了参数（提交用例因此是靠「提交不看文本」蒙过的）。门禁：check 0；test 0；contracts 0。
- **P6 已做（§5.2 回测报告）**：`scripts/sc-report.mjs` 已按打回意见重写，内容见「打回 1」R4。本机结果（全部会话）：magpie glm-5.4 32 周期、applied 21、refused 11（34.4%），就绪摘要压着不提交 21 次 p50 7 分钟，阻塞回退 3 次 p50 2.6 分钟，切断一轮 24/24，压缩后上下文 p50/p90 70K/117K，重复读 43.2%，OBS 重读（有 pack）>10KiB 1–2 回合 0%、3–32 回合 27.2%；CPA glm-5.4 47 周期、applied 35，压着不提交 p50 44.7 分钟，重复读 37.4%，OBS 重读 >10KiB 3–32 回合 11.9%。单测 `test/lib/sc-report.test.ts`（4 条）。
- **P5 已做（§2.3 手动 / 按需 / 切模型 / 恢复）**：`fallback.ts#decideFallback` 对 manual 不再返回 native——就绪快照→supply，在算→wait-for-ready，否则 regenerate（均受 `fallbackDeadlineMs`），调用方拿到 undefined 才走原生；`/smart-compact now` 子命令置 `commitAsap` 并直接 `launchCompute`（必要时），下一个 ready 且 applySafe 的 boundary 以 `decided=true` 提交；`policy.ts` 新增 `compute-start` 事件（idle→computing，供按需启动）与 propose 的 `decided` 旁路（按需 / 窗口决定不再被静态 applyRatio 拦住——这是本阶段用契约测试抓出的真 bug：P4 的窗口提交在 P 低于 applyRatio 时会被 policy 静默拒绝）；`state.ts#onComputeStart`；`model_select` 处理器：按新模型算 Tn，已过启动点就启动，`resolveSummaryModel` 新增 `previousModel`（切换前模型装得下就优先，配置模型窗口过小时的回退顺序也先看它）；`session_start` 已过启动点立即启动。契约 `test/contracts/compaction-manual.test.ts`（SC-CMD-NOW）：`/smart-compact now` 后 compute-ready，下一轮提交 precompute 条目并 applied。单测：fallback 2 条、resolveSummaryModel 1 组、compute-start 1 条、propose decided 1 条。门禁：check 0；test 0；contracts 0（110 + 4 todo）。
- **P4 已做（§2.2 启动点 + §3.2 提交窗口）**：`settings.ts` 新增 `commitWindow: "off" | "auto"`（默认 off，非法值告警回退；SC-CFG-01 行已登记）；`policy.ts` 新增 `commitWindowPlan(tn, growthSamples, fit)`（强制线 `Tn − 12K`、窗口 `min(45K, 12% Tn)`、增长 p90 不足 3 样本取 17K、POL-09 门禁）与 `windowCommitDecision(grown, window, position, atForceLine)`；`state.ts` 增 `policyOverride`（派生比例覆盖运行时策略）与 `windowAnchor`（摘要就绪时的 token，随快照清零）；`index.ts` 在 boundary / launchCompute 用计划派生比例算可行性与切点，compute-ready 记增长样本（换摘要模型清零）与 anchor，ready 且 applySafe 时按窗口规则决定提交，`measure()` 与 `/smart-compact status` 显示 start / window / force。回放 `research/2026-12-26-readout-scripts/sc_window_replay.mts`（R1 修复后重跑）：60 点——自然边界 38（task-end 20、git-commit 13、verified 5），强制 1，未判定 21（20 个在录制点（0.92）前没有停顿，窗口会继续等到强制线，历史看不到那一段；1 个没有带 tokens 的 compute-ready 行）；按全部点算自然边界 63%，按已判定算 97%；锚点 58 个同条目、1 个退到下一个投影条目、1 个无锚点；等待增长 p50 3.3K / 均值 8.5K。（首版报的「94%」只算了已判定的 36 个，且当时 git-commit / verified 信号因 R1 根本不会触发。）测试：settings 2 组、policy 2 组、state 1 组。顺手修正 P3 的 fake host：`getActiveTools` 现在含注册的非 codemode 工具（像 pi 一样把 `exposure: "codemode"` 的 goal 工具排除在声明集之外），否则 goal 的 E13a / 声明集恒定用例会红。「20 次压缩现场验收」等用户安装开启 auto 后再做。门禁：check 0；test 0；contracts 0。
- **P3 已做（§4.2 修重读）**：core `observation.ts` 的 `placeholderFor(observation, { recall })` 头部写明「已完整发送过、是收起不是截断」，取回行按 `recall` 分支（有 `obs_recall` → 调用提示 + 「只在需要细节时取回」；没有 → 用 `read` 加 `offset`/`limit` 读存档路径）；`projection.ts` 的 `projectContext` 增 `recall` 参数，`index.ts` 用 `pi.getActiveTools()` 判定（宿主答不上来时按有处理——本工厂自己注册了该工具）。pi-subagents（bookmark `w/obs-recall`，2 个提交）：`child-tool-plan.ts` 在白名单含 `read` 时把 `obs_recall` 加进 `effectiveToolAllowlist` 但不进 `requiredChildTools`，`excludeTools` / 能力上限不含它时不加，显式声明仍算必需；`docs/agents.md` 与 CHANGELOG 已写。测试：core 新增 2 例（两种提示、跨请求逐字一致）；pi-subagents 新增 1 例、8 处既有 allowlist 断言加上 `obs_recall`。门禁：core check 0 / test 0 / contracts 0；pi-subagents typecheck 0，lint 1（`src/tui/fleet-status.ts` 未用参数，12-15 起就在），test:unit 4619 中 3 失败（`resolveGlobalNpmRoot` 超时、`render-helpers` ×2）—— 在 main 的临时 workspace 里同样失败，与本改动无关。
- **P2 已做（§2.1 修拒算）**：`summarizer.ts` 的 `customInstructions` 写明目标 20,000 字符 / 硬上限 `maxSummaryChars`、有上一次摘要时合并精简、原样引用最近请求；`retryHint(failures)` 按真实失败码给提示（去掉 `[i]` 后缀再匹配：`assembled:max-length` → 缩短，空/截断/只有推理 → 补全，缺标题 → 加标题）；`softAcceptable`：只剩 `assembled:headings` 或 ≤ 1.5 倍上限的 `assembled:max-length` 时重试后接受并带 `softFailures`（compute-ready / applied 行 `softAccepted: true` + `failures`），硬性项仍拒绝。`policy.ts`：`compute-failed` 事件带 `P`，拒算时记 `refusedUntilP` = 拒算压力与强制线的中点，boundary 在 `refusedCooldownTurns` 未满但压力到中点时即可再算（中点未知时仍按轮数）；`reconcile-committed` 清零 `refusals` 与冷却。`state.ts` / `index.ts` / `metrics.ts` 把 failures / attempts / summaryModel / softAccepted 写进行。测试：summarizer 新增 4 组（首试要求、按原因重试、软接受 vs 硬拒绝、纯函数），policy 新增 2 组（中点再试、提交清零）。**Air 验证**（ssh 只读，用 Air 的 magpie/muse-ember-1.1，共 13 次调用 ≤ 20）：4 个历史 `validation` 拒算点（SFC_Online_Infra 12-22 / 12-26×2、SFC_AMASGO 12-25）全部通过——3 个首次即过（24.9K–29.3K 字符），1 个 split-turn 重试后过（33.4K 字符）；临时文件两机已删，Air 配置与安装未动。门禁：check 0；test 0；contracts 0。
- **P1c 已做（§3.5 文件清单）**：`buildPreparation` 的 `fileOps` 只含本周期提取（与 pi 逐项一致），上一次压缩的清单以 `previousFileLists` 单独携带——pi 写的（`details` 且无 `fromHook`）与 SC 自己写的（`details.ccCore`）都认；`computeFileLists(fileOps, previous?)` 新的在先（本周期按最近使用倒序）、再接旧清单，`MODIFIED_FILES_CAP` 100 / `READ_FILES_CAP` 50；`formatFileOperations` 复刻 pi 的尾巴格式，`withMergedFileLists` 在 `compact()` 返回后替换文件清单段。测试：SUM-01/SUM-02 差分改为「提取 = pi 去掉种子」+ 合并结果逐项断言；新增连续 SC 压缩保留旧文件、上限与排序、尾巴重写 3 组用例。门禁：check 0；test 0；contracts 0。
- **P1b 已做（§3.3 精简台账）**：`ledger/directives.ts` 重写——`collectDirectives(region)` 只收用户消息并过滤 rex-flow 派单/模板（`[rex-flow 角色`、`<!-- assignment-meta:`、`<!-- skill-inject: begin`），`renderDirectives(directives, budget, rest)` 最新在前、原文、受 `directivesMax`/`perDirectiveMax`/`maxDirectiveLines` 约束，其余一行 `+N older user messages — originals remain in the session file <path> (prefer session_recall; …)`；删除 `parseCarriedDirectives` / standing 分类 / 折叠阶梯，`standingPatterns` 设置键保留但不再读；`LedgerDegradation.directivesDropped` 新增（refused 行 `ledger.directivesDropped`）；`LedgerProviders` 增 `sessionFile` / `sessionRecall`（`pi.getActiveTools()`）；自检只看 `renderedDirectives`。摘要要求加「原样引用用户最近的请求并写明做到哪一步」。测试：LED-02/02b/R2/LED-08/B1/行上限/D6 改钉新契约，RB6/G1×2 与折叠阶梯用例随行为删除；契约 R3 改读 `lastLedgerBlockBody`。回放：台账 p50 4,092 → 2,135 字符、指令行 2,765 → 576、只剩编号 2,111 → 0、自检失败 0。门禁：check 0；test 0；contracts 0。
- **P1a 已做（§3.1 修切点）**：`signals/commands.ts` 统一命令识别与工具结果归属；`signals/generic.ts` 的 `signalWeight` 经 `SIGNAL_WEIGHT_KEY` 查设置键（旧测试传 kebab 键仍兼容）；`userSignal` 看下一条是否用户消息；`toolTurnSignal` 看上一条是否工具结果；`gitCommitSignal` / `verifiedSignal` 用 `owningToolCall` 在该次调用最后一条结果之后判定（`commitSucceeded` / `testPassed`）；`goalStepSignal` 只认 complete/aborted 且下一条须是回合边界；`selectCut` 把「紧跟用户消息之后」降为最后手段（第二轮再考虑）。新增 `tests/cutpoint-defaults.test.ts`（7 例，先红后绿）；CUT-03 / W8 改钉新语义；契约夹具 `compaction-protection` (a)(b)(c)、`compaction-off-invariants` INV-7、`compaction-length-boundary` 去掉多出的一条响应（切点不再切断回合 → 摘要只调一次模型）。回放脚本 `research/2026-12-26-readout-scripts/sc_cut_replay.mts`：59 个 SC 压缩点，旧代码 {user 29, plain-turn 15, verified 15}、切断 36、最新请求被压 29（可避免 15）；新代码 {user 27, tool-turn 26, plain-turn 3, run-closed 2, idle-gap 1}、切断 5、被压 14（可避免 0）。门禁：check 0；test 0；contracts 109 + 4 todo。
- **P0 已做（§5.1 补记录字段）**：`types.ts` 新增 `CommitReason`；`signals/commands.ts`（bash `command` + `edit`/`write` 的 `then_run.command` 提取、`git -C … commit` / `jj commit` / `pnpm test|run check|contracts` / `tsc` 识别、工具结果归属与「是否该次调用的最后一条结果」判定）与 `signals/commit-position.ts`（`commitPositionOf`：run/goal 结束 > git 提交成功 > 测试通过 > 一轮结束 > 强制）；`state.ts` 记录 `summaryModel` 并在 refused 行带 `failures`/`attempts`/`summaryModel`、applied 行带 `summaryModel`/`commitReason`；`index.ts` 的 `measure()` 带 `startTokens`/`forceTokens`，proposal 行带 `commitReason`/`cutClass`。契约表 SC-MET-01 / SC-ENT-01 行先登记再写测试；新增 `tests/commit-position.test.ts`（4 例）与 `metrics.test.ts` 2 例。门禁：check 0；vitest 94 文件 1120；node:test compaction 套件 335（+6）；contracts 0。
## 2026-12-10 工具面瘦身批（spec `2026-12-10-tool-surface-slimming.md`，依据本机会话审计）

- **Batch 1 已做（T1.1–T1.4）**：`plan_ready` / `pi_review_report` / `get_goal` / `propose_goal_draft` / `TaskList` 迁 `exposure: "codemode"` 并去掉 prompt 元数据，`create_goal` 删除；plan 事件、`/review` 指令、`/goals` 起草提示、bg-shell 报错都带 `tools.<name>(…)` 调用形式；plan 门禁新增 `PLAN_MODE_CODEMODE_TOOLS` 放行名单，goal stop 锁放行只点名 `get_goal` 的脚本，`TaskList` 进 `core-internal` 族。新门禁测试 `test/lib/tool-surface-slimming.test.ts`（TOOL-SURF-01；TOOL-BUDGET-01 以 todo 占位，Batch 3 转正）。契约：README 新增 TOOL-SURF-01 / TOOL-BUDGET-01 两行，XPKG-06 / GOAL-STAB-01 / CORE-FAM-01 / CORE-STAB-01 行同步；SM-03 夹具重标（DEVIATIONS #152）。门禁：check 0；vitest 88 文件 1058 通过（+1 todo）；node:test 7 套 1146 通过；contracts 109 通过 + 4 todo。偏离见 `DEVIATIONS.md` #144–#152。
- **Batch 2 已做（T2.1–T2.4）**：`bash.waitFor`（含 `foreground.ts` 的输出匹配 / `waitFor` promote 分支与互斥校验）、`TaskOutput.filter`（含 `output.ts` 正则分支）、`obs_recall.tail` / `context`（过滤上下文固定 2 行）、`write` 覆写（`WRITE_THEN_RUN_DESCRIPTION` / `baseWrite` / `writeTemplate` / `TOOL_DESCRIPTION_GUIDANCE` / `writeOptions`，`selfCheck` 改查 `edit`）全部移除；契约 README XPKG-04 / XPKG-05 行先改、断言后改。真实宿主 CORE-STAB-01 增补「`edit` 带 `then_run`、`write` 是内置」。门禁：check 0；vitest 88 文件 1058 通过（+1 todo）；node:test 7 套 1133 通过（−13 = waitFor 10 + filter 2 + tail 1 条随参数删除）；contracts 109 通过 + 4 todo。偏离见 `DEVIATIONS.md` #153–#155。
- **Batch 3 已做**：`bash` / `TaskOutput` / `TaskStop` / `edit.then_run` / `obs_recall` 文案按 spec 参考稿压缩，`obs_recall.promptSnippet` 删除；审计口径实测 `bash` 266（净增 118）、`TaskOutput` 112、`TaskStop` 48、`edit` 452（净增 89）、`obs_recall` 100，合计 978、core 净增 467（改造前 2,711 / 2,093）。TOOL-BUDGET-01 由 todo 转正：单工具上限 + 合计 ≤ 1,120 + 净增 ≤ 500，并以 pi 内置底座（bash 148 / edit 363）为跳线。前后对照与真实宿主测量见 `~/Coding/Pi-Extension/research/2026-12-10-tool-usage-audit.md`。门禁：check 0；vitest 88 文件 1059 通过（TOOL-BUDGET-01 转正，无 todo）；node:test 7 套 1133 通过；contracts 109 通过 + 4 todo。偏离见 `DEVIATIONS.md` #156–#159。
- **Batch 1 复审修复已做**：`isCoreOnlyCodemodeScript` 改为只扫代码的 fail-closed 词法器（字符串 / 模板文本 / 正则 / 注释内容抹空；未闭合字面量与正则-除号两可的 `/` 不算 core-only），`this` 与 `globalThis` 并列禁用；plan 门禁与 goal stop 锁补了带 `\n` 参数的放行用例，`core-internal-tools` 单测覆盖词法器的每条规则与藏代码的对抗样本；acorn 差分模糊测试（三轮，每轮 7 种子 × 10 万）0 漏放；逐行复审补修转义反引号与 CR / LS / PS 行终止符两处词法缺陷（QuickJS 实测可绕过）。另删 `CORE_DECLARED_TOOL_NAMES` 里重复的 `TaskList`、修 `promotedText` 缩进。门禁：check 0；vitest 88 文件 1060 通过；node:test 7 套 1133 通过；contracts 109 通过 + 4 todo。偏离见 `DEVIATIONS.md` #160。

## 2026-12-06 评审修复批（用户：一份外部 review，逐条核实后修真问题）

- **核实口径**：review 的行号多数对不上当前文件，按描述定位后逐条读码 + 探针复现（`/tmp` 下的 tsx 探针 + 临时 vitest 用例），7 个新用例先红后绿；compaction `?? 128_000 - tn` 优先级问题属实但零运行时影响（`buildPreparation` 不读 `reserveTokens`，pi 的 `compact()` 里是 `_reserveTokens`），只加括号；`autoAllowMatched` 分支确实被下一行包含，但行为被 `adjudicate.test.ts` 钉死，不动。
- **bypass 指示器**：`onSessionStart` 定下 `currentMode`（flag → 持久化 entry → 子代理继承）后 `setBypassIndicator(currentMode === "bypass")`，第三个 `session_start` 监听器不再只看 `--permission-mode`。此前 `--continue` 恢复的 bypass 会话 / 子代理继承的 bypass 下 `isBypassActive()` 为 false，mcp-gov broker mirror 按 allow 规则/会话授权裁 → MCP 调用静默 deny。
- **[C4] 自修改守卫**：`protected-writes.ts` 只拦 `write`/`edit`（read/grep/find/ls 放行）；`matchProtectedPath` 目标先 `expandUserPath` → `resolve(cwd)` → `realpathNearestExisting`，entry 同样 canonicalize——write 工具接受的 `~`、相对、`..`、链接目录拼写不再绕过。既有用例「relative path inputs return null (callers resolve first)」钉的正是这个 bug 的契约，改为「相对路径按 cwd 解析」。
- **auto/bypass 对齐**：auto 的 edit/write 分支改查 `pathSensitive || pathCcSafety`（cwd 内写 `.mcp.json`/`.vscode`/`.gitmodules`/`.zshrc`/`.claude.json`/`.ENV` 不再直接放行而 bypass 反而弹窗）；`isCcSafetyPath` 用 `realpathNearestExisting` 解析尚不存在文件的上层链接（cwd 内链接指向 `.git/hooks` 不再漏过）。`expandUserPath` 与 protected-writes 的 home 改读 `process.env.HOME ?? homedir()`，与 `coreAgentDir()` 同源。
- **web-gov**：`resolve` 对 `deny`/`ask` 的 `domain:` 规则覆盖子域（与 `isPreapproved` 同口径），父域 deny 不再经预批准子域绕过；`allow` 仍精确匹配（待用户定）。
- **顺手**：compaction `reserveTokens` 加括号；`path-permission-match.ts` 删不可达的 `~/` 分支（`~/x` 展开后已是绝对路径，被 `isAbsolute` 接住）与同值三元 `ruleForGlob`。
- **复查补修（第二轮 review）**：web-gov `matchesRule` 没跟 `resolve` 一起改，`hasExplicitAskRule` 在子域上仍为 false → 显式 ask 规则在 bypass 下被静默放行；现在两者共用 `domainRuleMatchesHost`（deny/ask 含子域，allow 精确）。`takeBaseline` 与 `tool_call` 同读 `process.env.HOME`；`regenerateNow` 的 `selectCut` 补传 `signals`（兜底重算也能吃到业务边界加分）。
- **回测工具 `scripts/compaction-replay.mjs` 保真度修复（阶段 1）**：review 的 6 处全部核实属实，修了 5 处——rate-adaptive 公式除反（实跑：增速 ≤20K/min 的会话触发点 −300K～−227K，Turn 1 就预压；W2「朴素自适应严格更差」是它的产物）、`cutView` 按上次压缩的 `firstKeptEntryId` 切片 + 携带真实正文/工具参数/工具输出 + 传入四个边界信号、`sessionThreshold` 只取原生 entry 上簇（本机语料全量中位数 375K、只排 fromHook 327K，真实 500K）、含控制器提交的会话排除出反事实、V8b 用生产 `estimatePost` 在真实长度上算、穿越结算四腿 + 原因码 + `m1b`/`m6b` 新指标、M8 真正评估 `estimatePost`（但视图缺 thinking/custom/旧摘要，M8 p50≈2.0 测的是视图完整度）。复跑（11 会话/12 穿越/13 手动）：fixed-lead 系列 M1 1.00 白做 0.00；修正后速率自适应 M1 0.75 接管 1.00 白做 0.00。W2 的「11 次遗漏」= 小窗口会话 8 次手动 + 500K 会话 3 次手动 `/compact`，从不是遗漏。新增 5 个回归用例；docs en/zh compaction.md 新增「回放保真度修复」节。阶段 2（经济学）已按 Gemini 的 spec `spec/2026-12-06-smart-compaction-phase2-economics.md` 实施（W2-1…W2-3；W2-4 的 Air 语料已于 12-05 被清空、无副本）：三模块、去重、窗口表阈值、延迟 profile、双轨模拟、经济量、网格扫描、帕累托前沿、可读报告；顺带修正阶段 1 视图（补 thinking 与工具结果后 `chars/3.5 ≈ usage`，M8 ≈ 2.0 是视图问题）。本机 478 会话：默认 0.60/0.75 压缩频率 3.1× 原生、白做 50%、+7.9M token；lead-25k 为前沿（1.11×、接管 1.00、白做 0），标签 directional-candidate（n=10 穿越、无快增速会话）。默认值未改，O2 决策归用户。随后 review `REVIEW-2026-12-06-smart-compaction-phase2.md` 的 4 处（原生基线无裁剪比例、lead-adaptive 无下界钳制、Track A 忽略 p90、aggregate 重复计数）已修并有回归用例；修正后 lead-25k +0.3M、lead-adaptive +1.0M（白做 0）、默认 +8.6M。O2 现场试验：`~/.pi/agent/core-compaction.json`（不是 settings.json）写 `{precomputeRatio:0.88, applyRatio:0.92}`（比例组需 targetPost < pre < apply，单独改 pre 会被整组回退），一周后看 `compaction-metrics.mjs`。
- **提示词与 Harness 瘦身（spec `2026-12-06-prompt-and-harness-slimming.md`）**：Batch A 已做（`goal` 骨架单一事实源 + 消息精简 + 审计员双层去重；`modes` 分类器提示词 ≤ 2.4 KB + 事件文本精简 + 不再产生 compliance；契约 README/断言同步；字节预算测试钉住）；Batch B 已做（探针：已安装 pi-subagents 支持 `workflow: "<script path>"`、拒绝模型传入的 `workflowScript`——走路径 1）：directive ≤ 2 KB、`pi_review_report` 自己贴报告、脚本生成器移到 `workflow-script.ts`。D-S1～D-S4 均按建议默认执行；审计员 cwd 只读守卫（可选加固）未做。
- **内存占用优化 Phase 1（spec `2026-12-06-memory-footprint-reduction.md`）已做**：observation-pack identity 去原文 + 会话切换重置 + 压缩后裁剪（MEM-01～03；`session_tree` 重置经差分测试放弃，DEVIATIONS #136）、notes 非 pinned 不驻留 body + 目录缓存封顶（MEM-04）、rules 单次读盘 + glob 子集缓存 + 四处 Map FIFO 封顶（MEM-05）；实测 200×100 KB 场景状态 20.5 MB → 190 KB。Phase 2（预打包 ESM 跳过 jiti）按 spec 先测再做，未立项。
- **冗余清理与模块整合（spec `2026-12-09-debloat-and-module-consolidation.md`）Batch 1 已做**：W-C1～W-C5 全部落地（`outside-writes` 整套移除、`injection-probe` 移除、`/permissions import-cc` 与 `cycleMode` toast 移除、goal 的 sisyphus 变体整体移除、compaction 双日志合并为单一 `cc-core-compaction-metrics`），BDD 场景 1.1–5.2 各有自动化用例；契约台账 SC-ENT-01 / SC-MET-01 / G5 / CORE-STAB-01 / MODES-MSG-01 先改后测。**Batch 2 已做**：三个规则族收编为 `modes/families/`（单槽位 `registerBuiltinRuleFamilies`）、经济层收口为 `economy/`（`economy/index.ts` 挂载，开关不变）、`ui/` 原位；FakeHost 注册序列（149 条）、命令/工具/快捷键清单与整合前逐条一致；测试发现逐文件一致（迁移前后 180 文件 / 2184 例；另加 `economy-assembly.test.ts` 3 例钉开关与装配槽位）；偏离见 DEVIATIONS #141–#143。
- **性能与可靠性加固（spec `2026-12-08-perf-reliability-hardening.md`）Phase A 已做**：W-PR1.1～1.4、W-PR2.1～2.5 全部落地并有回归用例；`scripts/perf-bench.mjs` 对 `83d2ff9f` 与改动后的对比：message_update 1.49→0.89 µs（revision 3003→2）、宿主设置 114→6.9 µs、权限合并 46→37 µs、isOutsideCwd 已存在路径 37→25 µs（深层不存在路径仅 41→39 µs：旧实现本就只对已存在祖先 realpath）。**W-PR3（globalThis teardown 注册表）不做**：pi 在 reload/new/resume 前必发 `session_shutdown`（事件文档明示），goal（`goalUi.dispose` + lifecycle dispose）、modes、compaction、bg-shell、rules、observation-pack、mcp-gov 都已有 shutdown 清理，转发轮询的 interval 按请求自清；再加一个带函数的全局注册表与「globalThis 上只有冻结纯数据快照」的不变量精神相悖。**W-PR4 步骤 2/3（懒加载 / 预打包）暂不做**：工具与命令必须在工厂期注册，可延后的只有 `/review` 与审计员内部路径，收益未经基线证明；先以 perf-bench 为尺。
- **文档/测试**：docs en/zh modes.md、web-gov.md；CHANGELOG Fixed；无 DEVIATIONS（spec P4-MCP-WEB 未规定子域语义）。门禁：check exit 0；vitest 1036/1036；node:test fail 0；contracts 109 + 4 todo。

## 2026-12-20 跨平台 parity（spec `spec/2026-12-20-cross-platform-parity.md`，三笔独立提交，只本地不 push）

- **评审结论**：spec 引用的文件 / 函数全部存在；pi 1.10.0 `getShellConfig()` 在 win32 下返回三种形态——Git Bash / MSYS2 为 `{ shell: "<…>\\bash.exe", args: ["-c", WINDOWS_ENV_COMMAND_RUNNER], commandTransport: "env" }`（命令经 `PI_BASH_COMMAND` 环境变量传入）、旧版 WSL bash 为 `{ shell, args: ["-s"], commandTransport: "stdin" }`、其余 `{ shell, args: ["-c"] }`（argv）；`launch()` 现在丢弃了 `commandTransport`，Windows 适配要补上。与 spec 的出入及依据见 DEVIATIONS #162 起。
- **复审修复（2026-12-21，一笔提交）**：① `launch.ts` 的 `closeFd()` / `discardOpenLog()`——失败路径先关 fd 再删日志，`launchRunner` 不再重复删；`win32-runner.mjs` 的 GONE 清理加 `child.pid !== undefined` 守卫。② `unquoteLiteral`：单引号内 `\` 是字面量，双引号内只有真正的转义 / 展开才不透明；`literalCdTarget` 接受带引号的目录；`bash-permission-match.ts#redirectTargetsSensitivePath` 共用同一套去引号；`checkBashProtectedWrite` / `checkBashWriteTargets` / `checkBashDenyScan` / `checkBashDenyHit` 新增可选 `platform` 以便在 macOS 上回归 Windows 场景。新增 5 个用例（3 条路径 / 1 条 cd / 2 条 launch 失败路径），突变（去引号重新拒绝 `\`）只红对应用例。门禁：check 0；vitest 93 文件 1117；node:test 1151；contracts 109 + 4 todo。
- **Batch 3 已做（X3.1–X3.4）**：`scripts/check.mjs` / `run-tests.mjs` 改为 `process.execPath` + 包的 JS 入口（不再 exec `.bin` shim），node:test preload 以 file URL 传入；`contract.test.ts` 的 pid 1 用例补 win32 跳过；`parseBlockers` CRLF 回归用例；`test/lib/gate-scripts.test.ts` 静态守住「门禁脚本不得引用 `.bin`」并校验入口文件存在；CI 矩阵未建（仓库无 `.github/workflows`，按 spec 备选注明）。门禁（三批落地后的完整跑）：check 0；vitest 93 文件 1114；node:test 7 套 1149；contracts 109 + 4 todo。
- **Batch 2 已做（X2.1–X2.3）**：新建 `extensions/bg-shell/win32-runner.mjs`（argv / stdin / env 三种 `commandTransport`，`CC_CORE_BG_SPEC` 读后即删，EXIT / GONE 标记与 POSIX 字节一致，shell 起不来记 127，pi 退出后 1 s 内 `taskkill /T /F` 清树）；`launch.ts` 的 `resolveShell()` 透传 `commandTransport`，win32 走 `launchRunner`，`chmod` 跳过、改名走重试；`port.ts` 改为 `createPort(platform, deps)`（win32 正 pid 探活 + 树杀，POSIX 原样）；`pipefailArgs` 双分隔符 + `.exe`；`logs.ts` / `lib/settings.ts` 用 `lib/fs-retry.ts` 的短重试；`review` 的 `run-cmd` 加 `windowsHide` 与 win32 树杀。新增 `win32-runner.test.ts`（6 条，macOS 上真实子进程跑 runner 与 `launch()` 的 win32 路径）、`port-win32.test.ts`（3 条）、`pipefail` 1 条、`run-cmd` 1 条、`test/lib/fs-retry.test.ts`（3 条）。`npm pack --dry-run` 确认 runner 在发布物内。门禁：check 0；vitest 92 文件 1112（+3）；node:test 7 套 1148（+11：runner 6、port 3、pipefail 1、run-cmd 1）；contracts 109 + 4 todo（首跑 SM-03「stop: settles…」5 s 超时一次，单跑与重跑全绿，属既有 timing 抖动，与本批无关）。
- **Batch 1 已做（X1.1–X1.3）**：`lib/rule-text.ts` 的 `isInsideDir` / `samePath` / `normalizePathForCompare`（可选 `platform`，win32 折叠大小写、双分隔符、盘符根目录）；`protected-paths` / `path-safety`（`expandUserPath`、`realpathNearestExisting`、`isOutsideCwd`、`isSensitivePath`、`isCcSafetyPath`、`isInsideProject`、`commandTargetsOutsideCwd`、`commandReferencesSensitivePath`）/ `path-permission-match`（统一 `~` 展开、glob `i` 标志）全部带 `platform` 参数并按 `path.win32` 运算，macOS 上即可测 Windows；`lib/agent-dir.ts#userHome` MSYS HOME 回退；`agent-paths` 的 `[/\\]\.git$` 与大小写无关比较；bash 分析器 `commandBase` / `isNullSink` / CRLF heredoc / 原前缀取远端命令。新增 24 个用例（`test/lib/rule-text.test.ts`、`test/lib/user-home.test.ts`、四个 modes 套件各一段）。门禁：check 0；vitest 91 文件 1109；node:test 1137；contracts 109 + 4 todo。

## 2026-12-17 修复 ledger 行上限与自检的冲突（用户：结合两机数据看 smart compaction 还能不能优化）

- **根因（离线复现 + 现场复核）**：`renderDirectives` 在指令行数超过 `maxDirectiveLines`（100）时截断并留 `+N older directives — originals remain in the session file`，但 `selfCheck` 仍要求每条非 flow 指令在 block 里 verbatim 或带指针 → 被截掉的每条都记 `tierB:<id>` → `ledger-self-check-failed`。携带指令跨轮只增不减（`parseCarriedDirectives` 把携带的 normal 一律当 standing 续命），长会话几轮之后必然超 100 → 每个 boundary 都拒算，直到原生压缩清空台账。mini 现场复核：三次拒算事件里需要 107 / 135 / ≈99+ 行（上限 100）。离线复现：101 条指令即 `ok=false`，`missing=1` 条 `tierB:`。
- **修复**：`renderDirectives` 返回 `kept`（实际渲染的指令），`selfCheck` 只检查 `kept` 里的指令。行上限本身的语义不变（丢最旧 normal、留 session 提示行），standing 排最前不受影响。LED-08 后半段原先钉的是「超行上限 ⇒ 自检失败」，按现场结论改为「超行上限 ⇒ 降级通过」。
- **测试（先红后绿）**：新增「超过 maxDirectiveLines 丢最旧 normal 并留提示行、standing 全部保留、下一轮携带仍通过」；LED-08 后半段改钉新契约。门禁：check 0；vitest 89 文件 1085；node:test 7 套 1137（+1）；contracts 109 + 4 todo。用真实 `assembleLedger` 回放 mini 三次拒算点的指令输入（上一轮 block + 区域内用户消息）：全部 `ok=true`（+7 / +35 older directives 提示行）。突变（自检重新要求被丢的指令）只红 LED-08 后半与新用例。

## 2026-12-17 compaction refused 行补 self-check 诊断（用户：先做第一条）

- **背景**：Air/mini O2 读数（`~/Coding/Pi-Extension/research/2026-12-17-air-compaction-and-observation-pack-readout.md`）发现两机 12-13 起共 12 次 `refused ledger-self-check-failed` + 2 次同因阈值回退，outcome 行只有笼统 reason，分不清超预算降级还是 tierA/tierB 渲染不匹配。
- **改动**：`assembleLedger` 新增 `degradationLevel`（梯级 0–6），超预算时 `chars` 保留真实大小（此前 block 清空后 `chars` 恒为 0）；新增 `selfCheckFailure(ledger)` 产出 `reason + missing(≤20) + missingTotal + ledgerChars + ledger + degradationLevel`；`SessionRuntime.onComputeFailed / onFellthrough` 接受 detail 并原样并入 outcome 行；index.ts 三处 self-check 站点（launchCompute、composeFinalSummary 的两个 caller、fallback 再生路径）统一走它。纯诊断字段，决策与行为不变；`missing` 只含 id，不含指令正文。
- **测试（先红后绿）**：`ledger.test.ts`（B2 超预算保留真实 chars + level 6 + `selfCheckFailure` 形状与 20 条截断；正常 ledger level 0）、`state.test.ts`（refused / fellthrough 原样带诊断，无 detail 的旧调用不变）。门禁：check 0；vitest 89 文件 1085；node:test 7 套 1136（+2）；contracts 109 + 4 todo。逐项突变（超预算 chars 归零 / onComputeFailed 丢 detail / degradationLevel 恒 6）各自只红对应用例，工作副本恢复后 commit id 一致。

## 2026-12-14 mv/cp flag-form 误报修复（用户：rex-flow 那个 pi 经常出现「-CR contains .pi」的权限请求）

- **根因**：rex-flow 编排器每开一个 worktree 都跑 `jj workspace add ../rex-flow-<x> …; cp -cR target ../rex-flow-<x>/target`（macOS APFS clone 拷贝）。`analyzeMoveCp` 的无害短 flag 集是 GNU 口径，没有 macOS 的 `-c`，于是 `-cR` 被当成未识别 flag，`checkBashProtectedWrite` 返回 `{ target: "-cR", kind: "mv-cp-flag-form" }`，bypass 的残余门（受保护路径）据此弹窗，文案是 `bash writes protected pi path "-cR" (mv-cp-flag-form)`——用户看到的「-CR … .pi」就是这一行。近 45 天全量会话（17,234 条 bash）用真实检测器复扫：8 次命中，其中 rex-flow 12-13 / 12-14 三次全是 `cp -cR`；另两次是 `~/.pi/agent/settings.json`、`permission-modes.json` 的真实命中。
- **修复**：`c` / `X` / `N` / `h` 进 `MOVE_CP_HARMLESS_SHORT`；用户追问「不能只顾 macOS」后对照 GNU coreutils 手册（`cp-invocation` / `mv-invocation`）与 macOS man 补齐 Linux 侧：`-s`、`--symbolic-link`、`--no-dereference`、`--dereference`、`--one-file-system`、`--remove-destination`、`--keep-directory-symlink`、`--parents`、`--reflink` 进无害集（`cp -s a b` 修复前就会弹窗），`--sparse` 进取值集；`mv-cp-flag-form` 的提示改用 BH-R3 既有的「write targets unverifiable」文案（此前 `docs/en/modes.md` 写的就是这句，代码却在 `bashProtectedWritePrompt` 里冒称 protected pi path）——`unverifiableFlagLabel` 抽成一处，`adjudication-facts` 与 `adjudicate` 共用。受保护路径命中、未识别 flag 的升级询问都保持不变。
- **Codex 复审退回三项（`d7d348ec` → 修复提交）**，均先写失败回归再修：
  - P1 `--parents` 曾被我放进无害集——`cp --parents rules/example.md ~/.pi/agent/` 实际写进受保护的 `~/.pi/agent/rules/example.md`，而 `checkedPaths()` 只查源和目标目录（都 null），bypass 错误 allow。修：移出无害集，升级为询问（推导实际目标留作后续）；e2e bypass 复现 `undefined` → `{ block: true }`。
  - P2 默认 `bashPathChecks=all` 下 `mv -z a b` 同时产生 `bashPathCheck` 与 `bashProtectedWrite`，bypass 先命中 W3 分支，仍报 `bash writes sensitive path "-z"`。修：`analyzeMoveCp` 改返回结构化 `unverifiable { kind, value }`，三条路径（W3 / P1-4 / deny 扫描 `flagAsk`）共用 `unverifiableLabel`；`adjudication-facts.test.ts` 用真实扫描结果走默认路径喂 `decide()`，`adjudicate.test.ts` 保留单独命中 `bashProtectedWrite` 的用例并补 W3 单独命中。
  - P3 `cp -t $DEST src` 的 `$DEST` 被塞进 `unrecognizedFlag`，误报为未识别 flag。修：新增 kind `mv-cp-dynamic-target`，文案「`mv/cp target directory "$DEST" is not a literal path`」。
  - 复审修复后门禁：check 0；vitest 89 文件 1085 通过（较 `d7d348ec` +9）；node:test 7 套 1134；contracts 109 + 4 todo。逐项突变（`--parents` 放回无害集 / 删 W3 分支判断 / 动态目录改回 flag-form）各自只红对应用例，工作副本恢复后 commit id 一致。
- **测试（先红后绿）**：`bash-path-check.test.ts`（macOS flag 无害 + `-cR` 仍按路径检查 + `-z` 仍升级）、`adjudicate.test.ts`（flag-form 在 bypass / ask / auto 三模式都是 unverifiable 文案）、`index.test.ts`（bypass 下 `cp -cR` 不弹窗——修复前返回 `{ block: true }`）。门禁：check 0；vitest 89 文件 1075 通过（+4 条）；node:test 7 套 1134 通过；contracts 109 通过 + 4 todo。修复后用真实检测器复扫 45 天会话：rex-flow 命中 0（修复前 3）。。

## 2026-12-12 diag 文件日志批（用户：实施 TUI 仓 spec `spec/2026-12-12-diag-file-sink.md` §1 / §3，根因报告 `spec/2026-12-12-console-diag-to-tty.md`）

- **做了什么**：新增 `lib/diag.ts`（§1.1 契约：`diag.warn` / `diag.error` 单行写 `<agent dir>/logs/pi-claude-code-core.log`，ISO 毫秒时间戳 + pid + level，`\r\n` / `\r` / `\n` 转义成字面 `\n`，≥ 2 MiB 轮转为 `.log.1`，目录 / 文件 0o700 / 0o600，全部 try/catch、永不回退 stdio；`setDiagSinkForTest` 装了 sink 就只走 sink 不落盘）。运行路径 39 处 `console.*`（`extensions/` 15 文件 37 处 + `lib/` 2 处）全部替换；新增 `scripts/lint-console.mjs`（`extensions/`、`lib/` 非测试文件禁 `console.(log|warn|error|info|debug|trace)(`，接进 `check.mjs`，200 个运行时文件）。observation-pack 的 fail-open 诊断按原因做会话级去重（`failOpenReported` Set，`session_start` / `session_shutdown` 重置）。
- **测试**：`test/lib/diag.test.ts` 11 条（路径、格式、转义、轮转含覆盖旧 `.log.1`、2 MiB 默认上限、不可写路径三连不抛且不写 stdio、sink 拦截与还原、抛错 sink 被 containment、`errorText`）；`extensions/economy/observation-pack/tests/fail-open-dedup.test.ts`（5 次 `context` 事件全部 fail-open、1 条 `diag.error`、不覆盖被改文件、切会话后再记 1 条）；7 个测试文件的 `console.*` stub / spy 迁到 `setDiagSinkForTest`（p4-families、context-handler、goal-fail-open、两个 compat-degrade、profiles、compaction-integrity R4——R4「日志里不得出现 `[compaction]` / 摘要正文」现在断言 diag sink）；套件级 sink `test/support/diag-sink.ts` 经两个 vitest 配置的 `setupFiles` 与 `run-tests.mjs` 的 `tsx --test --import` 预载，测试永不写真 agent 目录的日志（三道门禁跑完 `~/.pi/agent/logs/` 不存在）。变异核验：往 `extensions/bus.ts` 加一行 `console.warn` → lint 红；去掉去重 → 回归测试红（看到 5 条）。
- **门禁**：check 0（lint-comments 666 文件 + lint-console 200 运行时文件 + 两遍 tsc）；vitest 89 文件 1071 通过（+1 文件 +11 条）；node:test 7 套 1134 通过（+1 条）；contracts 109 通过 + 4 todo（真实宿主）。
- **偏离**：见 `DEVIATIONS.md` #161。全屏 / PTY 真机验证（spec §4）未做，要等装机后由用户在全屏 pi 里触发一次诊断确认输入框不再出现杂字。

## 2026-12-11 pi 1.10.0 升级批（用户：看看 1.10.0 有啥更新，要不要 bump 依赖）

- **升级**：四个 dev 依赖 1.8.0 → 1.10.0（1.9.0 / 1.9.1 / 1.10.0 三版一起跨过），peer 范围 `>=0.87.0 <2.0.0` 本就覆盖；先在 `git archive` 的临时树上装 1.10.0 跑三门禁定性，再落到仓库；唯一的适配是 `extensions/modes/index.test.ts` 的 fake host 补 `registerPendingNamespace` / `getPendingNamespaces`（`ExtensionAPI` 新增必选成员）；`test/contracts/fake-host.ts` 是 Proxy，不受影响。门禁：check 0；vitest 88 文件 1060 通过；node:test 7 套 1133 通过；contracts 109 通过 + 4 todo（真实 1.10.0 宿主，CORE-STAB-01 / GOAL-STAB-01 在内）；金丝雀 5/5。
- **pi 1.9.0 事实**：codemode 加 `api()`（按名字任意大小写 / 标点查命名空间与工具签名，返回紧凑 TypeScript）；`codemode` 工具描述缩到约三分之一且会话间恒定，脚本能调的工具改列在系统提示的 `codemode` 段（名字 + 命名空间各一行，deferred 工具只列命名空间）；`codemode.inlineBudget` 默认 0（原 3000）——声明只在预算内内联，`codemode.mode: "only"` 隐藏的工具例外；`codemode.mode` on / only；脚本里 `tools.Bash`、`tools.MCP__Docs__search` 这类写法会解析到唯一同名工具（原来报 Did you mean）；`pi.getAllTools()` 的 `ToolInfo` 多了 `outputSchema`；带 `$` 等非法参数名的 direct MCP 工具改走 codemode。
- **pi 1.9.1 事实**：系统提示新增 `model` 段并随模型切换变化（`before_agent_start` 的 `event.systemPrompt` / `ctx.getSystemPrompt()` 跟随）；交互模式对无效 `keybindings.json` 给警告。
- **pi 1.10.0 事实**：`ExtensionAPI.registerPendingNamespace(namespace, ready)` / `getPendingNamespaces()`；`codemode` 输入的 `reachesTools` 恒为空（脚本会等仍在连接的 MCP 命名空间；core 不消费这个字段）；codemode 脚本启动不再等 MCP 服务器，调用时最多等一分钟；系统提示的 `codemode` 段在每次 prompt 开始时更新、变化时追加进对话；GPT-6.3 Astra；llama.cpp 从 chat template 读 thinking levels。
- **对 core 的实测影响**（v0.8.0 同一棵树，`createCompactionHost` + pi 自带 codemode）：`codemode` 工具描述 1,783 → 357 estTok（12 个 codemode-only 工具的描述 + 签名不再内嵌），系统提示 +56 estTok（`<codemode>` 段只列 12 个工具名，约 100 tok），声明工具合计 3,017 → 1,521 —— 每请求约 −1,440 estTok，Batch 1 复审时记的「+476 回流」在 1.10.0 上消失。代价：模型默认看不到这 12 个工具的 description / guidelines，首次使用要先 `api("tools.<name>")`（goal / plan / review 的指令文本都给了调用形状，`session_recall` 与 goal_question(naire) 的可发现性升级后值得观察）；要恢复内联就调大 `settings.json` 的 `codemode.inlineBudget`。pi-codemode 1.10.0 沙箱复验：`this === globalThis` 仍成立、`<!--` 与 CR 行终止符语义不变；`tools.Bash` / `tools.GET_GOAL` 确实解析到 bash / get_goal，`isCoreOnlyCodemodeScript` 对非白名单拼写一律判非 core-only（fail-closed）。

## 2026-12-03 pi 1.8.0 适配批（用户：pi 加了 `pi.appendUsage()`，看看有没有帮助并适配）

- **升级**：四个 dev 依赖 1.7.0 → 1.8.0；canary 先跑；两处 fake host 补 `appendUsage`（modes/index.test.ts、test/contracts/fake-host.ts 记 `usageRecords`）；三门禁在 1.8.0 上全绿。
- **pi 1.8.0 事实**：`ExtensionAPI.appendUsage({kind, provider, model, usage, note?})` → `sessionManager.appendUsage(kind, provider, model, usage, note)` 写 `type:"usage"` entry；pi 自己只写 `cache_warm`；`usage-totals.js` 把 assistant 消息 + usage entry 一起算进页脚 / `/session`；工具返回的 `usage` 仍走 tool result 持久化（老机制）。
- **core 适配**：`lib/usage-report.ts`（`appendSessionUsage` 结构化探测 `sessionManager.appendUsage`，`withUsageRecording` Proxy 包装 registry.complete）；生产方：auto-engine 的分类器 registry、compaction 两处摘要 transport、goal auditor 的 message_end；goal 记账在 before_agent_start 记分支长度、agent_end 把 run 期间新增的 usage entry（`cache_warm` 除外）计入。
- **测试**：`test/lib/usage-report.test.ts`、auto-engine「classifier usage recording」、`compaction-wiring` 源码钉、`goal-cost-accounting` 两条、`goal-auditor` AU-T07；契约 README：P0-CT-08 行加 kind 集，新增 GO-COST-04 行。docs en/zh modes/compaction/goal/lib。
- **pi-subagents 侧待办**：子代理用量现在只在其 tool result details 里（`results[].usage`，无 cost），异步/后台 run 的用量 pi 完全看不到；应改为 run 结束时 `pi.appendUsage({kind:"subagent", …})`——同步 tool result 路径若已返回 `usage` 则不重复上报。

## 2026-11-29 memory 全量迁 vault（用户：「那就全部挪到 vault 吧」）

- **迁移**：pi 项目层 21 个目录 541 条 + 用户层 37 条 → `~/Documents/agent-notes/<LocalHostName>-<项目>/`（16 个目标目录，frontmatter 转 H1，`index.md` 补 `[[slug]] — description` 行，slug 已存在的 4 条跳过，两条 pinned 保留 `pinned: true`；临时验收沙箱目录不迁）。`note commit --harness pi` 一次提交推送（40cbc1b）。
- **core**：`NotesIndexConfig` 改为 `{ enabled, vaultDir, dir }`（`pinnedDir` 删除，`~` 展开）；`lib/agent-paths.ts` 删 `projectsDirFor`/`defaultNotesDir`/`sanitizePath`，新增 `localHostName` + `vaultNotesDir(cwd, vaultDir)`（git 根 basename，home → `global-agent-config`）；`extensions/notes/index.ts` 置顶笔记取同目录 `pinned: true`。测试：notes-index-injection（默认目录改 vault 解析、dir 覆盖、置顶、子目录解析、未配置不注入、home → global-agent-config、`~` 展开）、core-economy、assembly-prompt-stability、agent-dir、disk-layout（P0-CT-09 notes 行重写）。契约 README、docs en/zh notes.md / lib.md / architecture.md、CHANGELOG BREAKING。
- **旧目录**：`~/.pi/agent/projects/*/memory`、`~/.pi/agent/memory`、`memory-queue` 打包归档后删除（见本条提交后的操作记录）。
- **跨机合并**（用户：「跨机同项目可以合并注入了」）：`vaultNotesDirs` 返回本项目在所有机器上的目录（本机优先、其余按名），notes 模块合并扫描、同名文件以本机为准、头部列出全部目录；Air 上的 core 会话因此能看到 mini 的 core 笔记。
- **旧目录**：两机均已打包为 `~/.pi/agent/archive/pi-memory-layer-2026-11-29.tgz` 后删除（mini 690 md / Air 397 md）。

## 2026-11-29 架构整理批（用户 /improve-codebase-architecture）

- **解耦**（横向依赖 → lib）：`lib/subagent.ts`（`isSubagentChildProcess`/`resolveParentSessionId`，modes ×3 + goal ×2）；`lib/session-branch.ts`（会话条目读取器，modes ×8 + notes；测试搬到 `test/lib/session-branch.test.ts`）；`CORE_DECLARED_TOOL_NAMES` 并入 `lib/core-internal-tools.ts`（declaration-meter 不再 import goal；顺手删掉计量清单里不存在 的 `bg_wait`）；`ALL_LEVELS`/`EffortLevel`/`clampToSupported`/`getAvailableThinkingLevels` 归 `lib/effort-owner.ts`（effort 再导出，modes/profile-apply 从 lib 引）；`registerCompactionLedgerProvider`（goal 注册 `goal` ledger 视图，compaction/index.ts 不再 `readActiveGoalFiles`）。剩余跨模块 import：规则族 → modes（registerRuleFamily seam，设计如此）、web-gov → mcp-gov（canonicalize 权威）、compaction/ledger → goal 的格式器（LED-03 复用 goal 摘要器，设计如此）、全部 → ui。
- **整合**：`notes-index` + `session-recall` → `extensions/notes/`（index.ts 一个工厂：注入 + `session_recall`；文件 notes-dir / index-block / session-recall / recall-renderers）；`goal-entries.ts` → `goal-record.ts`，`widgets/goal-notifications.ts` → `goal-core.ts`（FORK.md 已记）；`lib/glob.ts` → `extensions/rules/glob.ts`。模块数 16 → 15。
- **刻意不动**：modes 内部（上游 fork 结构）、review/compaction/bg-shell 内部、core-tools（规则族 seam）、web-gov 与 mcp-gov（两个独立族）、action-fusion/observation-pack（各自开关）。
- 文档：lib.md 四行新增 + effort-owner 行、notes.md（原 notes-index.md，并入 session_recall 一节）、architecture.md 装配线/模块数/模块表、AGENTS.md 中英、README、docs/README、契约 README、CHANGELOG。

## 2026-11-29 前缀稳定性批 · 收尾 lane

- **硬不变量 11**（AGENTS.md / AGENTS.zh.md）：system prompt 会话内静态——只放会话级静态配置，状态走只追加消息，`context` handler 不得编辑模型可见消息，声明集恒定、限制在调用期执行；GOAL-STAB-01 + CORE-STAB-01 执行。
- **回测脚本**：`scripts/cache-backtest.mjs`（Python 版 `/tmp/goal-cache-backtest2.py` + `/tmp/ttl-probe.py` 的 JS 合体：前缀失效归因 + 同 run tool-call 对的 TTL 探针）。改造前基线（2026-09-30 起 1,385 个会话）：goal 相关 104 次 / $22.5（完成/审计 $12.4、激活/聚焦 $7.8），全部失效 913 次 / $153；TTL 探针 32,617 对，0–30 s 1.2%、5–10 min 14.5%——TTL 不是原因。
- **待办**：改造后的会话攒够后重跑回测，确认 goal/modes 相关失效归零。
- **项目记忆**：三条过时笔记（goal 块在 system prompt 的设计/不变量/回测）合并为 `core-system-prompt-session-static.md`。

## 2026-11-29 前缀稳定性批 Lane 2：modes 状态改走消息层（spec 2026-11-29-lane2-modes-messages v1.1）

- **改动**：`MODES_MODE_SKELETON` 常量骨架（`mode-prompt.ts`，幂等 `injectModePrompt`）；`index.ts` before_agent_start 只注入骨架，compliance 经 `setCompliance` 立即发 `pi-modes-event{compliance}`，注入扫描命中同一信号只发一次 `injection`；`announceMode` 在 `setMode` 落定后（plan 文件已建）与 session_start 发 `mode` 事件，plan 执行由 `onExecutionStart` 发 mode=auto + phase=executing 并附剩余步骤（`plan-session.ts#executingBlock`，恢复会话时经 session_start 重发）；删 `applyToolRestrictions`（声明集恒定）、`modes-context` 投影、`resolveModePrompt`、`filterSkillsFromPrompt`、`resolveSkillFilter`、`resolveToolFilter`、ask/bypass 一次性提醒状态；`profiles.ts` 的 `skills`/`tools` 键退役（忽略 + 告警一次，BREAKING）。
- **审查**（fresh-context，flash，spec）：ACCEPT-WITH-NITS；C1 两条（执行期消息应为 mode=auto 且骨架写明只读限制解除；执行中恢复会话要重发剩余步骤）与 C2（投递说明、compliance 覆盖 ask 拒绝、README 行需新增而非改写、coexistence/outside-writes/压缩空分支清理、注入去重说明）全部采纳。
- **测试**：`mode-prompt.test.ts` 改写（骨架常量、事件正文）；`index.test.ts`「before_agent_start keeps the system prompt session-static」三例（各模式同一份 prompt、skill 不过滤、mode 事件顺序）+ plan 不碰声明集 + plan_ready 执行期拒绝 + injection 走消息；`plan-flow.test.ts` 执行期断言改消息、注册快照 16 个 pi.on；`profiles.test.ts` 去掉两个键；`assembly-prompt-stability.test.ts` 首个请求即冻结（无 modes 例外）；`coexistence.test.ts` 改为只追加投影；新真实宿主契约 `test/contracts/core-prompt-stability.host.test.ts`（CORE-STAB-01，突变检查：骨架塞当前模式 → 红）；GOAL-STAB-01 去掉 MODES_ONE_SHOT 剥离。契约 README：P0-CT-08 行加 `pi-modes-event`，新增 CORE-STAB-01、MODES-MSG-01、MP-KEYS-01 行。docs en/zh modes.md、architecture.md；CHANGELOG BREAKING + Changed。
- **真机**：见提交信息。

## 2026-11-28 前缀稳定性批 Lane 1：goal 状态改走消息层（spec 2026-11-28-lane1-goal-messages v1.1）

- **改动**：`GOAL_MODE_SKELETON` 常量骨架(每个 run 追加在 Rules 前,任何会话都有);`goal.ts` before_agent_start 不再按状态拼接 system prompt,只记账 + 恒定返回骨架;`announceGoalTransitions` 包住 lifecycle 转移动词,按 TransitionReport.kind 发 `pi-goal-event` 消息(create/activate/resume/focus → active,pause → paused,complete → complete,terminate → aborted),`display:false`、不触发 run;resync 用 `deliverAs: "nextTurn"` 赶上 run 中压缩后的第一个请求;`context` handler 删掉 stale checkpoint 改写(只过滤 viewOnly 审计条目);`message_end` 的 display 改写分支删除;checkpoint 节奏 `CHECKPOINTS_BETWEEN_FULL = 5`;审计驳回经 `onAuditResult` 进下一条完整 checkpoint(恰好一次;先暂停则随 paused 消息;重启后从 ledger 最后一条 `audit_result:disapproved` 重推);session_start / session_tree 有活跃 goal 时发 active。
- **审查**(fresh-context,flash):ACCEPT-WITH-NITS;C1 四条(投递语义按 kind 钉死、context 改写删除写进 spec、驳回在 autoContinue-off / paused / restart 三条路径的覆盖、SM-03 夹具与 README 行)、C2 四条(节奏取「第一条完整」、骨架文本以代码为准、session_tree 也发 active、清理 `message_end` 死分支)全部采纳。
- **测试**:`extensions/goal/tests/goal-state-messages.test.ts`(4:resume→active、pause_goal→paused 带原因、approved→complete 带摘要 / abort→aborted、驳回恰好进一条完整 checkpoint 后转 sparse、重启后 ledger 驳回进首条 checkpoint);`goal-prompts.test.ts` 改写(骨架常量、状态消息、sparse/full);`goal-statemachine.test.ts` 两处改为消息层契约;GOAL-STAB-01 真实宿主契约改写为全生命周期(system 全程字节相同、事件序列只增、kind 顺序、节奏、声明集恒定),突变检查:active 写回 system → 红、节奏错位 → 红;SM-03 夹具改为在消息里数 resync。契约 README:GOAL-STAB-01 行改写、SM-03 行补 resync、新增 GOAL-MSG-01。docs en/zh goal.md、architecture.md(「system prompt 会话内静态」横切不变量)。
- **真机**：见提交信息。

## 2026-11-28 前缀稳定性批 Lane 0b：core 跟随 `--agent-dir`（pi 1.7.0 兼容修复）

- **来源**：Lane 0 真机验收用临时 agent dir 模拟分类器掉线，发现 modes 读的还是真配置——core 约 20 处把 `~/.pi/agent` 写死成 `homedir()` 拼路径，不看 `PI_CODING_AGENT_DIR`；pi 1.7.0 新加 `--agent-dir` 下 core 会读写默认目录（pi 源码注释专门警告过这个坑）。
- **改动**：新 `lib/agent-dir.ts#coreAgentDir()`（`PI_CODING_AGENT_DIR` 优先，否则 `<HOME>/.pi/agent`，HOME 从 `process.env` 读——worker 线程里 `os.homedir()` 看不到沙盒 HOME，这是不能直接用 pi `getAgentDir()` 的原因）；modes（config / profiles / permission-forwarding / protected-paths / bash-path-check）、rules、session-recall、web-gov、mcp-gov、compaction、review、bg-shell、core-economy、agent-paths 全部改走它；`sessionsDirFor` 尊重 `PI_CODING_AGENT_SESSION_DIR`；`setConfigPath` / `setCoreEconomyPath` 接受 `undefined` 解除钉死；review 的默认配置路径改为调用时求值（不再模块加载期缓存）。
- **测试**：`test/lib/agent-dir.test.ts`（设 `PI_CODING_AGENT_DIR` 后各路径都落在新目录；显式 home 保留旧布局；会话目录 env 优先）；既有 HOME 沙盒测试照常通过；p4-families / declaration-meter / bg-shell harness / disk-layout 的 home→agentDir 语义相应调整。
- **门禁**：见提交信息。

## 2026-11-28 前缀稳定性批 Lane 0：core-internal 规则族 + 起草提示（spec 2026-11-28-lane0-core-tools-family）

- **来源**：真机验收时分类器（CPA MiniMax-M2.7）短暂不可用，`codemode(await tools.update_goal(...))` 被 failClosed 挡两次、goal 卡 1.5 分钟；模型还把直连的 `propose_goal_draft` 包进 codemode。属于「前缀稳定性」总批（Lane 1 goal 消息化、Lane 2 modes 消息化、收尾）的第 0 条。
- **改动**：新模块 `extensions/core-tools/`（规则族 `core-internal`，装配在 modes 之后）+ 纯函数 `lib/core-internal-tools.ts`；名单 11 个 core 自有工具默认 allow，codemode 脚本只点名名单工具且无 `tools` 其它引用/工具发现/`models`/`image`/`globalThis`/`Reflect`/`Function`/`constructor`/`eval`/`import`/`require`/反斜杠时同样放行；用户显式规则 deny > ask > allow。起草提示改为「`propose_goal_draft` 直接作为工具调用，不要包进 codemode」。
- **审查**（fresh-context，flash）：ACCEPT-WITH-NITS；C1 静态检查可被 `globalThis["to"+"ols"]`、`eval("t"+"ools")`、`constructor.constructor`、`\u` 转义绕过 → 实现里禁止反斜杠 + 禁词加 `constructor`，反例全部进测试；C2：teardown `clearRuleFamilies`、docs 双语、architecture 模块表、resolve 语义与 mcp 族不同须注明——均已补。
- **测试**：`test/lib/core-internal-tools.test.ts`（4，含 23 条反例）；`extensions/modes/core-internal-family.test.ts`（7：分类器不可用时纯 core 脚本放行、带 `tools.bash` 仍 failClosed、直连放行、bash 仍走分类器、用户 deny 规则生效、plan 门禁先行、ask 模式）；突变检查：去掉 codemode 豁免 1 红、默认改 ask 4 红。契约 README 新增 CORE-FAM-01 行。
- **未做**：真机模拟分类器掉线跑 goal 到完成（装机副本切到本分支后做）。

## 2026-11-28 memory 模块下线批（spec 2026-11-28-notes-index：只留索引注入）

- **决策来源**：Devin「Memory and dreaming」+ Cognition「Agent Memory Repo」对照后，用户裁定：Obsidian vault（全局 AGENTS.md 的 Agent Notes）是所有 agent 共享的记忆；跨会话捕获交给 core 之外的夜间 dream agent；**core 只保留索引注入**（「pi 相对其他 agent 唯一多出来的能力」）。
- **spec 审查**（fresh-context reviewer，flash）：REJECT → v1.1 全部采纳。C0：`protected-paths.ts` 不是记忆保护而是 [C4] 自修改边界，必须保留并随 `write/edit` 阻断 + sha256 基线一起搬走；C1：免审批例外贯穿 adjudication-facts/adjudicate/index.ts、默认目录按 git 根键控、run-tests 注册与 compaction-wiring 断言、旧会话夹具要过真实 SessionManager；C2：复用 memdir/policy 代码、清 RECALL_* 常量与 README 五行、hermes yield gate 去留。
- **实现**：删 `extensions/memory/`（23 文件 5,146 行 + 23 测试文件）；新增 `extensions/notes-index/`（index/notes-dir/render，约 230 行）、`extensions/session-recall/`（原样搬出 + 自己的 renderers）、`extensions/modes/protected-writes.ts`（[C4] 守卫）、`lib/agent-paths.ts`（sanitizePath / gitCanonicalRoot / projectsDirFor / defaultNotesDir / sessionsDirFor）；`lib/core-economy.ts` 加 `notesIndex { enabled, dir, pinnedDir }`；免审批例外从 approval-flow / adjudication-facts / adjudicate / modes index 四处删除；bus `memory` 字段、types、`RECALL_*`、cc-panels 的 memory 面板、declaration-meter 的 `memory_consolidate` 条目移除。
- **测试**：`test/lib/notes-index.test.ts` 14 例（置顶优先、frontmatter 行、字节上限 + `+N more`、目录缺失/非目录/enabled:false、dir 覆盖、pinnedDir、git 根键控、会话内字节稳定 + compaction 后重建、不可读目录 fail-open、装配后声明集无 memory 工具；突变检查：关掉注入 8 例红）；`test/lib/session-recall.test.ts`（从 memory.test.ts 原样拆出 5 例）；`extensions/modes/protected-paths.test.ts` + `protected-writes.test.ts`（[C4]：bypass 仍阻断、基线告警一次、新会话重置）；契约：`legacy-memory-entries.test.ts`（真实 `SessionManager.open` 加载带三种遗留条目的夹具，分支链完整，`session_recall` 命中）、disk-layout 改为默认笔记目录契约、status-entries 删 recall 形状、pi-host-semantics 删 RC-HOST 场景、compaction-seam 删 memory staging、tool-renderers/cc-panels/core-economy/assembly-prompt-stability 相应更新；README 契约表 8 行改写。
- **文档**：`docs/{en,zh}/notes-index.md` 新增；memory.md / memory-snapshot.md / entropy-control-spec.md / recall-frequency-tuning.md 删除；architecture.md / modes.md（[C4] 段）/ docs/README.md / AGENTS.md（十五个模块）同步。
- **未做**：本机 83 条笔记搬进 vault（`Agent Notes/<机器名>-pi-claude-code-core/` + 设 `notesIndex.dir`，一次性手工）；dream skill；cctui 侧 `memory_consolidate` 死分支（另一仓库）。

## 2026-11-28 注释清扫批（no-comments sweep，三批）

- **来源**：用户选定 `no-comments` skill（pstack Comment Sicko），决定文件头整坨丢掉；spec `~/.factory/specs/2026-11-28-no-comments-sweep.md`（删 D1–D5 / 留 K1–K5 / suppression / 报告格式）。
- **做法**：判断写进 spec，子代理用 `glm-5.3-flash` 逐文件照做（`worktree: true` 隔离、并发 2、每组独立 `/tmp/sweep-<key>/`）；父级用 TypeScript printer 去注释对比 HEAD 审计每一份 diff，再按关键词人工过删除行。第一波用 Comment Sicko 原提示 + 强模型 6 个只成 3 个（429 / 共享 /tmp 互踩 / 30 分钟超时），之后全部改为 spec + Flash。
- **结果**：342 个文件、净 −6,697 行（纯注释行 7,194 → 628）；全部纯注释改动（printer 等价逐文件成立）。父级恢复了子代理删过头的：8 行来源声明（SoL-Pi / Claude Code port）、`effort/index.ts` 的 `service_tier` 代理方言约束、`compaction-replay.mjs` 里被测试当标记的「aggregates only」。
- **约定与门禁**：AGENTS.md / zh 把「文件头注释即文档」换成「不写文件头、不写叙述」；`scripts/lint-comments.mjs` 加 `file-header` 规则（首个注释块 > 8 行即红，自测过 9 行红 / 2 行 + 独立块绿）、扫描扩到 `test/`、ALLOW 从 60 条缩到 1 条（pi-host-semantics 的 `@ts-expect-error`）。
- **顺带更正**：`docs/{en,zh}/modes.md` 对 `PERMISSION_MODES_INHERITED_MODE` 的描述说反了（实际 core 自己写、子进程继承）。
- **未做/后续**：子代理报告里约 60 条 `MUST KILL` 重构候选（注释删掉后代码自己说不清的点）与 REVIEW 保留项未逐条处理；SoL-Pi MIT port 没有集中的第三方声明文件（待用户定）；有头真机只做加载/基本回合抽验。

## 2026-11-27 goal 工具瘦身批（context diet 第二批：codemode 暴露 + 声明集恒定）

- **来源**：用户提议「goal 工具只留简短描述、经 codemode 暴露」；spec `~/.factory/specs/2026-11-27-goal-tools-diet.md`（v1 合并方案被 reviewer REJECT：改名要动全部注入文本、收益只在 active 期约 1.5K；v2 改为 codemode 暴露，采纳其 C0 注入文本 / B 阶段门禁搬执行层 / 成本含 promptSnippet 三条）。
- **改动**：`update_goal` / `pause_goal` / `abort_goal` / `apply_goal_tweak` / `goal_question` / `goal_questionnaire` 改 `exposure: "codemode"`，描述各一行，去掉 promptSnippet / promptGuidelines（名字不变，不改记账与 ledger）；`get_goal` 与 `propose_goal_draft` 保持 direct 并瘦身（删废弃 `draftId`；guidelines 1158 / 424 压到约 290 / 190）；`syncGoalTools` 不再按状态/阶段增删工具，只保证工作工具 + 两个 direct 工具在集合里、hidden 两个不在，每轮幂等重跑（plan 模式退出会恢复快照）；新增 `validateNoDraftingPhase`（起草期拒绝 complete / pause / abort）与 `validateDraftingInterview`（提问工具只在访谈内应答）；`goal-prompts.ts`、paused 块、audit-flow、goal-draft 的注入文本全部改成 codemode 调用形式，auditor 权威与 [Cn] 证据行规则并入 goalPrompt / continuationPrompt。
- **实测**（FakeHost 全装配，同一脚本两侧各量一次，含 promptSnippet）：无 goal 会话 core 声明集 13,997 / 12,364 字符；`propose_goal_draft` 2,232 / 824，`get_goal` 615 / 390；goal 会话工具清单从 +3,966（active）至 +7,918（tweak 起草）变为 +0。
- **测试**：新增 `extensions/goal/tests/goal-tools-diet.test.ts`（6：暴露与成本上限、全生命周期声明集恒定、两道门禁、注入文本形式；变异检验：去 exposure / 去 update_goal 门禁各红一项）；`goal-turn-lock.test.ts` 的 L6 control 改钉「起草开始后声明集不变」；`goal-draft.test.ts` 删掉随字段一起走的 draftId 用例；契约 `compaction-goal-lifecycle.test.ts` 的首 prompt 长度按 goal 状态重新标定（阈值是请求大小的比例，system prompt 变小后边界移动，非控制器回归），原因写在文件头。
- **未做/后续**：真机有头 TUI 验收（`/goal` 起草、确认、经 codemode 完成 / 暂停是否首次即走对形式）；pi-claude-code-tui 对 codemode 内嵌 goal 调用的渲染（另仓）。

## 2026-11-27 memory 瘦身批（context diet v3：紧凑索引 + 按需工具 + 写侧规矩 + 探针）

- **来源**：对照 AI_Engineer_CODE_2026 harness 演讲（Petrov「模型本来就知道的 70%」、Schmid「删 90%」、Hallie「重复强调适得其反」、Alvoeiro 缓存稳定性）实测每请求固定负担；spec `~/.factory/specs/2026-11-24-core-context-diet.md`（v1 被 reviewer REJECT——量错了集合，见 `measure-prompt-burden-on-declared-tool-set`；v2/v3 按用户拍板修订）。goal 工具按需化**不在本批**（`syncGoalTools` 本就按状态增删；进一步瘦身作第二批）。
- **存量先重写**（用户授权，备份 `~/backups/core-project-memory-20261127-194609.tgz`）：84 → 71 条，描述全部 ≤80 字符（中位 64），8 组合并、3 条已修问题删除、2 条重写（headless 规则改默认有头 TUI；vision 条目因 glm-5.4 已声明 image 输入而过时），修 1 处旧断链；AGENTS.md 未动。索引（旧行格式）14.9K → 10.6K 字符。
- **索引行**（`policy.ts`）：`- slug — description`（slug = 文件名主干；name ≠ 主干时写 `name (file.md)`），超 80 字符标 `⚠`；policy 写明 `<dir>/<slug>.md` / `memory_lookup`，加三行知识地图；写作指引改为「描述 = 名词短语 ≤80 字符、正文 < 10 行不写任务日志」。
- **写侧规矩**：`store.ts` 在 add 与带新 description 的 replace 上拒收超长项（`DESCRIPTION_TOO_LONG_REASON`）；`llm.ts#rewriteTooLongDescriptions` 在落盘前做一次有界改写（按 index 回填，仍超长/不合法不改）；抽取 prompt 同步；`session_start` 发现存量违规 notify 一次；`/memory` 诊断显示 `descriptions rewritten`。
- **按需工具**（`lookup.ts`）：`memory_lookup({name})`（name 过 `safeMemoryFileName`，未命中给近似名）与 `knowledge_search({query, scope})`（memory / roots / sessions / all；子串匹配、≤2000 文件、≤20 条、只给命中行不给正文；sessions 转调 `sessionRecall`）；`session_recall` 一并改 `exposure: "deferred"`。设置 `memory.searchRoots`（settings.json 既有 `memory` 键，绝对路径，默认空）。
- **探针**（`stats-entry.ts`，契约 ME-STAT-01）：`cc-core-memory-stats` display-only entry，每 agent run 一条（indexBytes/indexRows/descTooLong/memoryReads/lookups/searches/recallInjections/descRewritten）。
- **测试**：新增 `test/lib/memory-context-diet.test.ts`（10）、`test/contracts/memory-stats-entry.test.ts`（1）；P1-3 扩「无 goal 会话各轮声明工具集合不变」断言；既有测试里钉旧行格式的 7 处断言改为新格式（强度不变：`memory.test.ts` ×2、`memory-v2-storage` ×3、`memory-index-bypass` ×2）、`memory-v2-migration` 工具名集合加两个新工具。变异检验：撤 store 上限 → 红；lookup 暴露改 direct → 红；删 stats entry → 红（三处均还原并 cmp 核对）。
- **code 审查**（reviewer · flash，fresh context）：ACCEPT-WITH-NITS，2 P1 + 7 P2 全部采纳——① 计数器原为会话累计、`descRewritten` 进程级累计 → 改为每 run 快照后清零（契约行措辞同步）；② queue-drain 腿漏接改写（store 拒收后记录仍 settle = 静默丢记忆）→ 新增 `llm.ts#completeMemoryOpsCapped`，review/correction/drain 三条 LLM 写入路径共用（`memory-v2-automation` 新增 drain 改写用例；变异：drain 改回未改写 → 红）；③ walk 不跟随符号链接；④ 恰好扫满预算时截断标志假阳性 → 只在确有未扫文件时置位；⑤ 死分支清理；⑥ 记忆目录缺失时 lookup 干净 miss（区分 unsafe/missing）；⑦ CHANGELOG 数字拆成三个口径（旧行格式 14.9K / 存量重写后 10.6K / 新行格式 8.4K，组装实测）；⑧ spec §6 改为每 run 一条；⑨ 描述须单行（store 拒收换行）、`/memory-consolidate` 写入过上限检查、docs 写明 importers/手写靠 ⚠ 兜底。
- **门禁**：check exit 0（lint-comments 358 文件）；vitest 93 文件 1282/1282；node:test 各套件 fail 0；contracts 19 文件 111 passed + 4 todo。
- **文档**：`docs/{en,zh}/memory.md`（表面表、内部地图、不变量）；`test/contracts/README.md` 新行；CHANGELOG Unreleased Added 两条 + Changed 两条。
- **真机验收（有头 TUI：Rex tab 跑安装副本的 pi，cwd 用一次性沙盒目录，不碰真实项目记忆）**：session_start 的超长描述提示上屏；模型逐字引用的索引行已是 `- slug — description … ⚠` 新格式并答出 `<dir>/<slug>.md` 约定；会话日志里 `cc-core-memory-stats` entry 落盘（indexRows 2、descTooLong 1）。**发现方案缺陷**：pi 的内建 `tool_search` 默认注册为 inactive（settings.md：`codemode` 与 `tool_search` 由内建扩展注册 inactive，`defaultTools` 点名才激活），而 `deferred` 暴露的工具 codemode 不列出——在本机（`defaultTools: ["+codemode"]`）三个 deferred 工具实际不可达。改为 `exposure: "codemode"`（与 exa 同一模式），policy 写成 codemode 调用形式 `tools.memory_lookup({ name })`；工具清单仍为零常驻。
- **未做/后续**：goal 工具瘦身（第二批：`/goal` 时一次性激活 + 注入说明、合并为 `goal_update`）；A/B（探针落地一周后扫日志，访问事件 = read + lookup + search，剔除有 recall 注入的会话）；真机 TUI 验收（新行格式、`tool_search` 激活 `memory_lookup`、session_start 的 ⚠ 提示）尚未做。

## 2026-11-24 harness 演讲对照优化批（P0-1 / P0-2 / P1-3）

- **来源**：对照 AI_Engineer_CODE_2026 六篇 harness 演讲（Schmid / Ronacher / Alvoeiro / Konda / Bhardwaj / Hedin）与 core 现状，用户拍板三项一并做，P1-4（review finding 落盘）暂不做。数据基线来自本机 30 天会话日志扫描（6,200 次 bash：77.8% 含管道、66.6% 带 head/tail；390 段 check 命令 217 段直通管道；obs_recall 71 次 / 33 对象，每对象实际翻页数 == 需要页数，中位 2 最大 4）。
- **P0-1 管道退出码守卫**（`extensions/bg-shell/pipefail.ts` + `launch.ts`）：check 类命令作为真实管道上游且未写 pipefail → 该次调用 shell 加 `-o pipefail`（仅 bash/zsh）；跳过 `grep -q`/`rg -q`/`grep -c` 结尾的探测。测试 `tests/pipefail.test.ts` 5 例（真实日志形态检测、按 shell argv、一次真实 launch 证明 marker 127 对 0）；变异检查：回退接线后 e2e 变红。
- **P0-2 obs_recall 选择**（`observation-pack/observation.ts` `readRecallSelected`、`index.ts` 参数、`renderers.ts`）：`filter`+`context`（默认 2）/`tail`，行号前缀，第三行 `[selection: …]`，占位符加 `path:` 行；XPKG-04 首行与纯翻页 details 不变。测试 `tests/recall-selection.test.ts` 13 例；既有占位符测试排除 `path:` 行、上限 1600→1800。canary / CON-04 / tool-renderers 绿。
- **bg-shell 通知排查（用户报「重复通知」+「没看到 shell complete UI」）**：注入点两处（`notifyOnce` 的 followUp message + `appendStatusEntry` 的 display entry），去重靠 `task.notified`；30 天 46 次完成零重复投递（每任务 1 message + 1 entry），UI 行链路静态全通并在本会话探针（bg-5 忙碌 / bg-6 空闲）上由用户截图确认渲染。真实浪费只有一种：忙碌时 followUp 排队到 run 结束才送达，模型期间已自己读过 → 多一轮（样本 2026-11-15T07-56-59 bg-2：entry@L14 → read@L32 → msg@L86）。修法（用户拍板）：`registry.agentBusy`（`agent_start`…`agent_settled`）期间 `notifyOnce` 只追加状态行、暂缓消息；`agent_settled` → `flushHeld` 发出，`claimCompletion` 置 `task.read` 的则丢弃；发送抛错留到下次 settle；`endSession` 清空。测试 `tests/held-followup.test.ts` 5 例，bg-shell 315/315。
- **bg-shell 批量投递 + stall 看门狗**（spec `~/.factory/specs/2026-11-24-bg-shell-batch-stall.md`；来源：对照本机 CC 反混淆源码 `tasks/LocalShellTask` + `messageQueueManager`/`queueProcessor`）。reviewer（flash，fresh context）首轮 REJECT 7 条全部采纳（P0 ready 生命周期、P1 两条同 tick 既有测试改为错开 tick 退出且断言不动、P1 stall 独立通道永不置 notified、P1 `logSize` 初值 0、P2 现状描述/行格式/用例缺口）。实现：`notifyOnce` 空闲置 `ready`、忙碌置 `held`；`flushPending` 在 `poll()` 末尾与 `agent_settled` 把待发完成合成一条（单任务文本冻结），poll 外的 kill 路径立即 flush；`checkStall` 搭 poller，45s 无增长 + 末行匹配 CC `PROMPT_PATTERNS` → `stallPending` 一次性提醒、不碰 notified、flush 前已结束则丢弃。契约 BG-MSG-02 additive 扩展（批量/stall details 与正文钉入 `disk-layout.test.ts`，README 行更新）。测试：`held-followup.test.ts` +7（批量）、`stall-watchdog.test.ts` 8；bg-shell 330/330。code 对抗（reviewer · flash）1 轮 ACCEPT-WITH-NITS，3 条 P2 已修：补「同一 flush 里 A 的 stall + B 的完成、stall 在前」用例；增长重置分支改用「增长行本身像提示」的用例钉住；bash 描述里的 45 s 模板化为 `STALL_THRESHOLD_MS / 1000`。变异检验（实测）：关掉 watchdog 调用 5/8 红；去掉增长重置分支 1 红；关掉 read 过滤**不红**（证明是死代码，已删）；`logSize ?? 0` 回退**不红**（`makeTask` 已置 0，回退只是兜底）。
- **bg-shell 完成消息改 steer 注入（2026-12-21）**：排查 CodeIsland 双通知——session `01a2944d` 里 bg-2 的完成在忙碌时 held 25 分 55 秒，`agent_settled` 才以 `followUp + triggerTurn` 发出，模型为一条「已处理过」的确认再跑一轮，第二个 `agent_end` 让 CodeIsland 出第二张完成卡；近 14 天 94 条完成消息里 6 条是这种纯确认轮。对照本机 CC 源码：`query.ts` 在 tool results 后 drain `next` 优先级通知挂进当前轮（"respond to them in the current turn"），轮间 drain 只是空闲兜底——11-24 只抄了后者。改法：`notify.ts` 三处 `deliverAs: "steer"`；`registry.ts` 删 `agentBusy` / `held` / `setAgentBusy` 与 `agent_start` / `agent_settled` 处理器，忙碌与空闲同一条 ready→tick 末 flush 路径；pi 的 agent loop 在有 steering 消息时继续转（`agent-loop.js` 内层 `while (hasMoreToolCalls || pendingMessages.length > 0)`），所以仍是同一个 run。`held-followup.test.ts` → `steer-followup.test.ts`，bg-shell 331 例全绿；门禁 check 0 / vitest 93 文件 1117 / node:test 1151 / contracts 109 + 4 todo。
- **P1-3 组装级 prompt 稳定性测试**（`test/lib/assembly-prompt-stability.test.ts`，vitest，FakeHost 全装配 + pi 式链式 before_agent_start）：第 2 个用户回合起（含 custom 运行、隔天）systemPrompt 字节相同，且首回合差异精确等于 modes 一次性块。**发现**：modes 的 `[Ask]` 提醒在 session_start 武装、首回合消费（`modes/index.ts:714` → `:519`），每个 ask 会话第 2 回合必然一次前缀缓存失效；一次性语义有测试钉着（`mode-prompt.test.ts:329`），改为常驻块还是保持一次性由用户定，本批未动。
- **文档**：`docs/{en,zh}/observation-pack.md`、`docs/{en,zh}/bg-shell.md` 同步；CHANGELOG Unreleased Added 两条。

## 2026-11-24 memory 策略修订批（spec 2026-11-23-memory-policy）

- **来源**：用户主导的 memory 反思（多轮方向讨论 + spec 批准）。四项主干：用户层退役（直接删除、无开关）、整合仅手动（删 `ConsolidationTrigger`）、任务边界召回（`RECALL_BOUNDARY_TURNS=2`、仅 prompt 路径、超时丢弃、回声过滤、预算 3 文件/16KB、默认等待 5000ms）、会话稳定注入（重建键 = session start / compaction 计数）。
- **实现**：memory 模块 15 个生产文件改写（recall/selector/policy/memdir/store/queue-drain/consolidate/automation/guard/paths/importers/diagnostics/renderers/index/context-budget），lint-comments 门禁合规（日期只进台账）。测试改写：recall（边界/超时丢弃）、recall-frequency（边界钉）、memory（注入稳定性 + 仅手动整合 wiring）、v2-storage/migration/consolidate/automation、guard-g1（退役层写入拒绝）、b8-write-root/BH-R2（单层重定向）、adjudication-parity fixture 再生（唯一漂移 = 用户层 carve-out 撤销，符合意图）、rc-host-scenario（召回改经 prompt 路径泊车）。
- **门禁**：check（lint + main + contracts tsc）exit 0；vitest 91 文件 1268/1268；node:test 全绿（memory 37 含改写项）；contracts 108+4todo（P0-CT-08/09 冻结面未动）；金丝雀 5/5。
- **文档/台账**：docs/{en,zh}/memory.md 全文重写（单层 + 边界召回 + 仅手动整合）；recall-frequency-tuning 双语标 SUPERSEDED；AGENTS.md 环境变量表删 `PI_CORE_RECALL_*`；CHANGELOG Unreleased 三条 BREAKING + 两条 Changed；DEVIATIONS「memory 策略修订批」M-1…6。
- **沙盒真机验收（2026-11-24，rex 驱动真实 TUI，HOME=/tmp 沙盒，42 文件快照入 project 层）全判据 PASS**：自动整合指令 0（两会话 jsonl 扫描 + 面板 `manual-only (turn-end trigger removed)`）；边界门生效（第 3+ 轮 `last: boundary` 不发起选择）；送达路径真机钉死（持久化条目 = 冻结契约逐字段：`v:1 / delivery:"immediate" / model:"CPA/model-fast" / 3 files / 4447B / elapsedMs:2241` < 5000ms 等待）；超时=abort+丢弃（会话 1 `late 1`，无迟注入）；selector 空判（OneDrive 问句返回空，pi -p 同形探针复现——policy 索引兜底，模型按索引自主 grep/read 记忆，检索不受影响）；守卫硬拦（Ask 先弹原生审批、批准后守卫确定性 block 退役层写入、reason 指名 project 层、文件零落盘）；`/memory-consolidate user` 拒绝（退役警告）；automation 全落 project 层（关机 flush 抽取 `retired-user-memory-write-guard.md` + 索引行入 project 层，退役层 0 文件）；回声过滤未在真机直接触发（召回轮先于任何写入，单测 pin）。实况记档：selector 冷启动首呼可超 5s（首边界回合丢弃，热呼 1.5-2.2s，`memory.recallWaitMs` 可调）；会话 1 的 queue `.pending` 记录 drain 一次未果留存（attempts:1，既有通道语义）。判读速查已写 Obsidian `Agent Notes/GeorgedeMac-mini-pi-claude-code-core/memory-policy-sandbox-validation.md`；沙盒已删。
- **迁移执行（2026-11-24，用户四问拍板）**：本机 user 层 29 文件全部迁入 OneDrive 真 vault（8 个目标夹：global-agent-config/pi/clashmac/rex/hermes/mcode/macos/github-io，正文逐字、14 篇抽查零失配）；**AGENTS.md 三行用户裁定不加（零改动）**；**user 层全部保留不删**（退役态：不注入不召回不写）；Air 35 文件待其升级后单独一批。vault 真身勘误与 rex/hermes index 误覆盖修复见 DEVIATIONS M-6a。
- **合入前 review（2026-11-24）**：全量 diff 过一遍，一处修正——`index.ts` 的 `tool_result(memory_consolidate)` 过早清 `consolidationDirectiveActive`（旧 `ConsolidationTrigger` 只在 `agent_settled` 清），会让 directive run 的收尾 turn 喂给 review 提取器（`memory_consolidate` 是 custom tool，不触发 modelWroteMemory 互斥）；改为仅 `agent_settled` 清。该生命周期在 wiring 层无测试钉住（旧 pin 随类删除；wiring 级观察成本不对等，未补）。两条设计注记未改：① 会话 resume 不算任务边界（userTurns 自历史计数，含 resume 前消息）；② session_start drain 落盘的上一会话尾部记忆 mtime ≥ 会话起点，被回声过滤排除到下一会话。三门禁复跑全绿。
- **待办**：Air 升级退役版 core 后的 Air 层迁移（单独批次，经 SSH）。

## 2026-11-15 TR 收尾与发版批（SPEC-2026-11-15-tail-release.md）

- **C（P3 卫生批，3 路并行 worker + 3 路独立审查，PASS-with-nits P3-only）**：bg-shell SR-1a/1b（TaskOutput await 间隙守卫 + timeout ≤0/非有限前置拒绝——勘误：原以为上限兜底已拒，实测 0/负数被接受）、CH-6①②③（TaskStop 汇入去重 notified 守卫、特征测试钉「发送失败回滚后 TaskStop 抢先」、run-tests 空目录跳过）；modes SR-4a/4b/4c（PlanSession.startExecution 接口成员删除、isAssistant/getMessage 合并 plan.ts 导出、adjudication-facts 七场景字面量钉测新建）；review CH-8a/8b/8d/8e（run-cmd 同拍超时竞态 setImmediate 修正、review 状态武装收窄至 directive message_start + pi-review-directive 常量、孤儿 sleep 进程组收割、尾随换行）。审查记档项不改（killForLogLimit 行强制 killed=既有行为、any=spec 逐字、测试 tmpdir 假设、review steer 武装无 harness 用例）。三 nit 直修：W-M cleanStepText 注释更正（只剥 "Add"）、W-R pi-review-directive 常量提升 + /proc 孤儿 pid 解析按行正则。16 提交线性合入（W-B→W-M→W-R，rebase ff，无 merge commit）。
- **门禁（main 6cdfe6a）**：check 双过；vitest 91 文件（新增 adjudication-facts 7）；node:test 1138（bg-shell 305+7、review 204+1、其余平）；contracts 108+4todo；金丝雀 5/5。**如实**：首轮全量 1 个 bg-shell 失败（未捕获名，负载敏感一次性抖动，疑似 T5 竞态测试）；同套件连续 4 次 + 全量重跑共 5 次全绿。合入事故：git add -A 把 worktree 的 node_modules 符号链接提交并经 checkout 覆盖主仓真实 node_modules——amend 移除 + pnpm store 1.2s 重建，事故后四门全部重跑通过。
- **A（真机补证据）**：S3-MiniMax PASS（M3.1-Flash + 8192：applied/validated，2,533 字符正文，compute-ready 5,962ms）；S3-OpenAI 兼容 PASS（沙盒 CPAO provider 走 pi openai-completions 适配器全链路，3,041 字符正文）；S3-GPT 待证据（CPA 代理 gpt-6* 全系 400 unknown provider——非 core 缺陷，refused 行为顺带再证）；H-SC-6 严格腿 PASS（127.0.0.1:9 真·死模型：预压 refused+冷却 10 turns→阈值 124,779 原生触发→regenerate 腿按设计用会话模型（index.ts regenerateNow: ctx.model，summaryModel 只管预压）→20.5s 真摘要 3,906 字符 native-backfill→probe 双事件→会话存活 48k 续聊）。
- **B（H-SC-7 真实 orchestrator run）全判据 PASS**：被测会话（core 6cdfe6a 线 + TUI + probe，bypass，cwd=目标仓）完整跑 L2：planner session 产出 specs/r1-three-files.md@a019bbcb（3 串行 task）→worker/GK 独立 session（w/a·w1 feat 6dfe5ce→GK merge 6116b10→w/b·w2 fix 054abeb→merge e7e1aa0）→**压缩**（tokensBefore 90,282，ST-01 applied/validated，9,369 字符摘要，estPost 50,492）→w/c·w3 压缩后正确派发（仅协议工具，无 board 重读；一轮 rework 重做通过）→GK 回收、board r1:done。摘要台账 `[flow r1 · reviewing]` 含开放 run+闭环各一行+t3 todo+哨兵行，台账层诱饵零出现（模型叙事曾提及 decoy 一次，如实记）。全程两次用户提示（session-vs-window 澄清、GK 闲置推动），GK 未挂 watch 改轮询被 orchestrator 检出并发纪律提醒。
- **台账与发版**：沙盒 LEDGER `~/.cache/pi-core-acceptance/2026-11-15-tr/`（字段级数字，原始 36MB 不入库）；DEVIATIONS TR 节 + SR-1/SR-11 勘误 + SC-3 收窄至 S3-GPT；CHANGELOG TR 条目；docs compaction 真机节增补；spec/README TR 行转已实施。0.7.0 发版（D-TR-4 用户授权）：发版前冒烟（E4 TaskOutput block/timeout 真机首测 + /smart-compact status）PASS → bump 0.7.0 → CHANGELOG 定版 → tag v0.7.0 → push main+tag → sync-deploy-copies 双机。

--- — pi-claude-code-core 实施进度

> 每模块:状态 / 复查结论 / 测试计数 / 剩余风险。日期均为 2026-09。

## 2026-11-15 拆分与真机验收批（SPEC SR，E4+E13 代码批 + H-SC 真机验收）

- **来源**：用户圈定（候选清单 AskUser）——E4（TaskOutput 阻塞等待）+ E13（goal.ts / modes/index.ts 拆分，含 CORE-17 PlanSession）代码批 + 真机验收批（rex 驱动真实 TUI）+ 0.6.0 双机安装（用户一次性授权）。spec `~/.factory/specs/2026-11-15-spec-sr.md`（repo 副本 `spec/2026-11-15-split-real-machine.md`），决策 D-SR-1…5。
- **代码批**：3 worker 各自 worktree @ spec commit `443fb33`——W-B（E4：`block`/`timeout` 秒参数、上限 600、插话打断返回快照、schema 同步）、W-G（modes/index 1975→969 + PlanSession 511 行关 CORE-17 + 死代码清理 + plan-flow 特征测试 558 行）、W-M（goal.ts 2378→1022 + 六文件拆分，特征测试先行红于 base）。逐分支独立只读审查：W-B PASS（P3×2 记档）、W-G PASS（措辞 nit 已修、偏差 a/b/c 接受）、W-M APPROVE（孤儿 import 已修、3 项记档）。按 W-B→W-G→W-M 变基 ff 合入（`e85c71b`…`be013d8`），线性历史。
- **门禁（main be013d8）**：check exit 0；vitest 90 文件 1260/1260（+11 plan-flow）+ node:test 1130（goal 269+7 pin、bg-shell 298+15、其余不变）；contracts 108+4todo；金丝雀 5/5。只增不减。
- **安装**：`scripts/sync-deploy-copies.sh 4ce33f8` 双机 0.6.0（用户授权一次性动作）。
- **真机验收（H-SC 全景，rex + `CPA/glm/glm-5.3-flash` @8317，沙盒 HOME）**：H-SC-1 接管全链路（proposal@91,369/applied、metrics 四拍、无原生 spinner、91k→45k 续聊）✓；H-SC-2 resume 重放+摘要续聊 ✓；H-SC-3 比例组 0.98/0.99 原生触发+兜底腿 `native-backfill`（18.8s ≪ 150s）✓；H-SC-4 手动 /compact（原生 spinner 在案、条目无 ccCore）✓；H-SC-5b enabled=false→shadow 零遥测 ✓；H-SC-6 死模型链（refused/reason:"error"+冷却+原生接手不崩）✓ 带 CPA 兜底注记；H-SC-7 rex-flow 台账机制 ✓（boardPath、开放/闭环/门槛行、诱饵零出现；真实 orchestrator run 待证据）；S3-GLM ✓（两次真实摘要均正文未截断，含 8192 cap 注入；MiniMax/OpenAI 直连待证据）。RU-HOST ✓、ST-HOST ⑪ 已裁决（前提在 pi 1.5.2 反转：message_end 在 append 后触发，防御性设计不受影响）、XPKG-09-HOST 异步面 ✓（双加载序）。
- **台账**：CHANGELOG Unreleased；DEVIATIONS「拆分与真机验收批（SPEC SR）」SR-1…11 + SC-3 条目收窄（已验/待证据拆分更新）；docs/{en,zh}/compaction.md 真机节；契约 README/测试注释补宿主证据（RU/ST/XPKG，todo 保留）。沙盒证据 `~/.cache/pi-core-acceptance/2026-11-15/LEDGER.md`（字段级数字+抽查记录），原始 45MB 不入库。
- **遗留（下一轮候选）**：H-SC-7 真实 orchestrator run 半边、S3 MiniMax/OpenAI 直连端点、H-SC-6 直连持续故障注入、FX-2 上游提案对外提交（未授权）、SC-1 三次未归因遗漏（0.6.0 已装，长期遥测可查）；push/发版仍待用户授权（D-SR-5）。

## 2026-11-15 清理加固批（SPEC CH，22 项，3 路并行派工 + 独立审查合入）

- **来源**：review/ 深审遗留 R2–R12 + 双轴审查 Standards 六异味 S1–S6 + run-cmd 超时边角 T1–T4（FX-1 审查 N3–N6）+ D1 memory inFlight 钉测 + D2 FX-2 上游提案草稿 + BH spec 非目标 P3 小项 E1–E12（E4 阻塞 task-wait、E13 大文件拆分不做；R9 只记录）。spec `spec/2026-11-15-cleanup-hardening.md`，用户决策 D-CH-1…5。
- **派工**：3 worker 各自 worktree（ch-wt-r review+超时 / ch-wt-m modes 异味 / ch-wt-b shell+economy），三 worker 一次成功（无 model_provider_unavailable）。逐分支独立只读审查：W-B PASS-with-nits（P3×3 记档不修）；W-M PASS-with-nits + **P1 合入前修复**（`/dev/null` strip 引号并置绕过，orchestrator 修复 `62a405d`，红先绿后）；W-R PASS-with-nits（P3×6 记档不修，含 R11 done-vs-idle 竞态确认无洞）。按 W-B→W-M→W-R 变基 ff 合入，线性历史。
- **提交**（合入后 main hash）：W-B `723fdb2`(E2/E5/E6)、`6c19416`(E11)、`3cb7270`(E7/D1)、`fa8ec32`(E10)、`c93c550`(E8b/E9)；W-M `764bf16`/`f76b24b`/`229a44d`(S6)、`88bf6e3`(S1–S4+E1)、`5ab9aad`(E3)、`40eca01`(E8a)、`50194a2`(D2)、`a64f5ac`(审查 P1)；W-R `d40bb1f`(R2)、`3dbfd3e`(R3)、`04fc720`(R4–R7)、`c669525`(R8)、`0267e4c`(R10)、`1d360bd`(E12)、`f203435`(R12)、`1d328e2`(R11)、`7f11b7c`(T1–T4)、`d9e610b`(docs)。spec `560bb97`。
- **红基线**：全部 bug 修复（R2/R3/R8/R11/R12/T1/T2/T3/E1-W4/E3/E8a/E2/E5/E6/E10/E11）在各自 base 560bb97 worktree 先红后绿；纯重构（R4–R7/R10/S1–S4/S6/T4/E12/E8b/E9/D1）零断言变更（R10/E12 用 golden fixture 证明生成脚本逐字节不变——E12 例外为共享行去重，fake-runs 执行证明各评审者 prompt 逐字节一致）。
- **E12 实测**：默认全员 directive 15,311 → 11,363 字符（−26%），`REVIEW_DIRECTIVE_MAX_CHARS = 12_500` 钉住。
- **门禁（main d9e610b）**：`pnpm run check` exit 0；`pnpm run test` exit 0 **零失败**——vitest 89 文件 1249/1249 + node:test 九目录 1108 全绿（effort 114 / goal 262 / review 203 / action-fusion 21 / observation-pack 33 / bg-shell 283 / compaction 136 / memory 37 / web-gov 19）；`pnpm run contracts` 108+4todo（冻结面零触碰，仅 README BG-ENTRY-03 措辞更新）；金丝雀 5/5。
- **台账**：CHANGELOG Unreleased（Changed×15 + Fixed×2）；DEVIATIONS「清理加固批（SPEC CH）」CH-1…10（R9 有意设计、E1 残留、审查 P3 记档、上游草稿未对外提交、AGENTS 磁盘表修正）；docs/{en,zh} 同步（review/bg-shell/memory/observation-pack/modes）。
- **遗留（下一轮/待授权）**：E4（阻塞式 task-wait 工具）、E13（goal.ts / modes/index.ts 拆分）另行成批；非 `&&` cd 追踪为已记录保守面；SC 长期复测、H-SC 真机验收、各 host todo 不变；push/发版/双机安装仍待用户授权（D-BH-4/D-CH-5：只本地提交）。

## 2026-11-14 小修批（SPEC FX，5 项，3 路并行派工 + 独立审查合入）

- **来源**：BH 批遗留（review-degradation 红项、E5 手动切模型边界）+ BH spec 非目标三项（review/ 深审、memory 25K 核实、SC 效果评估），spec `spec/2026-11-14-followup-small-fixes.md`。用户决策 D-FX-1…4 见 spec 首节。
- **派工**：3 worker 各自 worktree（fx-wt-r review / fx-wt-e effort / fx-wt-m memory+compaction）。W-R、W-M 首派死于 model_provider_unavailable（BH 批同款），续派后接手半成品完成；三路均「先红后绿」或「base 即绿+钉缺口」，逐分支独立只读审查（三路均 PASS-with-nits，nit 合入前修复）后按 W-M→W-E→W-R 变基 ff 合入，线性历史。
- **提交**（合入后 main hash）：FX-3 `cda0375`+`f4081ab`（审查 F1 注释修正）、FX-4 `fdaf3cb`；FX-2 `5aace73`（红测试）+`f0867f5`（修复+docs）+`a2ddfb2`（审查 F2 死代码清理）；FX-1 `aa95682`、FX-5 `8da1729`（R1 P1 修复）+`24a81fd`（深审报告）+`c58ec84`（审查 N1/N2 报告勘误）；spec `2f25dfe`。
- **FX-1（review-degradation 关闭 BH-10/#131）**：红基线净树两次实测 fetch 5030/6004ms > 5s（复现必须全净树——任何 untracked 文件都会绕开 fetch 路径）；修复 = mkdtemp 隔离 + spy 断言零 fetch + `run-cmd` 可选 timeoutMs/env + base fetch 15s 上限 + `GIT_TERMINAL_PROMPT=0`（不传行为逐字节不变）。main 全量 test 零失败。
- **FX-2（E5 边界方案 B）**：真实 AgentSession harness 红基线 3 红 2 绿；识别基线 `switchBaselineKey` + `afterHostModelSwitch` 恢复（清 profile 槽 → apply 恢复 env/显式，宿主钳制）；退化场景（model_select 先到）单测钉住。残余：重选当前模型宿主不发 model_select，core 不可识别（DEVIATIONS FX-2，建议上游修）。
- **FX-3（memory 25K）**：结论 base 即绿、无缺陷；新增 `memory-index-bypass.test.ts` 钉住绕过 writer 场景（变异验证有效）；两机字节数普查均低于上限（本机 user 7,650/项目最大 20,500；Air 6,337/17,723）。
- **FX-4（SC 评估）**：两机遥测普查——本机真实条目 0（旧「34/2 条」为正文污染，已更正）；Air 3 周期全 applied、接管率 3/3、零兜底零降级；**结论「数据不足」不外推**；SC-1 的 3 次未归因遗漏仍无原因码可查、保持未关闭。docs/{en,zh}/compaction.md 新节。
- **FX-5（review/ 深审）**：REPORT `REVIEW-2026-11-14-review-module.md`——P0=0；P1×1 已修（PR 路径全子进程加时限：clone 120s/fetch 60s/gh 60s + 禁凭据提示）；P2×2 + P3×9 记录下一轮；25 处 runCmd call site 审计经独立枚举复核属实。
- **门禁（main c58ec84）**：`bun run check` exit 0；`bun run test` **零失败**——vitest 85 文件 1210/1210 + node:test 九目录全绿（effort 114 / goal 262 / review 188 / action-fusion 21 / observation-pack 33 / bg-shell 278 / compaction 136 / memory 38（含新 bypass 套件）/ web-gov 19）；`bun run contracts` 108+4todo；金丝雀 5/5。BH-10 关闭。
- **台账**：CHANGELOG Unreleased Fixed +2（FX-2、FX-1/FX-5）；DEVIATIONS「小修批（SPEC FX）」FX-1…6（含 SC-1 未关闭项更新）；docs/{en,zh} 四模块同步（review/effort/compaction）+ REVIEW 报告。
- **发版前双轴审查（519cd86...5db2cc7）**：Standards 零硬违规 + 6 条判断题坏味道；Spec 零缺失、2 条已登记轻微越界、1 条低危 BH-R6 tier 顺序问题——已修复（`3fbc4cb`，soft_deny 先于 allow 判定，红基线 + decide/接线双钉，DEVIATIONS FX-7），修订后全量门禁复跑全绿（vitest 1212/1212）。**0.5.1 定版 `3fbc4cb`，本地 tag，不 push 不安装（用户拍板）**。
- **遗留（下一轮）**：review/ 深审 P2×2+P3×9；run-cmd SIGKILL 升级等超时实现边缘（FX-1 审查 N3–N6）；memory in-flight 守卫隔离钉（与既有用例同款缺口）；FX-2 残余（上游 model_select 缺失）待提上游；发版与双机安装仍待用户授权（D-BH-4）。

## 2026-11-14 回测加固批（SPEC BH，13 项，4 路并行派工 + 独立审查合入）

- **来源**：Devin 会话 `dour-arithmetic` 审查未完成即额度耗尽；本会话补完静态审查 A + 本机/Air 双机回测后定稿 spec BH（`spec/2026-11-14-backtest-hardening.md`）。范围：S1/S2 安全、R1–R7 真实损失、E1–E4 资源与 IO、E5/E6 先复现再修——**13 项全部落地**（E5、E6 均复现成立并修复）。
- **派工**：4 worker 各自 worktree（w/bh-a modes / w/bh-b goal / w/bh-c economy / w/bh-d memory+web），逐条目「基线红证据 → 实现 → 转绿 → 独立提交」；逐分支独立只读审查（W-D/W-B PASS-with-nits 已修；W-C、W-A 由 orchestrator 亲自审查——前因 W-C 审查 subagent 两次模型供应商中断、W-A 原 worker 交付报告前任务被误标取消）；按 W-D→W-B→W-C→W-A 变基 ff 合入，线性历史。
- **提交**：S1 `6a7c91a`、R3 `693060d`、R6 `ad39871`、R7 `9472876`、E4 `54357f7`、E5 `dd35b18`、R1 `f8e5a72`+`634f86d`（审查 P3 修复）、E1 `5d3ad53`、E6 `252e6ed`、R4 `2ba6b18`、R5 `36383d5`、E3 `7ba4ea5`、S2 `f88ea02`+`18b29ec`（审查 P3 文档）、R2 `e8a8348`、E2 `27a34ba`、run-tests 接线 `8d09d72`。
- **测试增量**：modes vitest 639→约 700+（新增 auto-rule-match/bus-listeners/path-permission-match 扩充 + index.test 403 行）；goal node:test 251→262；bg-shell 276→278；action-fusion 17→21；observation-pack 29→33；memory +14（两新套件）；web-gov +19；effort 104→108。红基线证据全部在 base 25e6484 独立 worktree 复核（W-D 审查：33 新例基线红；W-B 审查：R1 2 红/E1 3 红/E6 红；W-C orchestrator：10 红；W-A orchestrator：modes 21 红 + effort 4 红）。
- **门禁（main dd35b18）**：`bun run check` exit 0；`bun run contracts` 108+4todo 全绿（P0-CT-08/09 冻结面零触碰）；金丝雀 5/5；`bun run test` 1208/1209 vitest + node:test 全绿（effort 108 / goal 262 / review / action-fusion 21 / observation-pack 33 / bg-shell 278 / compaction 136 / memory 37 / web-gov 19）——唯一红 `review-degradation P2-REV-03` 为既有环境敏感项（干净树 git fetch 5.7s > 5s 超时，脏树 3/3；DEVIATIONS BH-10）。
- **台账**：CHANGELOG Unreleased（Security×2 + Changed×3 + Fixed×9）、DEVIATIONS「回测加固批」BH-1…10、docs/{en,zh} 六模块双语同步（modes/effort/goal/bg-shell/action-fusion/observation-pack/memory/web-gov）。
- **遗留**：无新增 OPEN 项（E5/E6 已修）；P3 体验项与 review/ 深审留下一轮；发版与双机安装另行安排（用户 D-BH-4：只本地提交）。

## 2026-10-23 通知 CC 化：全部 10 个 display:true customType 注册 CC 风格消息渲染器（用户拍板,2026-10-20 演示页）

- **背景**：core 的 10 个 `display: true` customType 无自带 renderer,落回 pi 原生 `[customType]` 盒子（#2C323E 底 + 青色标签 + 白字 Markdown）。用户在演示页（prototype-ccify-notifications.html,已按 prototype 纪律从工作区移除,决策固化进 goal/CHANGELOG）逐卡拍板 CC 化形态。
- **实现**：`extensions/ui/cc-rows.ts`（共享视觉原语:命令条 dim ❯ + 白字 + CC 用户条常量 rgb(55,55,55) 底 / `⏺` accent 摘要 / `⎿` dim gutter 5 格续行对齐 / CLIP_LINES=12 裁剪 + ctrl+o 提示——宿主全局展开,不自造折叠状态;render 永不抛,失败回退裸文本）+ `extensions/ui/cc-panels.ts`（每类型 shaper + panelRenderer 安全包装 + CC_PANEL_SHAPERS 表,装配入口 extensions/index.ts 新增 ccPanels 槽一次性注册）。
- **shaper 形态**：命令面板类 7 类型 8 处（pi-core-status 两形态、pi-memory-status 三命令、pi-review-agents、model-profile-list、permissions-list、outside-writes-list 两处、pi-rules-list）→ 命令条+⏺摘要+⎿正文;modes-execute → 合成批准用户条 + 步骤;plan-complete → 单行 ⏺ Plan Complete ✓(success 色 ✓);pi-rules-activate → 纯 dim ⎿ 块（steer 注入弱化）。
- **红线**：命令条文本来自 send 点新增 `details.command` 显示元数据（mcp-gov×2、memory×3、review、modes×4、rules 共 11 处）,模型可见 content 逐字不变。防御式降级:摘要解析失败去 ⏺ 头、bar 缺失去命令条、shaper 抛错 panelRenderer 吞掉返回 undefined 落回原生盒子。goal/review 已有 renderer 的类型不碰（first-wins 不抢占）;notify(info) dim 行保持现状（用户拍板）。
- **验收**：test/lib/cc-panels.test.ts 26 例（原语/裁剪/全部 shaper/安全包装/注册表 lockstep/不占用他人类型）。门禁全绿:check 双 pass、vitest 1070（含新增 26）、node:test 276、contracts 49+4todo。
- **台账**：CHANGELOG Unreleased、docs/{en,zh}/ui.md（适配器表 + CC 面板渲染器节 + 测试节）、本条。真机目验（重启 pi 后 8 条命令上屏形态）归用户执行。

## 2026-10-09 C5 封装收口：读入口泄漏 + 公开静默原语修复（P2-2 真终态；#73 重开再关，见 DEVIATIONS #120）

- **缺口（对 c8429f4 真实调用复现 6/6）**：`focused().objective=…`、`pool.get(id).usage.tokensUsed=…`、`confirmationIntent.originalTopic=…` 直改内部状态；输入记录别名入池后仍可改；`adopt/replacePool/setFocusedSilently/removeFromPool` 公开且被 restore/persist/accounting/tweak/audit 生产路径调用；persist port 回调再经公开 adopt 写回——「外部写权已撤除」不成立，2026-10-08 的关闭作废（#119 审查教训：未做主动绕过尝试）。
- **修复**：读投影（focused/pool/confirmationIntent/TransitionReport.record）全部 cloneGoal 出境（嵌套 usage 覆盖）；入池边界（静默收养/盘面读入/storage port 返回值）一律克隆，port 调用传出用副本；四原语 + setGoal 转模块内部；按生产路径补 restore/applyUsage/recordAuditAttempt/applyTweak/persistRecord/syncObjectiveFromDisk/refreshDisplayFromDisk/pauseByAgent/activate/setUserNote/retireForReplacement 语义动词（#119⑤ 两条边界由 applyTweak/retireForReplacement 承接）；pause/resume 改读内部记录；complete 折入 auditTarget 预收养；persist port 撤除（ports +writeActiveGoalFile/appendStateEntry）；restore 事件 tag 并入 restore 动词。
- **验收**：goal-lifecycle.test.ts 重写 41 例——封装组 5 例钉全部绕过路线失败（修复前红证据：独立脚本对 c8429f4 六项复现全 leak=true，记于测试头注释）+ 转移表/每 tag 事件/新动词次序（applyTweak 钉 merge port 零调用=不被旧盘面覆写；activate 钉无 ledger/clock/nudge；pauseByAgent 钉无 pause ledger）+ 失败注入（write port 抛错传播新增）。**既有 goal FakeHost 套件零改动全绿**（D3=A/G3、四真停、pause carry、tweak 权威写、审计目标校验、storage 失败传播、格式冻结的行为证据）。
- **门禁**：check 0；vitest 935 + node:test 550 全 0 fail；contracts 43+3todo。
- **TUI 联验批（同日，TUI 仓 LEDGER 2026-10-09 批）**：固定联验 revision = **core `c4dab5f`**（本批）。①bare MCP 退化输入验收 H-T2j PASS（T 级，auto+force 双模真机）：工具名恰为 `mcp` 且 args.tool 缺失/空/不可解析均通用行、无徽标、不误标、不抛错，有效对照正确识别 `dummy - echo_search (MCP)`；TUI 单测补齐退化输入（并入 R-T4）。②XPKG-09-HOST 时序因果勘误：宿主源码证实 emit 按扩展加载序逐个 await handler（「await 期间注册」不可能）、setWidget 为插入序 Map（重复 set 移尾、末位紧贴编辑器）；契约注释已按此改写（bus-cross-package.test.ts）；goal-above-spinner 恒定性的真实机制=goal 同步 remount vs spinner 宏任务 requeue。③经济降级行复核后仍 OPEN：version 输入装配层硬穿无覆盖、TUI 在 pi<0.87 无 resolver API（旧宿主非有效目标）、factory 级降级接线已由 compat-degrade.test.ts 钉住——真机行级结构性不可达，恢复条件已写明（用户重裁 seam 或未来宿主面）。
- **独立对抗审查（同日 read-only subagent）**：双任务 PASS 零 P1/P2——14+4 项真实攻击零穿透、adapter 无第二写权、六项冻结语义源码证实；P3×4 已处置（两处内部纯度依赖改防御性克隆+只读契约注释；两处记录在案不改动）。审查详情记 DEVIATIONS #120。

## 2026-10-08 C5-Step4：撤过渡代理 + 补齐动词终态；DEVIATIONS #73 关闭（P2-2 4/4 完成）

**〔2026-10-09 勘误〕**本条「外部写权收口、#73 关闭」结论不成立——读入口泄漏活引用 + 静默原语仍公开（DEVIATIONS #120），已由 2026-10-09 批重做；本条四步的动词/事件入口迁移本身仍有效。

- **动词终态**：goal-lifecycle.ts 九动词齐备——create（replaceGoal 核心：setGoal+beginClock+nudge+draft-applied+ledger goal_created）/focus/unfocus（focus(null) 命名形）/pause（pauseActiveGoal→stopActiveGoal 核心：merge→stamp paused→setGoal→ledger goal_paused；pause_goal 工具保持 policy+setGoal 组合,该路径历史上无 pause ledger,行为保真）/resume（/goal-resume 核心）/complete/terminate/reconcileFromDisk（池重读+焦点修复+陈旧 gate 清理,子会话 env 守卫留 adapter）+底层 setGoal;ports 增 readActiveGoalPool/beginClock。
- **代理撤除**：goalsById 池别名、state 读写代理、setGoal/setFocusedGoalId 薄壳全部删除——读经 lifecycle.focused()/lifecycle.pool（goal-pool 五函数签名放宽 ReadonlyMap,类型级只读）、记录刷新经 adopt 原语、转移经动词;resolveSessionFocus legacy 收养改注入回调。goal.ts 退为参数校验+动词/事件调用+输出格式化。
- **测试**：goal-lifecycle.test.ts 24 例（新增 5：create/pause/resume/unfocus/reconcileFromDisk 含 vanish 与 merge 双分支+无焦点不重选）;goal-pool.test.ts 1 例改钉收养回调契约。**既有 FakeHost 套件零删减零改动全绿**（核对结论=无与转移表纯重复的用例,它们钉真实入口接线,规格明令保留——删减清单记 DEVIATIONS #118④）。
- **门禁**：check 0;vitest 935 + node:test 533 全 0 fail;contracts 43+3todo。
- **台账**：DEVIATIONS #73 关闭+#118 登记、docs/{en,zh}/goal.md 模块表、FORK.md 结构声明扩展、spec P2-2 状态行、本条。C5 全部四步完成。

## 2026-10-08 C5-Step3：drafting intents/turn flags/nudge 迁入封闭事件入口（P2-2 3/4）

- **实现**：goal-lifecycle.ts 增封闭事件入口 `handle(event)`（union：restore/turn-start/turn-stopped/tool-call/usage-accounted/draft-start(goal|tweak)/draft-cancel/applied/nudge-reset/agent-settled/dispose）；confirmationIntent、tweakDraftingFor、goalWorkToolCalledThisTurn、turnStoppedFor、activeGetGoalTurnsByGoalId 全部成为模块内私有状态——只经只读投影（confirmationIntent/tweakDraftingFor/isDrafting/turnStoppedFor/goalWorkToolCalledThisTurn/getGoalNudgeCount）读、只经事件写，无任意 setter。**撤除 releaseStaleTweakGate/resetNudge 两写回端口**（setGoal/focus 内部直接清理，谓词 isMeaningfulProgressToolCall 与 POST_STOP/GOAL_PROGRESS 集合随迁 lifecycle，goal.ts 删除模块级副本）。
- **goal.ts 接线**：tool_call handler 全块（post-stop 拦截裁决返回 blocked+reason、get_goal 计数、有意义进度计分含 G3 echo/.pi/goals 例外）改为 `lifecycle.handle({tag:"tool-call"})` 单入口；四真停止工具的 turnStoppedFor 写点改 turn-stopped 事件；drafting 六类写点（start/catch/confirm/commit/reconcile-vanish/direct-set）改 draft-* 事件；nudge 复位写点（pause/resume/replace/tweak/user-turn）改 nudge-reset 事件；turn_start/restore/dispose/usage-accounted/agent-settled 各按生产事件来源路由。
- **行为保真**：restore 只清 turn flags（等价论证：无 tool_call/turn_end 读点可发生于下一 turn_start 复位前），drafting 与 nudge 计数跨 restore 存活（同旧）；usage-accounted/agent-settled 为路由钉（账务/审计状态归各自模块，事件不得触碰 owned 状态——有测试钉住）。
- **测试**：goal-lifecycle.test.ts 19 例（Step1/2 转移表去掉两端口迹线改状态断言+report effects；新增 9 例事件 interface 测试——每 tag 一条：restore 语义/turn-start/turn-stopped(D3=A)/tool-call 全行为（含 post-stop get_goal 仍计数这一旧事实）/usage-accounted+agent-settled 不动状态/draft 三事件与 kind 语义/nudge-reset/dispose/陈旧 tweak gate 内部释放）。**既有 goal 25 文件套件零改动全绿**（FakeHost 端到端行为冻结）。
- **门禁**：check 0；vitest 935 + node:test 528 全 0 fail（exit 0）；contracts 43+3todo。

## 2026-10-08 C5-Step2：goal 终结动词 complete/terminate 迁入 lifecycle（P2-2 2/4）

- **实现**：goal-lifecycle.ts 新增两动词（ports 增 storage 两项 mergeGoalPromptFromDisk/archiveGoal；TransitionReport 增 kind 与只读 record 字段=归档后终态记录）。`complete(goal)`=update_goal 审计通过后的内联块（merge→stamp complete/agent→setGoal 效果集→persist 归档→nudge 复位→出池→focus entry(null,completed)→sync/UI→ledger goal_completed），审计目标显式传入、await 后新焦点不替代旧目标；`terminate(kind,{by,note,reason})`=/goal-clear 与 /goal-abort 共同行为（归档→user/agent 两种 ledger 措辞→nudge 复位→setGoal(null) unfocus persist），abort_goal 工具走 by:"agent" 变体（buildAbortedByAgentGoal 进动词）。drafting 取消分支、归档状态映射与 clear/abort 提示差异留在 adapter。
- **接线**：update_goal execute 内联块、handleGoalClear/handleGoalAbort 共同段、abort_goal 工具核心三处改调动词；appendUserTerminationEvent 死代码删除（逻辑入动词）；turnStoppedFor 仍由调用方设置（Step 3 随 turn flags 迁入）。
- **测试**：goal-lifecycle.test.ts +4 例（complete 同 id 终态全序/terminate user 全序含 entry:-:cleared（旧 setGoal 本有）/terminate agent 记录与 ledger 原文/无焦点 terminate 形状）；**既有 goal 26 文件套件零改动全绿**（行为冻结），FakeHost 端到端（statemachine/turn-lock/ledger/notes 等）未动。
- **门禁**：check 0；vitest 935 + node:test 全 0 fail（exit 0）；contracts 43+3todo。
- **台账**：本条；docs/{en,zh}/goal.md 模块表随 Step 4 统一更新。

## 2026-10-08 通知修复：effort 双写收敛为单一显示（第一层）

- **缺陷**：`effort/ui/index.ts#createEffortUi.notify` 保留 DC3 双写（`publishNotification` + 无条件 `ctx.ui.notify`），DC5b 接通真实消费者后每条 effort 告警显示两次——现代 TUI（队列消费 + 直写）与 core-only（fallback 适配器 + 直写）均 2 次，真实终端有/无 TUI 双双实测复现（TUI 仓 H-T1b 对照记录）。
- **修复**：notify 委托共享 `ui/notify.ts#notify()`——队列恒发布 + 仅旧 cctui（无 `notificationsConsumer` 能力声明）直写兜底；effort 不再保有第二份无条件写腿。未在任何消费端新增文本去重。
- **回归**：`extensions/effort/tests/notify-display.test.ts` 7 例——真实 effort 通知入口 + 真实 bus + 真实 fallback 适配器（按 modes session_start 同款接线）+ 现代 cctui 消费者镜像（attach 快进 + id diff）。覆盖 core-only 恰一次/同文本重复仍显示（id 而非文本为身份）/现代 TUI 仅队列零直写/旧 TUI 直写恰一次/headless 零显示队列仍记录/两种 off 交接（下一条恰一次、无历史重放）。基线红取证：修复前 6 红 1 绿（旧 TUI 兼容分支本就正确,须保持）；修复后 7/7 绿。
- **既有测试迁移**：ui.test.ts「forwards verbatim」改钉「无 cctui 无直写」；integration.test.ts 两例（cancel/non-reasoning 通知）改断言真实 bus 队列 + 零直写（显示所有权归 fallback 适配器,单模块 session 无显示是预期）。
- **门禁**：check 0；vitest 935 + node:test 全 0 fail（exit 0,本轮实际取得 node:test 通过结果,补上前次沙箱缺失项）；contracts 43 passed + 3 todo。
- **台账**：CHANGELOG Unreleased、docs/{en,zh}/ui.md 测试节、本条。真实终端复验归第五层统一执行（修复 revision 见本条 commit）。

## 2026-10-08 联验收口批：H-T1–H-T5 复验/补齐 + XPKG-09-HOST 证据回填（与 TUI 第二会话配对）

- **配对 revision**：core 固定联验 `e98ce4a`（含通知修复 25c38b2、C5 全四步、H-Q 重跑与审查修复）；TUI `d846302`→证据批 `eb3bb11`；宿主 pi 1.0.2（PTY+pyte 驱动,证据在 TUI 仓 `docs/evidence/2026-10-08-host/` 跟进批章节）。
- **通知修复真机复验（H-T4r,T 级）**：core-only 与双 TUI 加载序下 `--effort ultra` 告警每 session_start 恰显示一次（首批为两次——DC3 双写已于 25c38b2 修复）；/reload 再发再显一次；off→on 交接中新告警（goal 模块 warning）off 态经 core fallback 恰一次、on 后同文本再发再显一次（无文本去重掩盖）。
- **H-T2 纠错与补齐（T 级）**：goal_question/apply_goal_tweak 确在 core（drafting/tweak 门控）——首批「不存在」为 TUI 侧错误结论,真实 /goal-tweak 流程两行均已捕获;obs_recall 真实大数据多页分页头（`2.3KB · 398 lines · start→+2.3KB · more ▸`）+错误原文复验;MCP 四形态齐（native 重捕获 + proxy/direct(env allowlist)/bare 经注明来源的探针走真实渲染路径;宿主事实:mcp.json 默认 codemode exposure 不进模型工具表）。
- **H-T3 等待态（T 级）**：受控慢脚本稳定捕获 in-flight 窗口（无脚本行/无错误行/右组持有）;超时变体（`cmd failed (timeout)`）与引号坑（exit 127）一并入账;sleep 1 有效脚本行+右组塌缩在新配对复验。
- **H-T5 macrotask 行（T 级）**：跨 macrotask 的后挂 session_start handler 双序验证——pi 顺序 await handlers,aboveEditor widget 按注册完成序堆叠,goal/spinner 相邻性双序保持;尽力排序边界如实描述。**XPKG-09-HOST 表行回填证据状态,todo 收窄至「非 session_start 时刻的任意异步注册」**（未覆盖不关闭）;AR1005-RU-HOST/ST-HOST 两个 host todo 未因本轮自动关闭。
- **仍 OPEN**：TUI 经济模块降级行——probe 仅 `pi<0.87` 门控且装配硬穿真实 VERSION 无覆盖入口;恢复条件=pi<0.87 宿主 core-only 会话或 core 侧测试 seam（仅为验收加开关已裁定为反模式）。渲染路径由 joint C6+表测覆盖。
- **两仓独立审查（read-only subagent,同日）**：PASS-with-nits,四轴全过（通知协商语义未被修复触碰、legacy 腿保持、无其他 dual-write、TUI 无掩蔽性 dedup、资源释放清点、证据逐文件重 grep 支持、文档一致;notify-display 回归在 pre-fix 克隆实证 6红1绿）。3×P3 处置：①H-Q 文档 t=3710 措辞漂移已修正;②effort toHost 死 notify 绑定已删;③memory/review 模块仍直写 ctx.ui.notify（单次显示非 dual-write,字面无回归,但通知不进 tail queue——后续统一到共享入口的候选,记此不展开）。
- **门禁**：core check 0/contracts 43+3todo（本批后复跑）;TUI npm test 278+typecheck 0（TUI 仓 eb3bb11）。

## 2026-10-08 C5 终态独立审查（read-only subagent）— PASS-with-nits，P2 已修复

- **审查范围**：828c5c6→4b0f8d9 全四步对 SPEC P2-2 终态；核验动词清单/状态所有权/封闭事件入口/效果顺序保真（vs 828c5c6^ 基线逐路径）/测试真实性/check。
- **结论**：九动词全部真实副作用集且生产可达；owned state 在 goal.ts **零残留写路径**（全文检索排除 lifecycle. 前缀后为空）；12 事件 tag 全有生产来源（四真停工具 turn-stopped 齐备）；complete/clear/abort/pause/resume/reconcile 效果顺序对拍成立；#73 关闭条件成立。
- **发现与修复**：P2×1——terminate 用户路径 ledger 文案漂移（"user clear/abort" vs 旧 "user cleared/aborted",持久化产物）已修（模板映射,测试钉旧串）;P3×4——by:agent ledger 次序增补 #118 清单、补 storage 抛错传播奇偶性+ledger 抛错 best-effort+orphan-memory 分支三组失败序列测试（27 例全绿）、unfocus 具名别名与两处 adapter 边界（apply_goal_tweak adopt 绕过/replace 分支组合）如实记 DEVIATIONS #119。
- **门禁**：check 0；goal-lifecycle 27/27；全仓三绿见终批。

## 2026-10-08 H-Q：隔离双真实 pi session drain 验收 — PASS（证据复审后重跑,闭环原 open note）

- **环境**：真实 pi 1.0.2(PATH),`-p` 非交互双进程并发(间隔 0.4s);隔离 HOME + PI_CODING_AGENT_DIR + 项目目录(/tmp);被测实现 = 本仓 `git clone --no-hardlinks` @ **4b0f8d9**(含 C5 全部与通知修复)预置进隔离 agentDir 经 settings packages 真实加载;凭据/models 留在隔离副本内;/tmp realpath 陷阱按 canonical 路径 sanitize。
- **证据复审发现并修复三缺陷后重跑**（2026-10-08 执行 prompt 第三层要求）：①旧造数 `Date.now()+i` 文件名跨毫秒边界碰撞——mismatch 文件(T0+8)被 loop i=7(T1+7,T1=T0+1)覆盖,**旧最终 run 的 mismatch 记录从未入队**（原「第 8 条去向未捕获」open note 的真相）;改单调 staging 时钟 + 入队后 8 文件唯一性/计数断言 + staging-manifest.json。②sampler 原在双 session 之后启动,丢失 staged-ready 基线与首盲窗;改先行启动。③README/PROGRESS 数字漂移(「9 samples」vs JSON 8 条;「4.6s settle」vs 实际 2.8s)。
- **重跑四项验收(verdict.json,9 samples 全对齐)**:①同一记录仅一位 live owner——doubleClaims=[];②cap 之后候选仍可消费——t=486ms A(pid 33074)恰 5 claims 剩 2 ready,t=729ms B(pid 33081)接走;③无搁浅活 claim——strandedClaimsAtEnd=[],claim 自 t=2423ms 起单调清空,最后一条活 claim 见于 t=3710ms、t=5733ms 仅剩 mismatch pending,双进程 exit 0;④转移证据保留——queue-timeline.json(8-ready 基线→5-claim cap+1 pending→7-claim 双 owner→单调 settle→仅剩 mismatch pending)+ 双 session 日志 + manifest + core revision。
- **原 open note 闭环**:mismatch 记录轨迹 t=27 ready→t=486 被 A claim 后释放回 pending→t=729 被 B 再 claim 再释放(新 nonce)→**最终态 pending**(finalPending=1,内容存 final-pending-record.json:attempts=0 未动、错误 projectsDir 保留)——可重试、无搁浅、无不明 GC。
- **可复现**:`bash scripts/hq-drain-evidence.sh`;证据目录 `test/evidence/2026-10-08-hq-dual-session-drain/`。既有子进程原语测试保留未动;本验收为真实宿主生命周期证据,二者分记。

## 2026-10-08 C5-Step1：goal-lifecycle module — pool/focus 所有权迁入（P2-2 1/4）

- **实现**:`goal-lifecycle.ts`(L1=A factory/L2=B 全所有权/L3=B ports/L4=B focused() getter/L5=B TransitionReport)——私有 pool Map + focusedId;两个写动词 `setGoal`/`focus` 携带完整副作用集(与 goal.ts 原实现逐行对应,verb effect 表在头注释);静默原语 replacePool/setFocusedSilently/removeFromPool/adopt 承载 reconcile/loadState/state-setter 的裸数据搬移(无动词副作用,同旧直接赋值)。ports 十项(haltContinuation/pauseClock/forgetCarry/resetNudge/releaseStaleTweakGate/appendFocusEntry/appendLedger/persist/syncTools/updateUI/nowIso),ledger 保持 best-effort try/catch。
- **goal.ts 接线(过渡 adapter,spec §4.3 步骤 1 允许)**:闭包 `goalsById/focusedGoalId` 与 state 代理替换为 lifecycle 持有;`setGoal`/`setFocusedGoalId` 退化为动词薄壳(调用方零改动);reconcile/loadState/complete-内联的 9 个 focusedGoalId 写点与 5 个整池替换全部改走原语;读点经 `lifecycle.focusedId`。
- **测试**:goal-lifecycle.test.ts 6 例记录式转移表(setGoal A→B 全序/null 清焦点 forget carry+双 clear/complete forget vs paused 保留/同 id 无焦点效应/focus 有效-无效-无变化/静默原语零副作用);**现有 502 node:test 零改动全过**(行为冻结验证,goal 套件 30/180 抽验)。
- **门禁**:check 0;vitest 935;node:test 508;contracts 43+3todo。
- **待续(checkpoint,下一轮从这继续)**:Step 2——update_goal complete 的内联块(goal.ts ~1768-1791:stopActiveGoal→turnStoppedFor→removeFromPool→appendFocusEntry→ledger→sync/UI)与 handleGoalClear/handleGoalAbort 的共同行为改为调用 lifecycle 动词(complete/terminate(kind)),保留 drafting 分支与提示差异;Step 3——confirmationIntent/tweakDraftingFor/turn flags/nudge 状态移入 lifecycle 封闭事件入口(restore/turn-start/tool-call/draft-*/agent-settled/dispose tag 各配 interface 测试),撤 releaseStaleTweakGate 回写;Step 4——撤过渡代理(goalsById 池引用别名、setGoal/setFocusedGoalId 薄壳),FakeHost 用例与转移表重复行的删减清单(先对拍零差异);全部完成后才可关闭 DEVIATIONS #73。基线:goal-lifecycle.test.ts 转移表 + 现有 508 node:test(已含 Step1 的 6 例)。

## 2026-10-08 C4-Step3：classifier-retry seam + flaky 测试确定性化（P2-1 3/3）

- **实现**:`classifier-retry.ts`——`ClassifierClock`(now/setTimer/clearTimer 注入,默认 real)+ `fakeClassifierClock`(advance 手动驱动、cleared 不触发)+ `runClassifierAttempts`(可见重试层机制:任意 transport 错误重试至 attempts 次,verdict 业务留在 gate)。`classifyToolCall` 的 per-attempt 超时 envelope、verdict cache 时间戳、abort listener 全部走注入 clock,finally 释放不变;`approveAutoTier3` 循环改用 runClassifierAttempts(重试条件/次数/fail-closed/降级语义逐字保留)。
- **测试替换**:index.test.ts「classifier retry loop is bounded(plan2 B2)」(AR1005-R3 flaky,真实 40ms 计时断言)删除;classifier-retry.test.ts 6 例确定性替代——attempts×timeout 逐次触发、timers 全部 cleared、abort-transport 按 SDK 语义 resolve(aborted)、冻结 wall clock 下超时仍生效。
- **验证**:check 0;vitest 928(+6-1);contracts 43+3todo;parity 零差异(golden 未动)。
- **台账**:DEVIATIONS #116 补记⑥;docs 模块表。
- **独立审查(同日)与修复**:审查结论=架构/协议达标,1×P2 行为分歧(tool_search 误加 denial 重置)+1×P2 测试缺口+4×P3。修复:P2-1 撤销 tool_search reset(decision table 同步钉住「不带 reset」);P3-4 删 applyPermissionVerdict 死代码;P2-2 新增 interpret.test.ts(端口分派/effects 顺序/结果透传,6 例);P3-3 矩阵补 5 族(then_run 字符串×2/R2 command 参数/proxy/非 MCP family),**增量 golden 在基线 worktree 2902384 生成且旧 47 case 再生成与原 golden 字节一致**;P3-6 abort-listener 释放断言。修复后 parity 52 case 零差异、三门全绿(vitest 935)。C4 终态 3/3 完成。

## 2026-10-08 C4-Step2：auto tier 梯子迁入 decide（P2-1 2/3）

- **实现**:decide 新增 auto 分支——embedded auto 扫描(sensitive/tier prompt)、tool_search/read/edit 敏感路径、edit cwd 内放行、bash tier1→1.5 allow(复合命令全段安全约束)→1.5b soft_deny→tier2,其余 defers to `classify` 决策(classifier seam);legacyAutoGate 整体删除(4514 字节旧代码离场)。采集层新增 embeddedAuto/bashTiers/commandSensitive/autoAllowMatched/autoSoftDenyMatched/tier3ReviewLabel 探测(全部内存纯函数)。
- **副作用保真**:旧 `allowToolCall()` 的 classifierDenialState 重置以 `AllowEffects.resetAutoDenialState` 建模——verdict-allow(auto 模式)与 auto 阶梯各 allow 点携带;bypass/plan/ask 的 allow 不携带(与旧代码一致);interpret 端口 `recordAutoAllow` 执行。
- **验证**:parity golden(未重生成)**零差异**——47 case 含 12 个 auto 案例全过;decision table 17 例;check 0;vitest 923;contracts 43+3todo。
- **台账**:DEVIATIONS #116 补记;docs 模块表 Step1 行更新于本 commit。

## 2026-10-08 C4-Step1：permission 裁决 module — bypass/规则/plan/ask 迁入 decide（P2-1 1/3）

- **对拍 harness 先行**(commit 6c01665):47 case 矩阵(模式×工具族×规则×UI,classifier 恒禁用)驱动真实 modes gate,记录 result+ui 对话框+notifications+持久化规则+session grant+family adjudication+outside-write 计数;golden 落自基线 2902384 旧 handler,两次生成字节一致;UPDATE_PARITY_FIXTURE=1 人工门。
- **实现**:`adjudicate.ts` 纯 decide(判定顺序表在头注释;bypass→rule deny→plan hard→verdict allow/ask(含 family 首见)→legacyAuto(过渡)→embedded(仅 ask)→plan allowlist→ask dispatch)+ `createPermissionAdjudicator(deps).check(call)`;`interpret.ts` interpretDecision 八端口(全部映射既有闭包函数);index.ts handler 退化为组装 facts→check;auto 分支(embedded auto 扫描+tier 梯子+classifier)逐字抽出为 legacyAutoGate,行为零改动。
- **验证**:decision table 12 例(adjudicate.test.ts);parity 对比 golden **零差异**;check 0;vitest 919(+13);contracts 43+3todo。
- **台账**:docs/{en,zh}/modes.md 模块表;DEVIATIONS #116;本条。

## 2026-10-08 C3：P3-1 S3 无 UI family 首见建议规则（D6=B）

- **实现**：`firstSeenPrompt` 无 UI 分支保留原拒绝前缀,追加 family `suggestAllowRule` 原样规则 + 「在父会话/交互会话预置后重试」指引;不写授权、不弹窗、不创建父会话转发请求(family 首见不进转发协议)。规则获取沿用既有 `match.family.suggestAllowRule`,未自拼 canonicalId。
- **测试**：p4-families 新增 S3 describe 3 例——headless 拒绝+规则+零授权(文件不变/无 session grant);subagent 无 UI(env 具备转发条件)同步本地拒绝且 forwarding 目录零请求;既有 allow 规则 headless 放行(钉新文案路径不阻塞)。基线红取证:撤回实现后 2 红(用例 1/2)1 绿(用例 3),恢复后 31/31 绿。
- **门禁**：check 0;contracts 43+3todo;vitest/node:test 见终批汇总。
- **台账**：CHANGELOG(P3-1 段)、docs/{en,zh}/modes.md S3 小节、DEVIATIONS #113 补记 S3 已实施、spec P3-1 状态行。本 commit 即 C4 对拍基线。

## 2026-10-08 C2：D4=B 删除 runtime reader（`./types` 纯类型化）

- **契约先行**：commit 62f3642 在契约表登记 D4-READER-REMOVE（撤除范围、保留面、迁移方式、验收手段、P1-BUS-02/07 关闭）。
- **实现**：删除 `types/core-status.mjs`、`CoreStatus` 接口与 `readCoreStatus` 声明;`exports["./types"]` 仅剩 types 条件;bus.ts 去 CoreStatus re-export。保留 CoreSnapshot/CoreCommand/CoreCommandResult、bus、legacy key、writeLegacyAliases。
- **测试迁移（D4b=A，断言意图不变）**：bus-channels/rules-wiring/memory 改读真实快照;bus-types 删 reader 总函数/回退链用例,孪生守卫直证真实 publish 形状 + instance(patch 不可覆盖);observation-sites ② 删 reader 白名单两断言。
- **B7 验收**：`test/contracts/types-subpath.test.ts` 3 例——外部 tsconfig fixture 编译 type-only 消费者(self-reference)、node 运行时 import 负例(ERR_PACKAGE_PATH_NOT_EXPORTED)、npm pack 清单不含 `types/core-status.mjs` 且含 `types/index.d.mts`。
- **门禁**：check 退出 0(main+contracts,fixture 同时被两个 project 编译);vitest 903(bus-types 5→3 用例,-2 为被删 reader 用例);node:test 502;contracts 43 passed + 3 todo(+3 为 B7)。
- **台账**：契约表 D4-READER-REMOVE 行、DEVIATIONS #115、CHANGELOG Breaking 条目(发布时 ≥0.4.0)、docs/{en,zh}/bus.md、AGENTS(.zh) 布局行、spike RESULT.md 归档注记。spec P1-1 状态行同步。

## 2026-10-08 C1：P0-2 锁策略 A + G3 落地（goal 回合锁收窄）

- **实现**：删除 `tool_call` handler 的 non-progress 误锁 else 分支（只有 pause_goal / abort_goal / update_goal complete(审计通过) / apply_goal_tweak 成功 execute 设 `turnStoppedFor`）；G3 进度例外读取从不存在的 `event.args` 修正为宿主真实 `event.input`（echo bash / 读 `.pi/goals/` 例外自此生效）。goalExtension deps 新增可选 `auditor` 透传 runCompletionAudit（与 audit flow 既有参数 seam 同构，生产留空）。
- **测试**：`extensions/goal/tests/goal-turn-lock.test.ts` 2→14 例。基线取证（实现前）：L1/L2/L5a/L5b 红（对应待修复项）、L3d 红（auditor 未透传走真实路径 19s）、L3a/b/c、L3a-neg、L3d-neg、L4、L7、L6×2 绿（钉现状）。修复后 14/14 绿。
- **门禁**：check 退出 0；vitest 905 + node:test 502 全通过；contracts 40 passed + 3 todo。
- **台账**：DEVIATIONS #114、CHANGELOG Unreleased、docs/{en,zh}/goal.md goal.ts 行、extensions/goal/FORK.md P0-2 段、spec P0-2 状态行。C1 revision 即 C5(goal lifecycle 迁移)的行为基线。

## 2026-10-08 决策确认与下一轮范围核对（文档更新，未实施新代码）

- 用户已确认 D3=A、D4=B、D6=B；前一批“待用户决策”记录为历史状态。当前续做：P0-2 锁策略+G3、P1-1 reader 删除、P3-1 S3、P2-1 三步迁移、P2-2 lifecycle。
- 源码/提交核对：core `2ebd226`，TUI `1bf9b7f`；usage 生产方真实提交为 **d539346**（下方旧批次记为 d1e8101，已在此勘误）；TUI 第二步已在 710c9c7/1bf9b7f 落地，不再等待上游/消费方实施。
- 本次实际门禁：core check 0；unit 905 vitest + 490 node:test 全通过；contracts 40 passed + 3 todo。TUI 272 passed / 0 skipped，typecheck 0。仅核对现状，不代表下一轮尚未实施的功能通过。
- 真实多 session drain、footer/usage/工具显示与 widget 顺序证据仍 open。TUI 新确认窗口回退混源 U-F1 单列后续修复；其余原批次已做部分不重复派发。
- 执行入口：`spec/2026-10-08-followup-execution.md`、`spec/2026-10-08-execution-prompt.md`；配对 TUI 同日后续规格。

## 2026-10-07 spec 批实施(9 份规格;P0-1/P0-3/P0-2 CORE-05/P1-1 可实施面/P2-4/P2-3/P3-1(除 D6)完成;P2-1 未实施)

- **P0-1 plan 权限优先级:完成**(3 commits:① d36828f plan-gate 搬移 ② 4cadd77 FUS-SHAPE ③ 本 commit 优先级翻转)。D1/D2 已拍板;红测试取证 9 例(T1-T6/T10/T13a-c,既有 820 全绿对照);T7-T9/T11 由既有用例+新 T15/T16 family 矩阵钉住;T12 plan-gate 单测 13 例。两处测试标题按规格补前提说明(index.test.ts fail-closed / p4-families D2b)。三门全绿。
- **P2-1 permission 裁决 module:未实施(0/3 步)**。纯架构重构零行为变化;P0-1 已铺好第一步(evaluateToolPermission/plan-gate/applyPermissionVerdict 三步结构),但本批会话预算不足以安全完成 3 步迁移+对拍 harness+decision table+用例删减闭环,有序推迟优于半成品 —— spec 文件已记实施记录。
- **独立审查(只读 subagent ×2 轮)**:首轮覆盖 09c2dcb..HEAD 全量 diff,两轴(spec 符合/仓库不变量)均 PASS,7 份已落地 spec 全部 CONFORMS;1 P2(reclaim 路径嵌套 claim 后缀,违反 P0-3 §3 名字语法)+3 P3(死导出/W-T6 过滤器无效/writeJsonAtomic 偏差未登记)→ 修复 commit 27ba11c。定向复审发现修复自身引入 1 个新 P2(eager claim 超出 QUEUE_DRAIN_MAX 搁浅候选)+1 P3 → 再修复 commit 4893ba2(惰性 claim + cap 序回归测试 + W-T6 简化)。复审确认嵌套孔全路径关闭、回归测试真实。三门终态:check 0 / 905 tests / 40+3todo contracts。
- **P3-1 小项:S1/S2/S4/S5/S6 完成,S3 待 D6**(3 commits:221ff55 S1+S5、07f7a62 S2、edb1e5b S4+S6)。S1 三 adapter 合一(测试注入统一单注入器+fallback 语义,15 对双设合并);S2 startPlanExecution 三转移合一(plan_ready 补 widget 同步+新断言);S4 两处 JSON 读取走 readJson+stat 指纹缓存(3 测试);S5 diff-file 删除+git status 单次采样;S6 死代码清理(goal 3 个无调用函数/不可达判断/未用 import/nudge 文案)。三门全绿 903。
- **P2-3 memory writer + drain:完成**(2 commits:① 7a006c0 writer+身份收敛 ② 本 commit drain 归位)。writer 三动词(write raw/memory、remove、reindex)+ 单向依赖 + W4 双身份命名;drain 编排搬 queue-drain.ts(ports 注入、DrainSummary 返回、automation 只聚合);ConversationPart 归 queue。W-T1..T6 + D-T1/D-T2 新增;memory-v2 全套断言零改动通过(编排等价证据)。可选的「消息文本扁平化」(§4.3)未实施 —— 明确记录为可选项跳过。
- **P2-4 结构化用量:完成**(单 commit d1e8101)。workingStatsEntry 拆两步(字符串格式化不变);refreshWorkingMessage 同一次 publish 写 workingStats+usage;publishCapability 以 "usage" in patch 区分保留/显式清空(session_start/tree/shutdown 三处清);sanitizeUsageNumbers 只发 finite 非负、必填缺失整体缺省、可选项不伪装 0;types CoreSnapshot.modes.usage 登记(CoreStatus/reader 白名单不动,归 D4)。U-T1/2/4/5/6 新增,U-T3=既有 ST 套件零改动通过。三门全绿。**生产方已就绪:TUI P1-2 第二步可消费 modes.usage**。
- **P1-1 bus 跨包面:可实施部分完成**(3 commits:契约表 ff0f7e7 → instance 320e7e5 → footer 本 commit)。instance 字段 + patch 不可覆盖 + dispose 终态(B1);契约新文件 bus-cross-package.test.ts 钉 XPKG-01/02/03/04/05 + XPKG-09-HOST todo;footer-lines helper(B4/B8)+ 降级时机改 session_start(B5 两套件改写)+ modes footer 渲染 display.footer(B6 含宽屏路径修复)+ 双语 bus/ui 文档。**D4 未决:reader/exports/断言原样保留**;B6 的 TUI 联合验收(两种加载顺序、off/on、reload 失败的真实槽位)待 TUI 侧配对 spec,core 侧接口已就绪。生产方就绪标记见 spec 实施记录。
- **P0-2 goal 回合锁:仅 CORE-05 落地**(L6 红取证后修复:sendMessage 抛错复位 confirmationIntent + syncGoalTools,与 tweak 路径对称;goal-turn-lock.test.ts 2 绿)。锁策略(L1-L5/L7)与 G3(args→input)按 D3 待决策整体暂缓,禁止单独合入字段修复 —— FORK.md 已登记边界。
- **P0-3 memory queue claim:完成**(契约表先行登记;Q-T1 基线红取证 `expected 2 to be 1`)。queue.ts 重写为单次 rename 所有权协议(claim/pending/GC token;claim 后重读;TTL+owner 探测回收;软预算不删活 claim);drain 编排改 claim→重读→路由/上限→bump→complete→apply→settle/release,每条出口 finally 终结 token;Q-T2/Q-T6/Q-T10 用真实子进程验证跨进程互斥与崩溃窗口;契约 disk-layout 钉 claim/pending 后缀形状。claim 套件 19 例 + automation 套件 51 绿。三门全绿。真机多 session 重叠 drain 属实机项,未做。

## 核心扩展性能与可靠性批(2026-10-05,spec 2026-10-05-core-architecture-reliability;11 项 AR1005 全量)

- **状态:11/11 项已实施并按项提交**(JS c05e4e1 → RC f70ffbe → AU ddbeac7 → FU 2d76e53 → GO-A 564d1f8 → GO-B 4601129 → RU 834d23b → ST 208882d → OB 07c34f1 → CL 6b09fb9 → RV b27e1c7)。Phase 0 基线在 76e933a 干净树取得:三门真实退出码全 0(check / vitest 54 文件 776 测 + node:test 452 / contracts 28)。每项缺陷测试先以 stash 方式在基线确认红(记录于各 commit message 与 DEVIATIONS #98-108)再转绿。
- **JS**:repair 改字符状态扫描(字符串保真,基线复现 `"literal ,} sequence"`→`"literal } sequence"`),候选改私有惰性 generator(整文/fence 成功 0 次 span 扫描;基线 2K/8K/32K 花括号 5.3/55.9/887.8ms → 0 扫描);span fallback 平方最坏情形按 AR1005-JS-03 保留并披露。
- **RC**:RecallMachine 增终态 dispose;每请求 generation+AbortController+timer+cancelled resolver(在途 await 即时返回 null;晚到完成零 history 读/零投递/零污染);onUserMessage total promise(入口/延迟段抛错收敛 null + 每失败请求至多一条 diagnose);deferred 仅在 deliver 同步成功后记账;wiring session_shutdown 任意原因同步 dispose + session_start 防御性 dispose + 重建/关闭先 dispose 旧机。契约 AR1005-RC-HOST:真实 ExtensionRunner + invalidate,晚到完成零发送零 unhandledRejection(基线红:SCENARIO_UNHANDLED + exit 2),隔离子进程由 bun 显式拉起。
- **AU**:封套顺序「内部取消结果→连接外部 signal→检查当前状态」,预中止不调用 auditor、返回既有 rejected outcome(started=被请求而非模型已启动);auditor session 创建一解决即全剩余生命周期 try/finally(subscribe/prompt/unsubscribe 异常均恰一次 dispose;创建失败不调不存在 disposer;超时后晚到完成只清理永不 passed);sessionAdapter 内部测试 seam。
- **FU**:新增 action-fusion/outcome.ts 纯解释模块 —— 结构化 details.thenRun 第一权威(生产 [then_run:succeeded] 现在真的显示成功徽标:旧扫描找的是生产从不写的 [then_run:ok];成功日志含相反 marker 不再翻转);文本兼容行锚定(独立协议行/text block 开头,不再任意行中子串;历史 ok alias 保留);render facts 能力探测(args 无 then_run 永不包装、partial 无终态;契约 AR1005-FU-HOST 编译期钉住)。
- **GO-A**:新增 goal/goal-accounting.ts 时钟模块(段起点+每 goal 毫秒 carry;settle 保留余数、preview 零副作用、pause 保留各 goal 余数、forget 释放);8×250ms 基线记 0 秒(红:actual 0 ≠ expected 2)修后记 2 秒;落盘仍整数 activeSeconds(冻结格式,重启至多丢当前段亚秒余数)。**GO-B**:accountProgress 持每事件读取上下文,聚焦文件每事件恰解析一次(基线 4 → 3;1/10/100 goal 每事件 N 解析、零额外聚焦读);零 usage 早退保持在 reconcile 后(外部取消/删除检测不跳过);writeActiveGoalFile 安全检查全保留。
- **RU**:新增 rules/activation.ts 累计预算模块(turn = turn_start→下一 turn_start,同 turn 全部激活共享 DYNAMIC_STEER_MAX;基线复现 3×6K=18,036 字符红 `expected 18036 ≤ 8000`);阶梯 全文→既有指针→短指针(完整路径)→本轮不发不标记(下次匹配重试);预留-发送-回滚单一同步过程(send 同步抛错回滚、重入不双花)。
- **ST**:新增 modes/working-stats.ts(cheap key = sessionManager 实例+sessionId+leafId;合法空 branch null 可缓存、getter 缺失/抛错不可缓存走旧路径);预热后 200 次 message_update 零 getBranch/getContextUsage(基线红 `expected 200 to be 0`;1K/10K/50K 同零,O(1) key 读/事件);失效表全接(session_start/tree/shutdown reset、compact invalidate、message_end markDirty、model_select usage 失效、turn_start/end force、before_provider_request 仅 forceUsage;turn_end 旧版同 handler 双读改单读);读取失败绝不缓存为成功空快照。ST-T03 对真实 SessionManager.inMemory 对照 brute-force 一致。
- **OB**:ProjectionState 稳定 placeholder memo(同 identity 键,值仅字符串+token;8MiB 热请求基线 ~26ms 构造 → 每 identity 恰 1 次,热请求 ~0.001ms);full-send 阶段零构造;ledger 失败保留 memo 但计数/节省不提交;每次 replacement 仍写 ledger 行(审计绝不跳过);placeholderConstructions 为状态上的诚实计数 seam。
- **CL**:applyMemoryOps 每 op 死读取 `existing = listMemoryFiles(dir)` 删除(引用检查确认零消费;batch 起始计数与真实存在/安全检查保留)。
- **RV**:prepareRun 规则发现改「workspace 重试落定后、以最终 workspacePath」(基线:调用仓无规则+目标仓有 → rulePaths=[] 并静默跳过 rulesheriff);manifest.rulePaths/ChangeProfile/路由/directive 消费同一 prepared 值;冻结相对路径数组形状不变;重试竞态取最终 workspace 规则;gh diff 权威/重试语义/local·diff-file 选择/config 优先级全保留。
- **对抗审查(REVIEW-2026-10-05-...-adversarial.md)**:R1(P1,已修复)— ST 强制快照以无 getContextUsage 的 host 调用使 usageFresh 被污染为 true,真机流式期 ctx% 行消失(fake ctx 无该能力故 460 项测试全漏);修复 = wiring 单一 statsHost 形状 + 模块侧能力缺席不再置 fresh + 回归测试钉住;R2 备注显式 epoch 以清键等价实现;R3 备注基线预存在的分类器时序 flake(本批未触碰)。审查结论 ACCEPT(修复后)。

**三门(最终)**:check 退出 0;test 55 文件 818 测全绿(vitest)+node:test 89/178/176/17/27(一次孤发 flake:modes 分类器重试时序测试,后续 3 轮全量不复现,非本批引入);contracts 31 通过 + 2 todo 退出 0。
- **登记与遗留**:契约表新增 AR1005-{ST,RC,RU,FU}-HOST 四行(先登记后测试);DEVIATIONS #98-108;CHANGELOG Unreleased 五段;docs en/zh 八模块同步。**遗留 todo(§13.2 协议)**:⑨ RU-HOST(真机 turn_start 每 turn 一次、同 turn 多工具共享)与 ⑪ ST-HOST(真机 message_end 先于 SessionManager append)—— 无法以受控 adapter 无付费调用驱动真实 run-loop(ModelRuntime 无自定义 provider 注入 seam),已按协议登记 + test.todo 指向宿主验收 + 契约注释内保留可执行人工步骤;两项实现均已双保险(RU 预算以事件为准、ST 以 leafId key 失效),正确性不依赖该时序,但按 §17 该两 fact 未取证前对应项的宿主时序证据项保持 open,待用户真机会话执行注释内步骤后回填。

## goal 用量统计增强批(2026-10-04,spec 2026-10-04-goal-cost-accounting;免计划对抗——用户豁免)

- **状态:已执行**。GoalUsage 增 costUsed(美元、浮点不 floor、老 record 回 0);parent 记帐增 usage.cost.total;新挂 tool_result 事件计 subagent/codemode 执行用量(修 2026-10-03 实证的结构性漏记);七个显示 surface(footer/oneLine/面板/compaction/pool/goal-achieved 行/归档报告)+ formatCostValue 三档格式化(≥$1 两位 / <$1 三位);新增 goal-cost-accounting.test.ts ×8。aborted 聚合路径同步带 cost。

## pi 1.0.x 适配批(2026-10-03,spec 2026-10-03-pi-1.0-adaptation;计划对抗 2 轮 R1 修订→R2 ACCEPT)

- **状态:已执行**。依赖矩阵全量升级(四 devDeps 1.0.1 + 三 peerDeps `<2.0.0`,floor 不动);唯一代码适配 = modes 测试 fake host 补 `registerToolRenderer` no-op;三门禁全绿(check / 774 test / 28 contracts,契约直面真实 1.0.1 包)。codemode 钉测试 ×2(ask 静默放行钉现状 + plan 快照/恢复共存)。DEVIATIONS #97;详见 CHANGELOG Unreleased 段。

## 架构巡查后续批(2026-10-03,spec 2026-10-03-arch-followups-batch;对抗审查 R1 REJECT→修订→R2 REJECT→定向复核 ACCEPT)

- **状态:已执行**。管线:总 spec → 计划对抗 2 轮(R1: C8 整文件跳过设计否决+3P2+10P3;R2: 抓出 sessionsDirFor 真机恒空的生产 bug → 修 spec 后 parent 定向复核,轮数封顶)→ 按序执行 → code 对抗审查(见下)。
- **C1** observation-pack identity/stored memo + ledger mkdir-once(5 新测)。
- **C7** recall 候选池复用(两次 derive 保留,RV-07 红线未破)+ conversationParts 尾部回走(补直测)+ memdir 1s TTL + 全写路径失效(store/consolidate/importers/测试 helper)。
- **C6** 渲染三件套 → goal/renderers.ts;oneLineSummary → goal-core;auditorRejectionBlock 统一(丢冗余门,DEVIATIONS #87;paused header 增 goalId)。
- **C5-B** ProfileController(profile-apply.ts,四保真点);**C5-A** alt+t → effort,decideCycleShortcut 纯决策(noop 零写入守卫修 probe 污染 bug,ctrl+shift+e 同修),modes 负例钉死无双注册。
- **C8** sessionsDirFor 包裹横杠修复(真机从恒空变为可用)+ async 有界读 + 三重上限(200/1MB 部分读/8MB)+ 透明度行(DEVIATIONS #90)。
- **随手修** readJson×2+死成员、glob memo(含同一性 pin 测试)、drain 并行、cast 三处收敛(DEVIATIONS #91)。
- **提交切分**:C1/C7/C6/C5-B/C5-A/C8/随手修 七个 commit(spec §7 逐条对齐)。
- **测试计数**:vitest 771 + node:test 全绿;contracts 28(直跑真退出码全 0)。
- **code 对抗审查**(flash 档 glm-5.3-flash,2 轮用满):R1 REJECT → 真实 P1 修复(session_recall limit-break fd 泄漏:挂起 generator 显式 iterator.return(),回归测钉住;drain 诊断单点聚合)+ 3a09f63;R2 ACCEPT(with notes)→ 抓出 R1 处置两处虚记(P3-2/P3-4 脚本未断言未落地),断言+grep 复核真正落地(DEVIATIONS #93);R2 report-only 两项采纳。审查文档:REVIEW-2026-10-03-arch-followups-code-r{1,2}-adversarial.md。

## 架构巡查批(2026-10-03,双轴 arch+perf review,方案见 ../specs/design/2026-10-03-arch-review-followups.md)

- **状态:已完成**(C2/C3/C4 落地;C1 判定为上游原设计非迁移 bug,修复待拍板;C5/C6/C7 探查结论已沉淀 spec 文档;C8 方案已规划待批)。
- **C2 compact→queue seam**:automation.ts 抽出共享 `stageUnextractedTail`,compact/shutdown 同 seam 零 LLM;测试 2 重写 + 44 全绿;docs en/zh model 描述同步;DEVIATIONS #85。
- **C3 utils 拆分**:modes/utils.ts(1247 行九概念)→ bash-analysis/path-safety/outside-writes/plan/mode-prompt/auto-risk/ui/format 七模块,utils.test.ts 按序 describe 同构拆七份;消费者 9 文件 import 改向;disk-layout 契约仅改 import 不改断言;docs en/zh modes 表更新。纯搬移零行为变化。
- **C4 json-lift 归一**:lib/json-lift.ts(jsonCandidates/liftJson/repair/balancedObjectSpans)取代四套漂移实现(classifier-client 最强版为基底);修 selector 字符串感知 bug(回归测 13b);test/lib/json-lift.test.ts 13 测钉 canonical 顺序;DEVIATIONS #86。
- **测试计数**:全仓 762(54 文件)+ contracts 28 全绿;check 双项目 tsc 通过。
- **剩余风险**:C4 的 review 兑底行为放宽(见 #86 ③)无现测试钉 — review 25 测通过但未新增形状用例;C5 的 probe-write 污染 bug 仍在(修法已探明,待批执行)。

## memory 召回 v2 批(2026-10-02,spec 2026-10-02-memory-recall-v2 R1 + 附记 A.1)

**状态:全部完成。R1/R3/R2 各自单独提交;R0 已按协议执行完毕(用户 2026-10-02 批准「可以执行了」):6 文件迁移(备份于 ~/.pi/agent/memory/.backup-2026-10-02/,逐文件复制+字节核对+删原件)+ 4 文件 paths: 作用域化(pi 生态)+ pi-subagents 项目层按建议新建;验收复算泄漏 17→0(replay v3,31 session 池);project 层 reinject-symptom 已改写为 RC-1×RC-2 结论并清双 frontmatter。**

- **R1 投递重构(D1/D9)**:context 钩子删除;召回 = 每条真实用户消息至多一次,持久化为 `pi-memory-recall` custom message。prompt 路径(before_agent_start 返回 message)+ steer 路径(message_end → 挂起 → 首个 continues=true turn_end 经 sendMessage triggerTurn:false 投递)+ agent_end 中止/清理。全部会话态从 buildSessionProjection 历史推导(硬判重 RV-06 / 已读 RV-07 / 字节预算 RV-08 / recentTools RV-13)。
- **R1 选择器(D3/D6)**:`selector.ts` LLM 清单判断(新→旧 ≤200 行,recentTools 反噪音,宁空勿滥);`memory.recallModel` 必须显式配置,未配置/无法解析 = 不召回(无词法回退);`recallWaitMs` 默认 4000 钳 0-15000。
- **删除**:selection.ts / recall-session.ts / context 钩子 / tool_call markRead 分支;新增 recall.ts(深模块三入口)+ selector.ts;llm.ts 抽出 completeText 共享车道;`RECALL_*` 常量入 lib/context-budget.ts(不发布上 bus,DEVIATIONS #77)。
- **附记 A.1 评审增量全落**:① host-semantics ⑥ 钉真实包 buildSessionProjection 的 custom_message details 存活;② RecallDetailsV1 加 elapsedMs;③ automation 双 frontmatter bug 修复(hoistLeadingFrontmatter,红绿钉住,DEVIATIONS #78);④ docs 两句已知代价(before_agent_start 串行等待、子进程每 dispatch prompt 一次选择器调用)。
- **测试(replace, don't layer)**:新增 recall.test.ts 11 用例 + memory-llm-selector.test.ts 4 组 + memory.test.ts RV wiring 5 用例;契约登记 P0-CT-08 `pi-memory-recall` 行(先登记后写测试)+ status-entries 冻结 pin;FakeHost FAKEHOST-02(projectionMessages + hasPendingMessages)。删除/改写清单见 DEVIATIONS #74-75。
- **R3 分层治理(RV-14/15/16)**:lib/glob.ts 上提(rules re-export);paths: 内联列表解析 + eligibleMemories/policy 索引按 git canonical root 过滤(scopeMatches 含目录本体匹配,DEVIATIONS #80);automation 三提示词注入当前项目名 + 路由规则 + WHAT_NOT_TO_SAVE;store apply 层 user→project 重路由(projectKey 启发式)+ AutomationState.routed;/memory 错层诊断(misplacedUserFiles);importer 外项目条目改路由到对应项目层(缺失 = skip+注明,migration 两用例改写,DEVIATIONS #79)。
- **R2 评测工具**:`test/spikes/recall-eval.ts`(JSONL 标注集在仓库外,--model 或 memory.recallModel,provider env 凭据;输出 precision/recall/empty 正确率/p50·p90)。跑标注属 R2 后续,需用户提供标注集。
- **R0 执行记录**:worklist 12 项呈报两轮 + pause/resume 后用户明示批准。错层诊断剩余 5 条均为启发式误报(通用尾段键 "review"/"test"/"gd32" 撞词)或用户拍板保留的全局记忆(work-style 提及 CherryDev)——真阳性 0;该启发式的噪音profile 已知,属 advisory 工具非 gate。
- **剩余**:R2 跑标注(需用户提供标注集,属 spec 后续非本 goal 范围);真实运行时冒烟(用户侧,配置 memory.recallModel 后验证)。

## goal notes 批(2026-10-02,用户直接请求,无 spec)

**状态:实现完成,三门全绿(check / vitest 735 / 契约 27 / goal-notes 5 用例)。**

- `/goal-resume <text>` 尾注不再被丢弃:一次性 `<resume_note>` 随 resume 后首条 checkpoint 带出,sendFollowUp 消费(goal.ts pendingResumeNote 内存态——one-shot 不落盘)。
- 新命令 `/goal-note`(贴/清 standing note):GoalRecord.userNote 持久字段(normalizeGoalRecord 解析),`<user_note>` 随 goalPrompt + continuationPrompt 带出,get_goal/detailedSummary 展示;agent 不可写。
- **批 2(同日)**:pause/abort/clear 尾注 — pause 注 → `pauseReason`(user: 前缀,paused 提示向模型展示,honor 措辞;pauseReasonLabel 单一标签权威);abort/clear 注 → `goal_aborted` ledger 事件(user aborted:/user cleared: + archivePath,补齐用户终止路径的审计空白);/goal-focus 按用户决定保持纯选择器(禁参数直选)。
- 测试:extensions/goal/tests/goal-notes.test.ts(6 用例,纯 seam:record 往返 + prompt 注入 + 标签)。

## memory 退出零 LLM 批(2026-10-03,spec 2026-10-03-memory-exit-flush)

**状态:实现完成,三门全绿(check / test 748 / contracts 28);DEVIATIONS #84;两轮 subagent 审查(classic REQUEST_CHANGES→全修 + 对抗 A1-A3/B1 击穿→全修,报告存 specs/REVIEW-2026-10-03-memory-exit-flush-{classic,adversarial}.md)。**

- 根因:宿主串行 await 全部 session_shutdown handler 无超时兑底 + 主模型(glm-5.3)实测 11-12.4s(cache 命中仍 10.5s,瓶颈=生成)→ 每次长会话退出必卡满 10s。
- shutdown 零 LLM:cursor 相对后缀 60 条原子落盘 `~/.pi/agent/memory-queue/`(queue.ts 新文件,P0-CT-09 登记行 + disk-layout 行为断言);下一同项目 session_start 后台 drain(≤5 条/次、≤3 次/条、attempts 前置持久化、projectsDir 精确路由、7 天/2MB GC、apply-fatal=消费、unparsable=删、写失败黑名单)。
- A1 现存 bug 修复(对抗审查发现):session_start 重置全部每会话闭包态 + 换新 AbortController —— 原实现在进程内 /new,/resume,/fork 后 automation 全部静默死亡。
- side-channel 模型链:model → recallModel → 会话模型(llm.ts resolveModelRef 单一实现,selector.ts 委托,D3 不动);本机 settings 已配 memory.model=CPA/model-fast。
- compact flush 保留;queue 明文副本/跨项目驱逐/B5 重叠披露于 docs。
- 方案 3(fork 重放)规划文档:specs/design/2026-10-03-memory-fork-replay-plan.md(不实现)。

## recall v1.2 零阻塞投递批(2026-10-03,cctui handoff §3 诊断驱动)

**状态:实现完成,三门全绿;DEVIATIONS #83。**

- 默认 recallWaitMs 4000→0(prompt 路径永不阻塞上屏);挂起选择完成即投递(deliver 端口 → sendMessage triggerTurn:false → pi pending 队列 → 下一个 turn_end 落盘);onTurnEnd 删除;agent_end 不再 abort。display:false 隐式性经 vanilla(interactive-mode live+resume)+ cctui(不碰 custom message 通路)双源核证。

## core 工具渲染器批(2026-10-02,spec 2026-10-02-core-tool-renderers)

**状态:实现完成,三门全绿(check / 47 文件 735 用例 / 契约 27 / 渲染器 14);cctui 侧接手(typecheck + 90 用例全绿,各自单独提交)。**

- **A obs_recall**:`observation-pack/renderers.ts` + registerCall/Result 接线——短 id/人读 offset 调用行、分页头(size·lines·range)、协议头剥离(details 在场才剥)、5 行预览/expanded 全量、lastComponent 复用。
- **B then_run 徽标**:`action-fusion/renderers.ts` —— Container 包装追加 `↳ then_run: cmd` 调用行 + marker 只读扫描的着色状态行;零包装规则。
- **C core 工具**:`memory/renderers.ts`(session_recall 摘要行 + 首条指针;memory_consolidate applied 行);`lib/tool-render.ts` 共享 helper(ThemeLike 结构化,humanBytes,renderRows)。
- **D cctui 接手**(pi-claude-code-tui 仓库):FORCE_RESULT_EXEMPT += obs_recall;force 调用行 obs_recall args 短化;then_run 徽标在 force 模式重述(包装 ccCall 组件 render 追加行)。
- 偏差台账:#81(emoji 弃用、包装式实现)。

## goal-hijack 修复批(2026-10-01,spec 2026-10-01-goal-hijack-fix)

**状态:实现完成 + 对抗 review 通过折入(v1.2,F1-F9 全处置:runner env 纪律/GH-04 断言/台账同步),三门全绿(常规与模拟子代理 env 双复验)。**

- **GH-02** `loadState` 子会话跳过磁盘收养 + **GH-02b** `reconcileFocusedGoalFromDisk` 同判定返回(补充守卫:命令/工具路径 mid-session 重读盘,实施中发现);**GH-03** `queueContinuation` 顶部早退(双保险,五调用点)。
- 探测复用 `modes/permission-forwarding#isSubagentChildProcess`(goal→modes 跨模块 import,无环;PI_SUBAGENT_* 只消费,P0-CT-06 边界不动)。
- FakeHost 补 `idle`/`hasPendingMessages` ctx 选项(既有 fidelity 缺口:缺 hasPendingMessages 时 product try/catch 吞 TypeError,续跑在 fake 从未武装)。

## memory 召回修复批(2026-10-01,spec 2026-10-01-memory-recall-fix v3.1)

**状态:实现完成 + 对抗 review 通过折入(v3.2,findings F1-F11 全处置:1 major 补计费守卫测试、F4/F5 两处代码缝隙修复、其余文字/nit),三门全绿复验。**

- **MR-01/02/03** per-turn pin & re-project:`pinnedTurn` 状态,turn 首个 context 事件选取+pin(查询=最后一条非 customType user 消息),turn 内逐请求重投影字节级同一块;`before_agent_start` 清 pin,`session_compact`/`session_start` 全量重置。删除 `surfacedRecallKeys`(宿主源码取证:投影 request-ephemeral,反查永远空集)。
- **MR-04** 双域匹配:primary(title+description ≥2)或次级(≥1 且 body ≥2)入选,body 仅 tiebreaker;body-only 永不入选。
- **MR-05/08** `surfacedKeys` 计费化(每文件每 session 一次,`isPrePaid` 谓词不再消耗剩余预算);read 抑制保留。
- **MR-09** 缓存纪律:尾部追加不变量、turn 内字节稳定、systemPrompt 索引字节稳定(三守卫用例)。
- **用例翻转**:memory-v2-storage AD1 用例改写为 v2 语义;mode-inherit.test 预存隔离 bug 顺手修(ambient env 泄漏)。
- 新增 describe `MR memory-recall fix v3.1` 8 用例 + isPrePaid 直测。

## 二轮深审修复批(2026-09-22,REVIEW-II)

**状态:实现完成 + 对抗审计通过(红队 3 subagent:真实性轴全绿,回归轴 4 残留已修),三命令全绿,已待 commit。**

来源:code-review skill 双轴全量深审(4 并行子代理 + 关键发现亲验)。处置面:Spec 轴 4 应修全修 + Standards 轴 11 应修全修 + 实质性建议项;台账 #48-#61 连号(DEVIATIONS)。分组:

| 组 | 内容 |
|---|---|
| Spec 语义 | S1 effort 兜底翻转(§3.3 兑现,resolveEffortForMode 无显式→undefined,modes 守卫成真,2 用例红绿翻转);S2 settings/model-id 收敛补完(P0-LB-04「P2 收尾全收敛」兑现;PLAN §1.4「×2 份」表述失实记录);S4 memory 通道 readCoreStatus 断言补真(#47b② 闭案);S5 特异度分层(精确>server 前缀>裸 mcp_*);S6/C5 RuleFamily.matchesRule+familyRuleMentions(web ask 走全弹窗、deny 展示真实规则+source);S3 web 认领限定 mcp 形态;S7 flag pin 提示;S11 defaults 文案 |
| memory 核心 | C1 CJK bigram 分词(中文 lexical 注入从不可用变可用,最重发现);C7 字节口径统一(byteLength 全面);A4 缓存键控+namesKey 失效;A5 scanMemoryDirCached 指纹缓存+git root memo(每 turn 3 遍全文读→零内容读) |
| memory 其余 | C2 secret regex(无引号/base64 padding);C8 readLines UTF-8 边界 withhold;C10 customType 过滤;C11 导入不覆写本地编辑;C9 query 移除+子域名预批准;C13b reset 文案 |
| mcp/web-gov | C3 broker 复用 canonicalize(native 前缀不再误拼);C4 mirror 防重入+shutdown 清理;A3 面板 ruleValueText;A7 ALL_LEVELS 加 max;C6 appliesNow 口径(fake-host 防御) |
| lib/rules 小项 | rule-text 去反向依赖(structural 内联);readJson onInvalid throw 传播;A8 steerRule 提取;A9 死参数+globalHome env 默认;C13a 降级净增守卫;review-run/paths 死代码清理(#46 闭案) |

- **测试**:vitest **574**(558 + 深审新增 12 + 对抗审计新增 4)+ node--test **312**(72+75+165,断言零改动)+ 契约 **17**;`bun run check` exit 0。
- **对抗审计批(#62)**:红队抓出 4 项修复残留并修毕——C8b(4 字节 emoji 边界,回扫上限 3→4)、C11b(hermes invalid 本地文件覆写,existsSync 化)、C13ab(小预算 break 出口超预算,整块丢弃最小块)、C1b(虚词 bigram 停用词 + bigram 分支补过滤);顺手:broker probe 前 stop、globalHome 惰性。挂账疑点 5 项记录于 #62。
- **用例翻转(行为变更,均 spec 背书)**:profiles「defaults to medium」→「returns undefined」;index.test 两处 applyProfileModelForMode 断言 medium→off;p4 webfetch 认领→null、extractHost query→null。
- **挂账(#61)**:rule-families 四职责拆分、yield 标记 systemPrompt 语义真机验证、空 diff 守卫顺序、C6 无独立单测。

## REVIEW-2026-09-22 修复批(codebase-design 规划)

**状态:处置完毕,复查通过(2026-09-22,一轮有条件 PASS + 补修),已 commit。**

### 修复分组(deep-module 视角:散点知识收敛进汇聚点)

| 组 | review 发现 | 处置 |
|---|---|---|
| A 放行链 | #11(Minor 最重)+ #38③ | 一次性 Allow 记录点收敛到 `applyApprovalDecision`(交互/转发/规则 ask 三路必经的汇聚点),`allow_always_*` 落盘后记 rule-allow;step-2 allow 分支复用同一 helper;新增端到端用例(显式 ask 规则 → Allow → adjudication 在 → mirror allow_once) |
| B rules | #13 #14 #15 #16a/b/c | 降级循环核算全部输出字节(段头/连接符/尾注预留),预算改精确断言;降级次序「条件 fold-in 先降」对齐 spec;首触 steer 超 DYNAMIC_STEER_MAX 改按需 Read 指针(不截全文);指纹升级文件级(mtimeMs+size,内容编辑可见);tool_call 复用指纹缓存(collectRules 结果随缓存,零额外扫描);activatedNames 不随指纹清空 |
| C memory | #17 #18 | 可写探测 accessSync(W_OK);不可写真降级 policy-only(不注索引);chmod 555 测试落地;reconciler 热路径零内容读(entries 走缓存) |
| D lib 收敛 | Standards #4/#6 + 真实 bug | 新增 `lib/rule-text.ts`(ruleValueText/ruleMatchesId/isInsideDir),替换 4 份提取、2 份尾通配、guard 裸 startsWith;25K 常量统一 MEMORY_INDEX_MAX。**修实真 bug**:parser 对象 ruleValue 经 `String(.value)` 提取失明(持久规则对 first-seen/ruleMentions 不可见) |
| E 清扫 | Standards #1/#2/#3/#8/#9 + Spec #3/#6/#7/#20 | resolve 序 stale 注释 ×4、check.mjs 消息(成功路径保留输出)、types 注释旧文件名、memory/memdir/importers/paths/render 死代码与投机参数、`@/abs` 双斜杠、overlay 死 disable、planPhase 生产者补齐、fresh-clone 守护(check.mjs)、effort-owner d) 用例实化、session_recall 空文案口径(web-gov 注册序注释与 void ctx ×2 属复查二轮补修,见 #47b) |
| F 台账 | #1 #8 #9 #10 #12 #19 | #20 引证改本地 ec2bcbe;FORK.md 命令族 14 枚举补全;goal bus 发布移出 hasUI 门控(与 review 通道对称;**复查二轮补修——初版虚报**)、direct 形态配置 seam(`PI_CORE_MCP_DIRECT_SERVERS`)+ README 注明;contextBudget/memory 通道 readCoreStatus 断言(**复查二轮补修——初版虚报**);随机性质测试(seeded PRNG ×10:≤budget + 字节确定);rules↔pm/goal 共存测试(append-only 不碰既有标记);chmod 测试 |

**择优认定(不修,已挂 DEVIATIONS #47)**:#5 写入即 0600(安全正向)、#4 malformed mtime 缓存内不 re-warn(诊断降级)、Standards #8 的 context `as never`(类型面成本)、#12 的 env 配置 seam(已接)。

### 测试计数

- vitest **557**(554 + review #11 端到端 + plan/auto 首调 + chmod + 随机性质 + 共存 + B1 ask-vs-allow 断言)+ node--test **312** + 契约 **17**
- `bun run check` exit 0(含 fresh-clone sibling 守护)

### 复查结论(2026-09-22,新鲜眼 subagent,一轮)

**有条件 PASS → 补修后达门槛。** 复查亲证:28 条中 21 条真实修复(A 组全、C 组全、D 组主体含真 bug 修复成立、E 组 7/9、F 组部分);两个 PARTIAL(#13 块间连接符欠账、#16a 双扫→单扫)均 Minor 且无红线击穿;三命令全绿、契约与 441 随迁零改动。

- **复查抓出四处自报失实**(python replace 静默失败再现):#10 goal bus 门控、通道断言、web-gov 注释、void ctx ×2——**全部已补修**,台账以 #47b 修正并记录教训(「已修」自报必须实测背书)。
- 顺手补修:#13 连接符核算、#16a 激活热路径真零扫描(cachedRules 内存匹配)、mirror allow_always 写失败 fail-closed、check.mjs 成功输出、两处幽灵注释。
- 挂账:allow_always 写失败深化(P4-MC-02)、MC-05 floor、MC-06 inventory 链(已在 #38)。

## P4 — mcp-gov + web-gov(1.3.0,本次不发)

**状态:实现完成,复查通过(2026-09-21),已 commit(未发版——1.3.0 + deprecate 留用户)。**

### 交付项与 spec ID 对照

| spec ID | 内容 | 状态 |
|---|---|---|
| P4-FAM-01 | RuleFamily 扩展点:modes/rule-families.ts registry;evaluateToolPermission 在 mapPiToolToCcTool 未命中后、passthrough 前遍历;verdict 折算进既有 behavior 契约(step2 消费机制零改动) | ✅ |
| P4-FAM-02 | 首见弹窗语义:ask/plan/auto 经 step2 统一(先于 ladder);plan 的 mcp 不在 PLAN_READ_TOOLS 天然不进只读 carve-out;auto 下 family verdict 先于 classifier;非 mcp 未知工具不受影响(direct 命名 knownServers 白名单,宁漏勿误) | ✅ |
| P4-FAM-03 | suggestAllowRuleForToolCall 委托 family | ✅ |
| P4-FAM-04 | 红绿:ask mcp first-seen 弹窗(原静默放行);Allow once/session/always 三路;非 mcp 未知工具 ask/plan passthrough 不变 | ✅ |
| P4-FAM-05 | sessionGrants:内存 Set;session_start/shutdown 清;first-seen「Allow for this session」写入;/permissions 列出 + /permissions-clear-grants 清除 | ✅ |
| P4-FAM-06 | web-gov 第二 family 注册进同一 seam | ✅ |
| P4-MC-01 | canonicalize 三形态(native 前缀/proxy input.tool/direct+knownServers);resolve deny>allow>ask 前缀匹配 | ✅ |
| P4-MC-02 | Allow always 落盘复用 addPermissionRule(global);建议 `mcp_exa_*`;写失败 fail-closed | ✅ |
| P4-MC-03 | broker 镜子:同步纯 decide(五支放行链:adjudicated→bypass→rule→sessionGrant→allow_once,否则 fail-closed deny 计数);noteAdjudicated 单点记录(gate allow 路径 + first-seen 各放行分支) | ✅ |
| P4-MC-04 | 一致性矩阵:5 结局 × bypass 两态(gate 放行⇔mirror allow;deny 计数) | ✅ |
| P4-MC-05 | McpEventPort seam:动态 import 探测(本机 adapter 未装 → absent idle 零副作用,实测路径);版本降级(未知字段忽略) | ✅ |
| P4-MC-06 | /core 面板 MCP 段:live snapshot ‖ readStaticMcpInventory 降级 + 规则摘要 + install hint | ✅ |
| P4-MC-07 | 首查:本机无 pi-mcp-adapter,claim 语义无法实测——按 spec 风险①预案实现(架构不变;callId 不依赖,canonicalId 走 server/tool;记 OPEN-QUESTIONS) | ✅(按预案) |
| P4-WB-01 | createWebRuleFamily:URL 工具→host;`webfetch(domain:host)` 规则(显式规则 > 预批准) | ✅ |
| P4-WB-02 | 预批准域名清单(builtin 14 域)可经 pi-core-web.json 覆盖 | ✅ |
| P4-WB-03 | D7 落地:README exa 接入引导;defaults 搜索文案改定版「exa MCP 优先」;pi-web-access 退役用户侧 | ✅ |
| P4-WB-04 | Sources 尾注规则已在 P3 defaults(P4 不重复实现) | ✅ N/A |
| P4-REL-01 | 发 1.3.0 + 旧四包 deprecate:用户侧 | ⏸ 用户 |

### 测试计数

- `bun run test`:vitest **553 passed**(P4 新增 16)+ node--test **312 passed**
- `bun run contracts`:**17 passed**
- `bun run check`:exit 0

### 剩余风险

1. P4-MC-07 两项(broker claim 同步性/approval callId)未实测(本机无 adapter)——mirror 架构对两者免疫(同步纯函数 + canonicalId 走 server/tool),真机验证归 P4-REL 冒烟。
2. /permissions 的 grants 展示为文本段 + 独立清除命令(非交互清除),v1 可接受。

### 复查结论(2026-09-21,新鲜眼 subagent)

**PASS(修复后)— 达 commit 门槛。** 三命令实测全绿、计数精确对账;modes diff 审计干净(全部 hunk 属 family 机制所需,441 零改动);契约零变化;absent port 零副作用经真机探针证实。

- **阻塞发现(已修复)**:B1 resolve 序 deny>allow>ask 违背 spec「deny>ask>allow」(显式 ask 被 allow 前缀吞)——mcp/web 两处改序 + 断言。
- 非阻塞修复(已随本次处理):mirror bypassActive 生产断裂(setBypassIndicator 同步);session_shutdown 清 grants;WB-01 注册序(web 先于 mcp,域名规则优先);ruleMentions 尾通配;矩阵注释诚实化 + uiPrompts≤1 断言;plan/auto 首调弹窗端到端(红队 #2 增补态);PROBE 残留;OPEN-QUESTIONS #6(P4-MC-07)与 README knownServers 注明兑现。
- 挂账(DEVIATIONS #38):MC-05 版本 floor、MC-06 inventory 链/cached、FAM-05 转发计入结构性不可达。
- 遗留:P4-REL-01(1.3.0 发版/deprecate/真机 exa+bypass 冒烟)用户侧。

## P3 — rules 引擎 + memory 模块(1.2.0,本次不发)

**状态:实现完成,复查通过(2026-09-21),已 commit(未发版——1.2.0 留用户)。**

### 交付项与 spec ID 对照

| spec ID | 内容 | 状态 |
|---|---|---|
| P3-RU-01 | 四层优先级 builtin<global<compat<project;project/compat trust 门控;同名 shadow(render.ts collectRules) | ✅ |
| P3-RU-02 | frontmatter name/description/globs/always;** 退化 always;无 frontmatter=always(scan.ts) | ✅ |
| P3-RU-03 | @include 四形态;缺失静默;环重访丢弃;深度 5;include 体在前(scan.ts expandIncludes) | ✅ |
| P3-RU-04 | 预算 40K:内联超限降级最大 always→索引;索引整行尾部丢弃;单文件>4K 只索引;>40K 整体剔除;绝不截中部 | ✅ |
| P3-RU-05 | total function:缺失目录 0 贡献;坏文件静默+尾注 `skipped N invalid`;字节级确定 | ✅ |
| P3-RU-06 | before_agent_start append-only systemPrompt(不动 contextFiles) | ✅ |
| P3-RU-07 | 索引+首触 steer(tool_call 捕获 path→glob 命中→sendMessage steer;每规则每 session 一次;session_start 重置) | ✅ |
| P3-RU-08 | mtime 指纹缓存;stat 计数断言(unchanged turn ≤3 = dir 数) | ✅ |
| P3-RU-09 | /rules 只读输出(名称/scope/globs/预算占用/激活数) | ✅ |
| P3-RU-10 | lib/context-budget.ts 静态切分 + bus `contextBudget` 可选通道(rules session_start 发布;reader 透传) | ✅ |
| P3-RU-11 | 文件布局 index/render/scan/paths/defaults(~700 LOC);paths.ts 的 session 历史挖掘未实现(不在行为规范,见 DEVIATIONS #29) | ✅ |
| P3-RU-12 | v1 无 setEnabled/lint/subscribe(工厂壳接口不变) | ✅ |
| P3-RU-13 | 首查:①input.path 实测确认(read.js schema `path: Type.String` + pm 同款用法);②parallel steer 以 0.85 文档语义实现,真机冒烟归 P3-REL(见 DEVIATIONS #28) | ✅ |
| P3-ME-01 | 磁盘格式 CC 1:1(memory/<slug>.md + MEMORY.md;git-canonical-root;pi 同款 sanitizer) | ✅ |
| P3-ME-02 | reconciler:≤200 行/25KB+WARNING;mtime 短路;坏 frontmatter 排除+skipped 计数 | ✅ |
| P3-ME-03 | policy 注入(自写 POLICY_COMPACT)+ capped 索引 entrypoint | ✅ |
| P3-ME-04 | selectForTurn lexical(阈值 2,≤5 文件×4KB,session 60KB,新鲜度头,不落 session);session_compact 重置 | ✅ |
| P3-ME-05 | 写路径=plain files;guardMemoryWrites secret 拦截器(7 类 pattern);无 memory_write 工具 | ✅ |
| P3-ME-06 | InjectionGate 双探测(静态 npm/settings 扫描+动态 `<memory-policy` 标记);只管注入;结果上 bus memory 通道 | ✅ |
| P3-ME-07 | session_recall 工具(AND 匹配,流式扫,toolResult 不命中,坏行计数,limit≤50,只读) | ✅ |
| P3-ME-08 | /memory-import-claude(不信源索引)+ /memory-import-hermes(§ 拆条+type 启发式);双跑幂等 | ✅ |
| P3-ME-09 | 降级与韧性:notifyOnce、注入 try/catch 永不阻断 turn、空目录友好文案 | ✅ |
| P3-ME-10 | v1 不做 provider seam/双工具/LLM(设计定稿) | ✅ N/A |
| P3-ME 首查 | ①hermes 本机在装(实测 node_modules 命中)→ 静态探测路径真实;②lexical 标定回放 CherryDev 存量 81 文件(见 DEVIATIONS #27) | ✅ |
| P3-PM-01 | modes carve-out(ask-ladder write/edit 分支+promptWithPermissionOptions 漏斗;路径特判);红绿 3 例(免审批/外仍弹/secret 仍拦) | ✅ |

### 测试计数

- `bun run test`:vitest **536 passed**(441 modes + 31 lib + 26 P1 + 5 P2 + 33 P3:rules-render 11 + rules-wiring 6 + memory 12 + carve-out 3 + review-degradation 3 中的 P3 无…… 精确列:11+6+12+3=32 新增) + node--test **312 passed**
- `bun run contracts`:**17 passed**
- `bun run check`:exit 0

### 真机冒烟(P3 可做子集)

lexical 标定回放(真实 CherryDev 存量 81 文件)即本 Phase 真机数据冒烟:强重叠命中目标文件、无关 prompt 零注入。P3-REL-01 完整清单(放规则生效/steer 可见/hermes 双装无双重注入)需发版后用户侧执行。

### 剩余风险

1. lexical 阈值 2 首日偏召回(标定实录:1 prompt 召回 3 弱相关,被 5 文件上限钳制);推翻条件(误报高烧预算)触发时升 3。
2. parallel tool mode 下 steer 送达批次未真机验证(按 0.85 文档实现);P3-REL-01 冒烟项。
3. rules 的 project/compat trust 门控在 wiring 层默认 true(pi 上游有 project_trust 事件门控扩展加载),若 pi 语义变化需跟随。

### 复查结论(2026-09-21,新鲜眼 subagent)

**PASS(修复后)— 达 commit 门槛。** 三命令实测全绿且计数精确对账;modes diff 审计确认 carve-out 仅 18 行、441 测试零改动;契约断言零变化;P3-PM-01 联合红绿为真实双模块链。

- **阻塞发现(已修复)**:①P3-RU-04「绝不截内容中部」红线——收尾 slice 硬截 + 尾注超预算,已改为降级循环核算全部字节(含尾注预留),测试容忍收紧为精确 ≤budget;②调试残留 PROBE9 已删。
- 非阻塞修复(已随本次处理):>4K globs 规则首触永不 steer 且永久标记(steer 改取 collectRules 原文);动态 yield 翻转后 bus 快照不更新(补 publish);extraDirs 静默失效(collectRules filter);contextBudget/memory 通道零断言(补两条);深度 6 专项(红队 #11)补 fixture;60KB 预算耗尽 + session_compact 重置补断言;session_start 探针与 session_recall 的 cwd 口径统一;lastInjectedFiles 只写不读删除;5 条未申报偏差补台账(#32b)+ #31 残留补修(#31b)。
- 遗留:parallel steer 真机冒烟归 P3-REL;lexical 阈值推翻条件记录在案。

## P2 — pi-goal fork + pi-review 整体并入(1.1.0,本次不发)

**状态:实现完成,复查通过(2026-09-21),已 commit(未发版——1.1.0 + CCTUI 1.5.0 留用户)。**

### 交付项与 spec ID 对照

| spec ID | 内容 | 状态 |
|---|---|---|
| P2-GO-01 | fork 入树 extensions/goal/(基线 ec2bcbe = npm 0.6.0 内容);FORK.md 完整(基线 hash/npm 0.6.0 比对/差异清单/跟进策略) | ✅ |
| P2-GO-02 | 75 项随迁全绿断言零改动(计数考证见 DEVIATIONS #20);磁盘布局与 entry 类型不变(CT-08/09 对 core fork 实测绿) | ✅ |
| P2-GO-03 | 白名单:import 包内化(tests 扁平化)、auditor config→lib/settings、questionnaire→showComponentOverlay(bare 等价)、status 槽/widget 不变 | ✅ |
| P2-GO-04 | 命令族 14 + 工具族 8 签名不变(diff 审计:除白名单三文件外与 npm 0.6.0 逐字节一致) | ✅ |
| P2-GO-05 | 共存红绿:test/lib/coexistence.test.ts(双工厂同 pi,context 链式,互不误伤) | ✅ |
| P2-GO-06 | 上游跟进策略入 FORK.md | ✅ |
| P2-REV-01 | review 0.8.6 全量迁入 extensions/review/;165 测试随迁零适配全绿;4 命令 + pi_review_report 工具 + renderer 签名不变 | ✅ |
| P2-REV-02 | peer `pi-subagents >=0.41 <1.0` + peerDependenciesMeta optional | ✅ |
| P2-REV-03 | 降级路径红绿 3 例(test/lib/review-degradation.test.ts):缺工具拒跑+一次性 install hint;有工具放行 | ✅ |
| P2-REV-04 | 8 个 agent .md 随包分发;package.json `pi.subagents.agents` 声明;directive.ts 陈旧产物防御保留(源码未动) | ✅ |
| P2-REV-05 | 磁盘布局不变(CT-09 切 core review 后实测绿) | ✅ |
| P2-REV-06 | review config 读写迁 lib/settings.ts(165 测试兜底)——PLAN §1.4 三类重复中 settings/model-id/picker 收敛(effort 的 fast-mode 落盘按 P0-LB-04 白名单保留自有实现,非收敛对象) | ✅ |
| P2-BUS-01 | bus goal 通道(active/paused/summary,updateUI 挂 publish)+ review 通道(running/done+lastRunAt) | ✅ |
| P2-BUS-02 | 通道红绿(test/lib/bus-channels.test.ts):goal 恢复→active→pause 翻转;review done 经 pi_review_report 真实工具路径;readCoreStatus 类型断言 | ✅ |
| P2-CCTUI | **用户侧**(本次派发不改 CCTUI 仓库;bus 双写保证现版无感) | ⏸ 用户 |
| P2-REL | 发 1.1.0 + CCTUI 1.5.0 + settings 切换:用户侧 | ⏸ 用户 |

### 测试计数

- `bun run test`:vitest **504 passed**(441 modes + 31 lib + 26 P1 + 5 P2 新增)+ node--test **312 passed**(effort 72 + goal 75 + review 165)
- `bun run contracts`:**17 passed**(goal/review 目标已切 core,断言零改动)
- `bun run check`:exit 0(goal 0.6.0 类型漂移已入树修复,P0 白名单机制自动过期撤除)

### 真机冒烟(P2 可做子集)

`pi -e ./extensions/index.ts --no-session --no-tools`:四模块装配加载无自身错误;goal 工具族(get_goal/create_goal/update_goal)注册并使本机旧包冲突弃用(切换期预期形态)。完整冒烟(P2-REL-02:/review 全轮、goal 建目标→widget、共存一晚)需发版切换后执行,用户侧。

### 剩余风险

1. review `/review` 的 bus running 发布仅在命令 handler 内(prepareRun 后),单测未驱动(需 git/PR 环境);由 P2-REL-02 真机冒烟覆盖。
2. goal-auditor 的 0.85 modelRuntime 行为(不再继承主会话 registry)——auditor model 均显式解析,真机 /goal 完成审计时观察。

### 复查结论(2026-09-21,新鲜眼 subagent)

**PASS(修复后)— 达 commit 门槛。** 随迁零改动 diff 审计全部通过:goal fork 对照 npm 0.6.0 tarball 仅白名单三文件不同;review 的 tests/agents/reference 与源包零差异,src 差异逐 hunk 判定为申报内改动;契约断言文件零变化。DEVIATIONS #20-#26 裁定合理。

- **阻塞发现(已修复)**:review running 发布因替换锚缩进不匹配静默未插入,与三处自报不符——已补(index.ts prepareRun 成功后),P2-BUS-01 完整。
- 非阻塞修复(已随本次处理):types/index.d.mts CoreSnapshot.goal 补 paused?: boolean;reader paused 透传显式 false;bus-channels 补 /goal-resume 后 paused:false 断言;DEVIATIONS 补 26b(165 vs 161 考证);.gitignore 补 .pi/;FORK.md 注 docs/README 未随迁。
- P2-GO-05 的真机同屏冒烟半边、P2-CCTUI、P2-REL:用户侧(P2-REL 窗口)。

## P1 — modes + effort 并入 + capability bus 首发(1.0.0,本次不发)

**状态:实现完成,复查通过(2026-09-21),已 commit(未发版——1.0.0+ 留用户)。**

### 交付项与 spec ID 对照

| spec ID | 内容 | 状态 |
|---|---|---|
| P1-PM-01 | pm 2.8.0 全量迁入 extensions/modes/(import 包内化;改动仅白名单+bus 接线) | ✅ |
| P1-PM-02 | 441 vitest 随迁零断言改动全绿 | ✅ |
| P1-PM-03 | 契约套件 modes 目标切 core 模块,CT-01..09 断言零改动持续绿 | ✅ |
| P1-PM-04 | 白名单:①profiles :effort → EffortOwner.setFromProfile;②alt+t → setExplicit("shortcut")+envPin;③settings→lib/settings.ts(config/profiles/permissions-loader)、plan-approval-dialog 底座→lib/overlay.ts | ✅ |
| P1-EF-01 | @mariozechner→@earendil-works 全量替换,peer 提至 >=0.85<1.0;API 面 tsc 为准(漂移适配见 DEVIATIONS) | ✅ |
| P1-EF-02 | effort 迁入;命令/快捷键/flag 保持;picker 底座→lib/overlay.ts;fast-mode 落盘键不变 | ✅ |
| P1-EF-03 | 72 项随迁全绿(spec 写 74,源包基线实测 72),node--test 保持 | ✅ |
| P1-EF-04 | status 槽 pi-effort-thinking/pi-effort-fast 不变(契约套件对 core effort 实测) | ✅ |
| P1-EF-05 | lib/effort-owner.ts 所有权链 ①env>②explicit>③profile>④默认(接口微扩见 DEVIATIONS) | ✅ |
| P1-EF-06 | 红绿 a)–f) 六条 + changed()/共享单测(test/lib/effort-owner.test.ts,12 用例) | ✅ |
| P1-EF-07 | source-scan:extensions/{modes,effort} 零直接 setThinkingLevel 调用(红→绿钉住) | ✅ |
| P1-BUS-01 | __piClaudeCodeCore frozen 纯数据快照 + __piClaudeCodeCoreCmd 写通道(extensions/bus.ts) | ✅ |
| P1-BUS-02 | ./types subpath:纯 .mjs + .d.mts,total reader readCoreStatus(fallback 新 key→legacy→默认) | ✅ |
| P1-BUS-03 | publishCore 唯一发布口,显式 per-channel patch,同批次派生写 legacy | ✅ |
| P1-BUS-04 | version 固定 1、revision 单调、无定时器;presence gate 留在 modes 实现细节 | ✅ |
| P1-BUS-05 | publish 后新 key + 2 个 core 可写 legacy key 同步一致(bus.test.ts) | ✅ |
| P1-BUS-06 | frozen/整体替换/revision 单调/未触碰 channel 引用不变 | ✅ |
| P1-BUS-07 | reader total 矩阵(undefined/{}/v0/v1/v99+garbage)全不 throw(bus-types.test.ts) | ✅ |
| P1-BUS-08 | Cmd unknown → {ok:false,"unknown-command"} 不 throw;dispose 清 core 自有 key(legacy 残留按 CT-03) | ✅ |
| P1-BUS-09 | 写侧(bus.test.ts)与读侧(bus-types.test.ts)文件互不 import,撤除互不阻塞 | ✅ |
| P1-BUS-10 | v1 无订阅字段断言 + v2 onChange 数据字段预案注释(bus.ts/types) | ✅ |

### 测试计数

- `bun run test`:**498 passed**(modes 随迁 441 + lib 31 + effort-owner/bus 新增 26)+ node--test **72 passed**(effort 随迁)
- `bun run contracts`:**17 passed**(modes/effort 目标已切 core 模块,断言零改动)
- `bun run check`:main OK + contracts OK(goal 0.6.0 两行已知漂移白名单)

### 真机冒烟(P1 可做子集)

`pi -e ./extensions/index.ts --no-session --no-tools -p hi`:core 装配(bus+modes+effort)加载无自身错误;flag `--effort/--permission-mode/--model-profile` 与工具 `plan_ready` 均注册,与本机旧包并装时 pi 判定旧包冲突并弃用旧包、core 胜出(切换期预期形态;P1-REL-03 完整清单需发版+切 settings,本次不做,见 OPEN-QUESTIONS)。

### 剩余风险

1. bus effort/goal/review 通道的 P2 填充(goal/review 空骨架已发布)。
2. `setMode`/`setEffort` Cmd kind 的真实处理器未注册(v1 只交付 registry + unknown 契约;待 /core 面板 P4 接 ctx)。
3. effort 的 integration 测试对 0.85 loader 的三处 setup 适配(见 DEVIATIONS #9),上游再变需跟随。

### 复查结论(2026-09-21,新鲜眼 subagent)

**PASS — 达 commit 门槛。** 21 个实现 spec ID:20 PASS + P1-REL 流程项(与 P0-SK-04 同性质,待发布窗口)。要点:

- 三命令实测全绿且计数精确对账(498 = 441+31+26;effort 72;contracts 17)。
- 随迁断言零改动经独立 diff 审计:pm 22 个测试文件**逐字节零差异**;effort 3 文件 diff 逐 hunk 判定全部为 DEVIATIONS #9 申报的 setup 适配,断言行零改。
- 契约测试文件与 P0 commit diff 审计:断言文件实质零改动(disk-layout/env-forwarding 仅 import 随被测对象切换,属 P1-PM-03 本身)。
- DEVIATIONS #8-#18 全部裁定为合理裁量。
- 修复的复查发现:permissions-loader malformed 语义恢复(#19);两处测试注释失真修正。
- 遗留:P1-REL-01..04 待发布窗口执行(发 1.0.0、切 settings、完整冒烟、symlink 核查)。

## P0 — 脚手架 + 契约冻结(0.1.0)

**状态:实现完成,复查通过(2026-09-21),已 commit + 发 0.1.0-next。**

### 交付项与 spec ID 对照

| spec ID | 内容 | 状态 |
|---|---|---|
| P0-SK-01 | git init + package.json(name/pi.extensions/peer 0.85<1.0/devDeps pin 0.85.1) | ✅ |
| P0-SK-02 | extensions/index.ts 空装配(八模块位注释)+ test/contracts/ | ✅ |
| P0-SK-03 | `bun run check`(scripts/check.mjs 双 tsc 门)/ `bun run test`(scripts/run-tests.mjs 统一入口)/ `bun run contracts`(独立 vitest config) | ✅ |
| P0-SK-04 | npm 发 0.1.0 `--tag next` | ⚠️ 被阻:本机 npm 未登录(ENEEDAUTH),记 OPEN-QUESTIONS #1 由用户执行;包体与 publishConfig 就绪 |
| P0-SK-05 | spike① `/types` subpath 布局(npm pack + jiti + tsc 三验证过,见 test/spikes/types-subpath-spike/RESULT.md);spike② 显式 per-channel patch(5 个 @ts-expect-error 编译期证明,见 test/spikes/per-channel-patch.ts) | ✅ |
| P0-LB-01 | lib/settings.ts(readJson 从不 throw / writeJsonAtomic tmp+rename) | ✅ 9 测试 |
| P0-LB-02 | lib/model-id.ts(parseModelId,非法→null 不 throw) | ✅ 15 测试 |
| P0-LB-03 | lib/overlay.ts(showOverlay:custom overlay → select 降级 → headless null) | ✅ 7 测试 |
| P0-LB-04 | lib 单测(等价 + 边界);旧实现零删除(按白名单随 P1/P2 并入时删) | ✅ |
| P0-CT-01..03 | globalThis 契约(capability 形状/CCTUI 在场抑制+双 key/shutdown 残留+poller 停) | ✅ 5 测试 |
| P0-CT-04..06 | env/转发契约(INHERITED_MODE/转发目录约定/pm 不设 PARENT_SESSION) | ✅ 3 测试 |
| P0-CT-07 | status 槽白名单(容忍 effort 槽 undefined 清理写;pm 对 modes 槽的 undefined 写合法) | ✅ 2 测试 |
| P0-CT-08 | appendEntry 类型白名单(modes 经 shift+tab 路径行使;goal/review entry 由 P2 套件行使,此处钉「实例化+session_start 无白名单外类型」) | ✅ 1 测试 |
| P0-CT-09 | 磁盘布局逐一钉住(行为断言为主;pm config 默认路径与 review runs 路径为源码行钉住,原因见 DEVIATIONS) | ✅ 6 测试 |
| P0-CT-10 | test/contracts/README.md 契约→消费方→移除条件表 | ✅ |
| P0-CT-11 | `bun run contracts` 一键,测试名带 spec ID | ✅ |
| P0-CT-12 | test/contracts/fake-host.ts(pm createFakePi 模式扩展:status/widget/workingMessage 记录、env 快照、globalThis 清理、四包实例化) | ✅ |
| P0-CT-13 | (逃生门)本 Phase 无 todo 用例——四包工厂全部真实例化通过 | ✅ N/A |

### 测试计数

- `bun run test`(lib 单测):**31 passed**(settings 9 + model-id 15 + overlay 7)
- `bun run contracts`(契约):**17 passed**(globalthis 5 + env-forwarding 3 + status-entries 3 + disk-layout 6)
- `bun run check`:main OK + contracts OK(goal 0.6.0 两行已知漂移白名单,见 DEVIATIONS #2)

### 真机冒烟

`pi -e ./extensions/index.ts --no-session --no-tools -p hi`:core 空壳加载无错、无命令/工具注册、LLM 正常往返(输出中 SoL-Pi 报错为本机另一已装包在 --no-session 下的已知行为,与 core 无关)。

### 剩余风险

1. goal 0.6.0 ↔ 0.85.1 类型漂移两处(goal-auditor.ts:142/206)——P2 fork 入树后修复并撤 scripts/check.mjs 白名单(自动过期机制会强制提醒)。
2. 契约套件 vitest SSR 的 bare-import 解析经 core/node_modules(0.85.1)而非各源包声明版本——与真机 pi 0.85.1 行为一致,反而是更真实的被测环境;但「源包声明版本(0.72/0.74/0.84)下的行为」不在本套件覆盖内(P1/P2 迁移后统一到 0.85,该差异自然消失)。

### 复查结论(2026-09-21,新鲜眼 subagent)

**PASS — 达 commit 门槛。** 全部 19 个 spec ID 逐项核对:18 PASS + P0-SK-04 PARTIAL(发版为流程待办,复核查毕后执行)。要点:

- 三命令实测全绿;四源包 git status clean(effort 包一个 untracked plan.md 为 Sep 19 真机残留,早于实施,与套件无关);空壳实例化复核 0 注册。
- 契约断言与 pm/goal/effort 源码并排对照,确认为钉住现状的真行为断言,无空转/名不副实。
- DEVIATIONS 7 条全部认定为合理工程裁量,无违反 spec 硬要求。
- 修复的复查发现(2 项,均非阻塞):contracts README 补 PLAN §3.2 第 6 条豁免登记;DEVIATIONS #6 表述修正(fake-host 由 contracts project 而非主 project 的 tsc 覆盖)。
- 遗留提示(不阻塞):package.json `files` 的 `types/` 目录为 P1-BUS-02 预布,当前不存在(npm pack 无害)。

---

## Core/UI 解耦批（DC1–DC5b，2026-09-23）

spec rev2（红队处置版）全 Phase 落地，见 `../CORE-UI-DECOUPLE-PLAN.md` §11 偏离记录。十三次 commit（core 9 + cctui 4）：

- **DC1** `03053be` / cctui `818e168`：MODE_META 呈现素材过 bus 快照 + legacy 投影，cctui 删本地表只留 paint。
- **DC2** `6c1bf17`：`effort/ui/`（status 槽/loader/picker）+ UiAdapter interface 冻结（`ui/base.ts`）。
- **DC3** `ede4a07`：`modes/ui/` 四件（meta/footer/plan-widget/confirm + dialog git mv）+ `ui/notify.ts` 尾队列（cap 20、单调 id、无 ACK）+ modes 26 notify。
- **DC4a** `3a1ef29`：goal 36 notify 接队列 + `goal.widget` 快照字段。
- **DC4b** `89c04ed` / `d1d425d`：goal 状态机 5 例行为测试（FakeHost + 磁盘 fixture，经 bus 频道断言——goal.ts 主文件首次有测试）+ widget 投影完备化 + 呈现接线半边物理搬移 `goal/ui.ts`（闭包状态参数化为 6 getter，状态机测试零改动全过=搬移安全网）。
- **DC5** `e3558f6` / cctui `fc8a963`：bus v2 `onChange` DATA field（订阅点即数据）+ publish always-full + `__pmWorkingStats` 写入侧存活键门控（P0-CT-02 negative 在新语义下保持）+ `ui/fallback.ts` 持有 working-message 写权（§4.3 丙案：写入点让路、轮询自愈）+ cctui `readPmStatus` 切快照本体。
- **DC5b** `6db4ae2` + `fde5305` / cctui `1f8a5ee`：fallback adapter 经 onChange 消费尾队列（首个 v2 真实消费者）；cctui 声明 `notificationsConsumer` 能力并自消费（attach 快进 + 帧路径幂等重试）；core 直写收敛为旧 cctui 兜底 leg——新/旧/无 cctui 三组合每条消息恰好显示一次。

### 测试计数（终态）

- vitest **591** + node --test **324**（79+80+165）+ contracts **17**；cctui **72**；tsc 双仓零错；每批 TUI 冒烟通过。
- 新测试面：尾队列合同 6 + fallback adapter 8 + goal 状态机 5 + cctui 消费者 3 + bus v2 契约更新（14）。

### 剩余（版本门控，非实施项）

1. notify 直写 leg 的删除：旧 cctui 装机清零时。
2. `deriveLegacy` 撤除：cctui ≥1.5.0 且装机率到位（contracts/README.md 准则）。
3. 命令区交互类触点（select/editor）按 spec §3 呈现/交互分治有意留在逻辑侧。

---

## memory v2 批（V2-M1/M-C/M-A，2026-09-24）—— 全量替代 pi-hermes-memory

spec `../specs/design/DESIGN-MEMORY-V2.md`，报告 `../MEMORY-V2-REPORT.md`（替代矩阵/冒烟脚本/卸载清单在报告）。四阶段全落地，**未 commit**（等用户真机冒烟）：

- **P1 存储+写入（MV2-S）**：用户层 `~/.pi/agent/memory/`（同款 per-file + 同一 reconciler）；注入=用户索引(≤8K 含 pinned 常驻段)+项目索引吃 25K 车道余量；selection 池合并两层；guard 双目录；modes carve-out 换 `isMemoryWritePath`（DEVIATIONS #67）；`pinned: true` frontmatter 吸收 STANDING 语义（≤5 文件/2KB，超限整丢不截断）。
- **P2 整合（MV2-C）**：`store.ts` ops engine（preflight 全量校验→批原子落盘，单文件 tmp+rename；mkdir 锁 TTL 10min）；`memory_consolidate` 工具（必须收缩不变量，原生渲染，reject 即 throw）；directive+triggerTurn（followUp）；turn_end 自动触发（索引截断 WARNING/条目>200，会话 ≤2 次、10-turn 间隔、tool_result/agent_settled 清 in-flight）；`/memory-consolidate` 兜底命令。
- **P3 自动维护（MV2-A）**：`llm.ts` side-channel `completeSimple()`（auth 轮换重试一次/60s 超时/严格 JSON ops 提取——schema 仅 prose 防思维链复述误解析）；纠正检测（EN 强/弱/负 + CJK 补齐——hermes 仅英文，对本机用户实质改进；1/3 turns 节流）；review（≥10 turns 或 ≥15 tool calls，≥3 user turns 预热，fire-and-forget）；flush（before_compact 60s 跟 signal + shutdown≠reload 10s）；settings 两旋钮（`memory.automation`/`memory.model`）；整合指令 turn 不计入捕获计数；yielded 时全部静默。
- **P4 迁移+收敛（MV2-M）**：§ 切分修复（v1 `/^§ /m` 与真实数据不匹配）+ 全量迁移（USER.md→用户层、全局 MEMORY.md 按 project64 路由、failures.md→feedback 带类别前缀、projects-memory 项目匹配 endsWith 规则、跨源去重、created 保留）；`/memory` 诊断升级（两层占用+automation/consolidation/lastError+hermes 提示）；命令面=2 稳态+2 一次性迁移。

### 测试计数（终态）

- vitest **662**（+72：storage 12 + consolidate 19 + automation 28 + migration 12 + 既有回归）；既有 memory/carveout 用例零改动全绿；tsc 双 project 零错。
- 真实数据实弹：临时 HOME 拷贝跑 `importHermesFull`（Pi-Extension 身份）→ 39 条全量路由正确、幂等、去重生效。

### 剩余（用户门控）

1. 真机冒烟（报告 §7 脚本）→ 卸载 hermes（packages 移除 + 数据目录归档，清单在报告 §7）。
2. commit 拆分建议：P1+P2+P3+P4 各一或两批（`memory v2` 主题）。
3. 冒烟后观察项：side-channel parse_error 率（高则按 spec §10a 降频/改 directive 形态）、CJK 纠正误报率（高则收紧强模式）。

## 架构优化 8-batch（2026-10-02 起，方案 v2 定稿 + 2 轮对抗审查）

> 来源：improve-codebase-architecture 走查（3 并行 reviewer → 9 候选 → HTML 报告）；方案 v1→v2 经 2 轮 glm-5.3-flash 对抗审查定稿（Round1 22 findings 全处置、Round2 verdict 定稿可执行 + 4 条 P2 勘误随批更正）。

- **B1（C1 MCP-shape 谓词下沉）✅ commit 2a8da74**：`lib/mcp-shape.ts` 纯底座（5 分支 + env 解析）；family.ts 组合（authority 不变）；plan gate 消费同一底座 —— 4 个泄漏形态（全单下划线/proxy/direct-named/裸 mcp_*）从放行变拒绝；4 条 shape pin + p4-families 回归绿；AGENTS.md 不变量 4 精确化 + web-gov 注释 + DEVIATIONS #72 + CHANGELOG。三绿。
- **B2（C8 quick wins）✅ commit 88d63b9**：INDEX_MAX_BYTES 派生权威常量（MEMORY_INDEX_MAX）；POLICY_MARKER 常量化（policy↔yield 单侧改名编译期红）；slugify 去重（memdir 唯一实现）；core-economy 收编 readJson（语义保持：missing 静默/malformed+empty+non-object warn、字段归一留 caller、setCoreEconomyPath seam 保留）；ledger.ts header 正名（write-only 审计，非 sentinel 数据源）；FORK.md 白名单补 ui.ts+questionnaire-layout.ts（DC4b）；selection↔session-recall tokenizer 分工互注；contracts README MemoryPatch 附注 P1-BUS-05（零消费方不独立登记）。三绿。
- **B3（C4 goal kind 化 + 死代码）✅ commit 66fa7d9**：GoalStateEntry 加可选 kind（5 产生点标注，version 不 bump）；renderGoalResult kind 优先分派 + legacy prefix 回退（孤儿 prefix 留回放）；删 evaluateDraftingToolGate/ToolGateDecision（no-op + 绿测试假信心）；goal.ts 内联谓词改调 shouldQueueContinuation（B7 step1 搬家时曾回滚为内联，终审 F1 修复：goal-continuation.ts 消费 policy 谓词、goal.ts 死 import 删除）；三单例入 factory closure；renderGoalResult 导出 + 3 条渲染 pin。三绿。
- **B4（C6 pi-compat 注入+degrade 收拢）✅ commit 42b5c81**：probePiCompat 未提供探针不再报 problem（obs 纯 version 探测无噪音）；mutationQueue 纯诊断化（FUS-03 死锁实证，移出 problems）；degradeEconomyModule 共享降级尾巴（纯函数收回调）；ActionFusionOptions.version 注入 + assembly economy 块穿线（首个生产性 options）；obs hostExports 同语义；两条自禁用回归 pin（0.85→零注册+真 bus footer）+ pi-compat 3 新用例。三绿。
- **B5（C2 obs 纯投影）✅ commit bf17a70**：projection.ts 纯投影步骤（store/appendLedger 两端口 + outcome 携带 failOpenReasons/sentinelWarning/counters）；handler 退 thin adapter；sentinel flags 移入 ProjectionState、noSessionWarned 留 adapter 闭包（module-global 状态清零；终审建议的台账补句）；invariant 9 显式 pin（非候选引用透传 + 替换项仅 content 变）；6 条直驱 node:test（原需 ~286 行 FakeHost）；sentinel 触发路径勘误（ledger 抛，非 store 抛——store 抛时 eligible 不计数）。CON-03/04 零改动全绿。三绿。
- **B6（C7 fusion outcome 结构化）✅ commit a22e471**：executeMutationThenRun 在合并 details 上盖 thenRun:succeeded（既有 details 保留）；两处 substring 嗅探改读字段（THEN_RUN_SUCCEEDED 文本逐字不动，FUS-04）；runFused 单点收拢编排+计数，edit/write 注册块缩至差异项；resolveToolPath+normalizeToolPath 搬 tool-path.ts；fused-count.test.ts 经真注册 write 工具端到端 pin 计数（tmpdir+cat，bus fusedCount 恰好一次）。三绿。
- **B7（C3 goal monolith 拆分）✅ 分步 3 commits，验收缩水已记 DEVIATIONS #73**：step1 continuation loop → goal-continuation.ts（7 直测）；step2 completion-audit flow → goal-audit-flow.ts（auditor 可注入，3 直测）；step3 pendingGoalAchievement → audit 域 slot。statemachine 全程零改动全过。FORK.md P2-GO-06 改写为结构性 fork 自持。状态机核心（persist/setGoal/池/记账）+ confirmation 粘合仍在 goal.ts——thin adapter 终态未达，终审复核。
- **B8（C5 memory RecallSession）✅ commit 8d0e189**：recall-session.ts 吃掉四个闭包绑定（MR-01..09+AD1 全部不变量单点，7 条 vitest 直测）；context handler 退 wiring（MR-03 快照提取+两层扫描+投影）；memory.test.ts FakeHost 回归零改动 36/36；/memory 渲染移 diagnostics.ts（纯函数，预算 cap 引权威）。三绿。
- **C9（fail-open seam）：跳过（2026-10-02 决定）**。理由：(a) B8 抽走 recall 后 memory/index.ts hook body 只剩 wiring 胶水，各 catch 降级值语义各异（undefined / {systemPrompt} / {messages}），adapter 参数化不减少理解面；(b) invariant 8「注入永不阻塞 turn」已由 memory.test.ts FakeHost fail-open 用例端到端钉住；(c) R1 审查判定 deletion test 弱（Speculative）。

### 终审（2 轮对抗，2026-10-02，glm-5.3-flash read-only）：通过 ✅

- Round1「有条件通过」：F1 major（B7 step1 搬家回滚了 B3 谓词收编——goal-continuation.ts 内联两份 active+autoContinue 谓词 vs 头注释宣称 policy 单实现，无行为 bug 但声明失实）+ F2 minor（docs/en/zh 模块表缺 tool-path.ts）+ F3 minor（selfCheck 双调用残留）→ 全部修复（commit f739978）。
- Round2 判定：四项修复闭合、谓词替换行为恒等、无新问题，verdict **通过**。
- Residual risks 由主会话闭合：三绿复跑（check OK / vitest 720 / contracts 25）；git diff --stat 证实 goal-statemachine.test.ts / test/lib/memory.test.ts / pi-host-semantics.test.ts 整批（12 commits）零改动；legacy 白名单 git show 与 pre-B3 逐字等价。
- 设计维度判定：mcp-shape / projection / recall-session / goal-continuation 真加深（deletion test 全过）；goal-audit-flow 诚实搬家+seam（auditor 注入 + emit seam）；diagnostics 合适的浅 formatter——无「搬家不加深」失败案例。
- 全批终态：12 commits（2a8da74^..HEAD），方案 v2 定稿 2 轮 + 终审 2 轮对抗，全部 glm-5.3-flash。

### Esc 劫持修复（用户报告 bug，2026-10-02，goal 批后独立修复）

- **现象**：goal 活跃 + agent 卡住（如 update_goal audit 挂起）时按 Esc 无法打断模型——Esc 被 goal 的 Esc-to-pause 绑定吃掉。
- **根因**（证据链：goal/ui.ts:149 → pi-tui tui.js:681-698）：onTerminalInput listener 同步执行完整 pauseActiveGoal 业务流（写盘/UI 更新），在 TUI 输入分发循环内造成副作用链断裂 → focusedComponent（打断处理）永远收不到 Esc。onTerminalInput 是观察通道，被当成了按键处理通道。
- **修法**：三重守卫——busy agent 时 Esc 不认领（打断优先，probe 失败按 busy）；pause 分发移 queueMicrotask + try/catch（listener 零副作用）；仅 idle 时保留 Esc-pause 便利绑定。goal-ui-escape.test.ts 5 条直测 pin（busy 放行 / idle 异步分发 / pause 抛错不炸输入链 / 非 Esc 键忽略 / headless 零订阅）。三绿。

## bg-shell 模块批（BG，2026-10-18）—— vendor pi-bg-bash + CC-parity 命名

- **BG-D1** vendor `gvanderclay/pi-bg-bash` v0.2.1（MIT）13 文件至 `extensions/bg-shell/`，attribution 逐文件头保留；装配线位于 mcp-gov 之后、economy 之前（不碰 projection 顺序，ASM-01 不受影响）。
- **BG-P1** log 根迁至 `~/.pi/agent/cc-core/logs/bg-shell/<sessionId>/`（cc-core 统一 logs 根第一块）；marker/env/symbol/customType 全量换 `CC_BG_*`/`CC_CORE_BG_*` 命名空间。
- **BG-D3** 工具面 CC-parity：`TaskOutput`（增量读 + latest/filter）/`TaskStop`（进程组 TERM→KILL）/`TaskList`；命令 `/tasks` 三态降级（TUI 面板 → RPC select → 无 UI 文本）；`ctrl+shift+b` 前台转后台、120s 自动 promote、`waitFor` 语义原样保留。
- **测试** 上游 10 套件 node:test 全量移植（270 tests，framework-follows-origin），适配 HOME 注入（原 XDG_STATE_HOME）与新命名；`run-tests.mjs` 收录 `extensions/bg-shell/tests`。
- **契约** `BG-DISK-01`（logs 布局）+ `BG-MSG-02`（completion customType `cc-core-bg-shell`）先登记 `test/contracts/README.md` 再落测试。
- **三门禁** check 0 / 全量 0 fail（含 bg-shell 270）/ contracts 46 pass + 3 todo。

## Smart Compaction W0（SC，2026-11-09）—— 契约 + 宿主保真 + 阻断性用例 + spike 回填

- **契约先行**：SC-HOST-01…10 / SC-ENT-01 / SC-SUM-01 / SC-CFG-01 / SC-ENV-01 全量登记 `test/contracts/README.md`（INV-10/AGENTS 不变量 6），宿主事实测试随后落地。
- **宿主保真脚手架** `test/contracts/support/compaction-host.ts`（H16 配方）：fauxProvider + ModelRuntime.registerNativeProvider + createAgentSession + SessionManager.inMemory + 仅测试深导入 loadExtensionFromFactory；事件全录探针（S1⑦ 对账触发集观测用）。
- **契约测试**：H1/H3/H5/H6/H7/H8/H12–H15 全部钉住（`compaction-{support,boundary,native,recovery,summarizer}.test.ts`）；探测不可行者零新增 todo（既有 4 todo 不变）。
- **BLK-1…5**：基线全部落地且绿（含 BLK-2 a/b/c、BLK-4 四格矩阵、瞬时重试重入）；保护断言 7 条以 `it.fails` 钉在 `compaction-protection.test.ts`（W3/W4 落地后逐条翻绿）。
- **S1–S5 回填 spec**：§4.3 结论表（S1 通过→turn_end 落盘成立，降级路径未触发；S2 差分逐项相等；S3 端点合规留待证据；S4 通过；S5 行为表入 §5.9a）+ 夹具层 5 条新宿主事实。
- **S1⑦ 修正**：run 末提交后第一个可见事件 = `agent_end`（冒烟脚本未订阅所致的记录偏差，§5.2 触发集已覆盖，无需改需求）。
- **三门禁**：check 0 错；unit 276 pass；contracts 90 pass + 4 todo（既有）。

## Smart Compaction W1（SC，2026-11-09）—— 纯函数核心

- **types.ts 首提交**（§6 W1 行要求）：ControllerMode / BoundaryClass / CutSelection / CutpointResult / §5.2 状态机词汇（ControllerPhase+refused、DiscardReason V1–V10+lost 族、CycleOutcome）/ SUM-04·09 校验形状 / PrecomputedSnapshot（INV-5 载荷）。
- **policy.ts**：POL-01 有效阈值（缺输入→null 不抛）、POL-04 null 压力不推进、POL-06/08 resolveMode（版本门 > 原生 disabled→shadow > 配置）、POL-07 applyPointSafe（stopReason∈{stop,toolUse}+无待恢复；length 归 completed 不充分）、POL-09 jointFeasibility（keep+S+G≤q·T，S 自适应 1.2×上次摘要，neededTn 给 /compaction status）、POL-10 estimatePost（合成 compactionSummary 消息口径、overhead 校准 clamp[0,0.3·window]、null usage→unknownOverheadTokens）、POL-03 evaluate 全状态机（总函数，cooldown/gap 递减、单飞、proposed 不可再提议、infeasible-window 恢复即评估）。
- **cutpoint.ts**：容量优先（tailMax=q·T−S−G 下界 keep，窗口空→infeasible 不放宽）；合法性复刻宿主 isCutPointMessage（永不 toolResult/压缩条目/上次边界前）；打分类权重−λ·|tail−nativeTail|/slack，同权取近原生，再同取旧；无候选→原生等价回退；CUT-06 实测 1 万条目 ≈3ms。signals/generic.ts：user/plain-turn/tool-turn/idle-gap 四信号 0/1 触发 + safeSignalWeight（抛错→0，CUT-07）+ W7/W8 注入口。
- **validate.ts**：SUM-04 双层闸（逐子调用 ①stopReason②叙事下限③reasoning-only④无 toolCall；装配后 ⑤叙事+双标题⑥总长⑦非纯文件清单⑧split 分隔段⑨调用集匹配），门 id 稳定供 BLK-4 钉；SUM-09 classifySubCall 钉 `<conversation>`/`# Conversation` 文案形态。
- **settings.ts**：ST-02 全键集+附录 C 默认值；POL-02 整组校验（出现键非法或合并后违反序→整组回退+一条 warn，缺失键继承默认）；ST-03 PI_CORE_COMPACTION=off|shadow|on 优先于文件，非法值忽略+warn。
- **测试**（node:test，`extensions/compaction/tests/` 已登记 nodeTestDirs）：policy 12 例（状态机全边表驱动）、cutpoint 8 例（CUT-01/08 各 2000 种子属性测试）、validate 9 例（E3 970 字符形态、BLK-4 三态）、settings 6 例；helpers.ts 合成夹具（INV-7）。
- **三门禁**：check 双 project 0 错；unit 全绿（含新增 compaction 套件）；contracts 90+4 todo 不变。

## Smart Compaction W5（SC，2026-11-09）—— seam 与订阅方

- **lib/compaction-seam.ts**（SM-01）：自包含同步 seam——`registerCompactionSubscriber({before,after})` / `notifyBefore`（提议意图，无 entryId）/ `notifyAfter`（对账确认提交，按 entryId 去重恰一次）；逐回调 try/catch 隔离；lib 零 import。
- **三订阅方函数抽取 + seam 订阅**（§5.9a 行为表落地）：goal（before=usage-accounted+accountProgress；after=persist+beginAccounting+reminder 武装+queueContinuation——**midRun 跳过 queueContinuation（SM-03）**）；modes（after=invalidate+bypass 提醒+persistState，无 before）；memory（before=stageUnextractedTail("boundary-draft")，同 sessionId 队列合并天然幂等）。原生路径行为字节级不变（SM-05：三门全绿、既有期望零改动）。
- **每模块单活订阅防护**：factory/setupAutomation 重跑时先 unregister 再注册（防 stale 闭包堆叠）；goal/memory 的 seam ctx 在 session_start 捕获（draft 提交无事件 ctx，H3）。
- **测试** `test/lib/compaction-seam.test.ts`（vitest，12 例）：SM-01/02 机械层 + 真实 factory（goal/modes/memory × FakeHost）{已提交, 提议丢失, 原生}——原生路径 seam 零调用、committed 恰一次、lost 仅 before、midRun 无续跑、memory 双路 staging 合并为一条。
- **三门禁**：check 0 错；unit 79 文件 1159 pass（+12）；contracts 90+4 todo 不变。

## Smart Compaction W3（SC，2026-11-09）—— 摘要与提议（单元层）

- **preparation.ts**（SUM-01/02）：buildPreparation 镜像 pi prepareCompaction——投影（含 context_edit 后）切片/previousSummary=叙事部分/fileOps 复刻（assistant toolCall + toolResult nestedCalls + 前次 pi 生成压缩的 details 播种，fromHook 的不播种）；tokensBefore 用投影消息估算（estimateProjectedContextTokens 非公开，H1）。差分测试对拍 dist 内部 oracle（仅测试深导入）。
- **summarizer.ts**（SUM-03/05/06/07/08）：compact() 经 streamFn 包装器——SUM-09 提示形态分类、options 注入 maxTokens/去 reasoning、同逻辑调用重试重入折叠取末次（SUM-03③）、SUM-04 双层校验失败→硬化指令重试一次→refused（SUM-05）；默认传输 completeSimple（与 compact 缺省路径同源）；SUM-06 模型解析（provider/id→registry→窗口预检→回退会话模型+遥测）；SUM-07 abort 先检/穿透不抛。
- **apply.ts**（APP-01/02/06/07/08）：runPrechecks V1–V10 总函数（V10=HOLD 快照保活，其余首失败丢弃+原因码）；buildDraft（nonce/origin=precompute/ccCore v1）；mergeDraftEntries 只追加（H5(a)）；reconcile 自叶扫 ≤reconcileScanMax 命中 nonce→committed（带真实 entryId+V4' 冲突编辑计数），未中→lost(overridden/branch-changed)。
- **state.ts**（ST-01/ST-05/INV-5）：SessionRuntime 组合 policy.evaluate 与效应——快照仅在 committed/lost 消耗、notifyBefore=意图/notifyAfter=仅确认提交、ST-01 遥测（v:1 字段集冻结，emit fail-open）、conflict-edit 累计→shadow 降级、SUM-07 陈旧 generation 丢弃、session-reset 重置。
- **测试**：39 例（preparation 4 差分含 context_edit 夹具、summarizer 8 脚本化传输、apply 16 全门矩阵+对账矩阵、state 11 生命周期）。
- **BLK-1/2/4 翻绿说明**：保护断言（it.fails）需经 `extensions/compaction/index.ts` 加载完整控制器——属 W4 装配件；W3 单元层已覆盖其断言的行为面，翻绿随 W4 提交。
- **三门禁**：check 0 错；unit 79 文件全绿（compaction 套件 39 新例）；contracts 90+4 todo 不变。

## Smart Compaction W6（SC，2026-11-09）—— 台账核心

- **lib/context-budget.ts**：`COMPACTION_LEDGER_MAX = 12_000`（INV-8；与 recall 车道同款——不进已发布 CONTEXT_BUDGET 对象）。
- **ledger/types.ts**：Tier A/B 形状（OpenIdentity/BgItem/VerificationData/FlowLedgerState——W7 填充）、LedgerProviders 注入口（LED-07）、LedgerDegradation 计数。
- **ledger/directives.ts**（LED-02/02b）：分类 standing/normal/flow-dispatch（保守 standing 匹配宁多勿少；派单指针不算人类指令）；预算阶梯——oldest normal 先折叠（首 120 字符+[#entryId @time] 指针）→ 纯指针，standing 最后；≥maxDirectiveLines → `+K older…` 计数行；LED-02b 跨轮携带（指针行不消失，未知版本块静默丢弃）。阶梯 fits 计算按渲染后长度（含折叠态）。
- **ledger/goal.ts**（LED-03）：直接复用 goal 模块 buildCompactionSummary（无第二格式化器）；自检 status 用渲染口径 statusLabel（active+autoContinue→running）。
- **ledger/verification.ts + files.ts + bg.ts**（LED-04）：会话扫描（确定性、同步、零进程派生）——最后测试命令+判定（toolResult output 口径）、git commit 主题、文件活动清单；在途 bg/subagent/flow-watch 一行一项（完成即从 provider 消失）。
- **ledger/assemble.ts**（LED-01/06/07/08）：apply 时装配 `<cc-core-ledger v="1">`；LED-01 六级降级阶梯（①Closed 计数化 ②Verification 只留最后测试 ③Directives 强制折叠 ④Background 裸行 ⑤Open 描述字段钳制（身份字段永不钳）⑥maxOpenItems 溢出→外部指针）；provider 独立 try/catch（抛错→unavailable）；LED-08 自检（Tier A id+status、Tier B 逐字或指针可检索，缺失→不提议）；LED-06 叙述头双措辞（board 可信/仅哨兵）。
- **测试** `tests/ledger.test.ts` 11 例：分类/阶梯/跨轮 3 轮/goal 复用/扫描/隔离/自检（含破坏路径：空 entryId 折叠后既非逐字也无指针→ok:false）/INV-8 上界。
- **三门禁**：check 0 错；unit 全绿（compaction 套件累计 50 例）；contracts 90+4 todo。

## Smart Compaction W2（SC，2026-11-09）—— 回放与校准

- **scripts/compaction-replay.mjs**（tsx 运行，TS 模块直import 真 policy/cutpoint）：语料解析（usage 口径 tokens、压缩事件=E1 阻塞代理）→ 逐会话模拟（真 evaluate 全状态机：compute-ok/propose/reconcile 都走 policy；提交后按压缩量折减有效上下文防"跑步机"；lastCommittedAt 独立于 snapshot 存活）；五方案（固定比例/固定提前量 25k·50k·75k/速率自适应）；M1-M10 聚合输出（INV-7 只出聚合）；--self-check + 合成夹具（test/fixtures/compaction/synthetic/）。切点视图按会话 chars/4→usage 校准因子缩放（中位 ≈3.0，即 POL-10 overhead 的回放侧等价物）。
- **本机全量回放**（1166 jsonl，11 会话可推导阈值，23 次阈值事件）：M1=0.52（12/23，**校准目标 0.90 未达**：8 次来自单个小窗口会话 T_n≈45.7K 属 POL-09 设计内不可行 R15，3 次未归因——中位数 T_n 代理下为临界失误，与估算误差相容但未证实，见 2026-11-11 上线前审查节）；M3b=1.0、V8b=1.0；M6 原生阻塞 p50 103s/p90 171s（吻合 E1）；M7 10/11 可行；M9 增量 p99 6.5K、max 26.6K、>5K 占 1.9%；M10 固定比例 0.18、固定提前量 0.00、**朴素自适应 0.51+V8b 0.50（严格更差——自适应必须与 POL-09 联合求解的实证）**。O1/O2 对比入 docs；**默认值不变**（O2 待用户拍板）。第二台机器语料=待证据项。
- **docs/{en,zh}/compaction.md**：双语校准记录（机制摘要+指标表+归因+结论）。
- **测试** `test/lib/compaction-replay.test.ts` 9 例（提取/阈值/延迟模型/模拟/聚合/自检/INV-7 源码检查）。
- **三门禁**：check 0 错；unit 80 文件全绿；contracts 90+4 todo。

## Smart Compaction W4（SC，2026-11-09）—— 兜底腿与装配（BLK 全绿）

- **fallback.ts**（FB-01..08）：decideFallback 纯函数矩阵（manual 带指令→原生/无指令可用快照→供稿；threshold/overflow ①快照②等待③同步重生成④交回）；hardFitLimitFor 按 reason 用 overflowFitRatio（更严，INV-12）；FB-04 供稿形状（origin=native-backfill）；FB-08 auditNativeSummary（⑤–⑦，只审计不拦截）；FB-06 无 cancel 返回路径（源码扫描钉住）。
- **index.ts**（装配）：POL-08 版本门（<1.5.0 强制 off）> POL-06（原生 disabled→shadow）> 配置；session_start 重读设置（agentDir 由 sessionDir 推导）+ 重置；apply 点 turn_end/agent_before_settle——先评 start-computing（isApplyPoint:false），tryPropose 内做唯一 propose 迁移（修双重推进 bug）；对账触发集 8 事件（agent_settled 清 POL-07② 恢复标志）；后台计算单 promise 链（inFlight 随 generation 释放——修永不释放 bug；registry transport=modelRegistry.complete，与宿主同源）；提议路径全同步（ledger apply 时重生成+自检→V1–V10→notifyBefore→draft nonce→追加返回）；lost(overridden) 快照存活复提议（按 BLK-2(a) 执行规范，与 §5.2 字面相反——已注明）；fallback 等待=Promise.race 单次 deadline 定时器（INV-2 例外）；/compaction 命令（status/mode，无 UI 不抛）。
- **extensions/index.ts**：装配行 +compactionController（memory 之后、ccPanels/economy 之前，ST-06）。
- **脚手架增强**：磁盘 SessionManager（continueRecent 到 agentDir/sessions——jsonl 真落盘+agentDir 可推导）；controllerSettings/postFactories 装载位（H5 后序 handler 位）；pi 侧 compaction 覆盖持久化到 agentDir settings.json（新 SettingsManager 读盘可见）。
- **BLK-1…5 保护断言全部翻绿（7/7）**：真实 AgentSession+faux 端到端——POL-07 拒提议保恢复（FB 供稿腿按 spec 合法供给）、覆盖→lost→快照存活→clean 边界提交恰一次（seam after 带真实 entryId）、V4' 冲突编辑审计计数（真实 message 目标+替换式编辑——删除式会 void 整个 boundary 提交，发现宿主 appendContextEdit 抛错即中断后续 drafts）、V8a 双路径拒写、SUM-04 拒空前缀、FB-08 原生空摘要审计遥测。
- **测试**：fallback.test.ts 5 例（node:test）+ compaction-wiring.test.ts 5 例（vitest 源码扫描：ST-06 顺序/INV-2 定时器/INV-3 thinking/FB-06 cancel/APP-04③ core 内 draft 独占）。
- **三门禁**：check 0 错；unit 81 文件全绿；contracts 90+4 todo + 保护 7/7。

## Smart Compaction W7+W8（SC，2026-11-09）—— rex-flow 台账与长程信号

- **ledger/rex-flow.ts**（LED-05/05b/05c、INV-6）：只读 fail-open（不写 ~/.rex-flow、不 import rex-flow、2 MiB 上限、损坏/缺失→原因码）；发现三来源（配置 boardPath / 会话用过的 --board·dispatch·evidence 路径 / ~/.rex-flow/projects 枚举 + 旧布局 ~/rex-flow/boards）；**关联两步**——(a) 显式来源即信任，(b) board.deploy.repo === cwd git origin 且 ≥1 run id 被会话观察（哨兵/--run/上轮台账块）——"全机唯一活跃 board"不构成关联（R1-6），串项目诱饵 board 永不进台账；run 级过滤：仅观察到的 run 给全量行（id/objective≤120/stage/spec/tasks 含 branch·tab·rework/open gates/最近哨兵≤12），已闭环一行 ≤8 条+溢出指针，未观察开放 run 只计数；哨兵解析（===FLOW-REPORT===/run-done/--board/dispatch 路径）；previousLedgerRunIds 跨轮携带。
- **signals/rex-flow.ts**（LED-05c/CUT-04）：run-closed——run-done 哨兵后第一条无 toolCall assistant 之后的边界（最高权重 100），后续 plain assistant 不重复触发。
- **signals/long-task.ts**（W8）：goal-step（goal 生命周期 custom 条目/goal 文本标记，90）、git-commit（assistant 回合含 git commit 调用，60）、verified（测试命令 toolResult 退出 0/通过标记，55）——全纯函数，CUT-07 隔离。
- **index.ts 接线**：flow provider 注入 ledger（LED-06 叙述头随 board 关联切换措辞）；W7/W8 四信号加入 compute 的 selectCut。
- **夹具**（test/fixtures/compaction/rex-flow/，INV-7 合成）：三布局（--sanitized-- / 按 ws_root 命名 / 旧 boards）+ 串项目诱饵 + 2 MiB 超限 board + git origin cwd 临时仓。
- **测试** rex-flow.test.ts 12 例：三布局发现/诱饵排除/关联 (a)(b) 各例/未关联与超限原因码/哨兵提取/跨轮 run id/run-closed 触发与不重复/CUT-04 run-closed 胜选/W8 三信号（含 verified 失败不触发）。
- **三门禁**：check 0 错；unit 81 文件全绿；contracts 90+4 todo、BLK 7/7 保持。

## Smart Compaction W9（SC，2026-11-09）—— 真机验收与收口

- **真机已验**（真实 pi 1.5.0 `--print` 沙盒：临时 HOME + 本地扩展仓 + 用户 CPA 模型 glm/glm-5.3-flash）：①扩展整套（14 模块）在真实 pi 进程加载无错；②控制器真实运行——预压在 P≥preRatio 启动，POL-09/切点/准备管道在真实投影上执行并因"无可摘要区"正确 refused，ST-01 遥测（cc-core-compaction）落进真实会话 jsonl；③`PI_CORE_COMPACTION=off` 第二次运行零新增痕迹（H-SC-5 前半）。**--print 单发不触发轮界自压缩（模式限制）→ 兜底供稿腿真机路径未及**。
- **待证据项**（DEVIATIONS SC-3，含恢复条件）：H-SC-1（TUI 摘要行/无 spinner + 完整多轮提交）、H-SC-2（/resume）、H-SC-3（交互式阈值+供稿真机）、H-SC-4（/compact 手动）、H-SC-6（摘要模型故障链）、H-SC-7（真实 rex-flow run）、第二台机器回放语料、S3 端点合规。
- **默认 mode 决策**：M1=0.52<0.90 → 按 §7.3 门槛规则**临时 shadow 发布**（DEVIATIONS SC-1，恢复条件：M1 达标或用户 O2 拍板；一行改动回 on）。
- **金丝雀 +3**（SC-HOST-03/H3/H12——draft 落盘无 session_compact、entries 替换语义、length 恢复谓词 hazard 双向钉住），5/5 绿。
- **文档收口**：AGENTS.md/AGENTS.zh.md（14 模块、布局、PI_CORE_COMPACTION、core-compaction.json 磁盘行）、docs/{en,zh}/architecture.md（twelve/十二→fourteen/十四）、CHANGELOG（未发布条目）、DEVIATIONS（SC-1..4）、spec/README.md、spec 状态行+附录 C mode 行回填。
- **三门禁**：check 0 错；unit 81 文件全绿（compaction 套件累计 98 例）；contracts 90+4 todo、BLK 7/7；金丝雀 5/5。

## Smart Compaction 跨机回放补证（2026-11-10）

- **第二台机器语料已补**：Air 只读取得 367 个 JSONL（391 052 581 bytes），12 个文件具可推导阈值；0 坏 JSONL 行。1 个活跃文件补拉后仍增长，快照比远端最终统计少 3 141 bytes，非原子快照；原文不入库。
- **同代码/参数/耗时模型复测**：本机原口径 12/23=52.2%，Air 29/29=100%；折叠 44 个内容重复文件和 1 个追加前缀版本，另排除同 id 分叉的 2 个本机文件（各 1 次压缩）后，合并 1 487 个文件、21 个有效文件，M1=39/50=78.0%。未去重原始合计 41/52=78.8%，也未达门槛。
- **分层诊断**：回放可行子集 39/42=92.9%，1 个推导阈值约 45.7K 的会话贡献 8 次不可行事件。其余 3 次遗漏逐事件 trace 后**未归因**（2026-11-11 上线前审查修正）：中位数 T_n 代理下均为临界失误，与估算误差相容；`tokensBefore` 是压缩落盘时上下文量而非配置阈值，不能证明真实触发点更低，不排除控制器/时序因素，待真机原因码裁决。工具使用历史 `tokensBefore` 中位数与固定 keep=20K，是回放代理而非在线接管率。
- **用户 O2 拍板（2026-11-10）**：发布口径改为长对话稳定性/可靠性 + 压缩效果 + 时间节约；M1 全样本降级为信息性指标，小窗口（POL-09 不可行）声明为接管范围外。spec §7.3 字面门槛与本口径冲突，spec 未改——记入 DEVIATIONS SC-1 增补。
- **决策不变**：合并固定比例 M1 高于三种固定提前量（70/74/76%），朴素自适应白做率 33.7%；保留默认参数，不合并、不发版。W2/W9 历史记录中的“第二台机器语料待补”由本节关闭，其余 H-SC/S3 真机证据仍待补。详细双语结果见 docs/{en,zh}/compaction.md。

## Smart Compaction 上线前审查与修复（2026-11-11）

真实 `AgentSession` + faux provider 定向探针复审（`/tmp/sc-pre-release-review.PjEjYV/`，REVIEW.md 存档）发现并修复：

- **R1（P1）异步输入一致性**：摘要生成期间 `context_edit`/原生压缩落地时，快照基线（`branchPathIds`）原在**完成后**才记录，V4 识别不出中途编辑 → 修正前内容被重新提交。修复：基线改在读取摘要输入时固定（`launchCompute` 与 `regenerateNow` 一致），regenerate 提交前补 V1 前缀 + V4 编辑冲突校验，冲突走 `onFellthrough`（v1-branch-prefix / v4-conflict-edit）。真实宿主探针红→绿：`precheck=discard(v4-conflict-edit)`、无 precompute 落盘。
- **R2（P1）继承指令丢源 + 假自检**：逐字指令不带来源后缀，跨轮解析回 `entryId:""`；预算折叠后生成死指针 `[# @?]` 丢尾部约束，LED-08 只查新指令仍报通过。修复：渲染行统一带 `[#entryId @time]` 尾缀；解析区分逐字/头折叠/纯指针（指针锚定行尾，行中 `[#id @t]` 保持字面）；无来源旧行折叠地板为头、绝不造空指针；LED-08 覆盖新+继承指令。默认预算下 25 条新指令场景原文尾部约束不再静默消失（保留可回溯指针）。
- **R3（P1）伪造台账遮蔽**：`<read-files>`/`<modified-files>` 段（LLM 原文）直拼在真台账块后，伪造块因"取最后一个完整块"规则遮蔽真块，下一轮只继承伪造指令。修复：`composeFinalSummary` 对文件清单段同样 `sanitizeLedgerLine` 中和标签。真实宿主探针：提交摘要恰 1 个活体台账块、伪造指令不进入继承。
- **R4（P2）INV-7 调试泄漏**：`SC_DEBUG=1` 时 wait-path 日志 JSON.stringify 整个 `afterWait`（含 `composed.summary` 正文）。修复演进：先白名单元数据，发版时随 default-on 把 6 处 SC_DEBUG 探针**全量移除**——调试面不再可能写出正文；契约断言改为"零调试输出 + 正文哨兵不落盘 + fallback-start 指标证明 wait-path 真实到达"。
- **归因措辞修正**：跨机回放"3 次遗漏=回放近似、非控制器缺陷"结论过强——`tokensBefore` 为压缩点上下文量而非配置阈值，跨度不能证明真实触发点更低。docs en/zh、DEVIATIONS SC-1 增补、本文件历史节统一改为"未归因，待真机原因码裁决"。
- **测试钉档**：`test/contracts/compaction-integrity.test.ts`（3 例，R1/R3/R4，README 已登记）；`ledger.test.ts` 新增 R2 往返/legacy 地板用例并改写 LED-08 空 id 用例（head 地板通过 vs +K 坍缩失败）。
- **验证**：四个 /tmp 探针（race/ledger/file-tag/privacy）修复后全绿（exit 0）；ledger 34/34；新契约 3/3；四门全绿——check OK，unit 82 vitest 文件 + 987 node:test（compaction 135/135），contracts 18 文件 108 passed + 4 todo，canary 5/5。
