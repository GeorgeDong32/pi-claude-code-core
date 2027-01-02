## Unreleased

### Added

- **Session Loop（`/loop`，spec `spec/2026-12-31-session-loop.md`）**：会话内定时循环——固定间隔（`5m`/`1h30m`）、一次性延时（`in 30m`）与 5 字段本地 Cron（`cron "0 9 * * 1-5"`、裸 5 token、尾部 `every`，默认 10m），空闲时自动唤醒 agent。模块 `extensions/loop/`：1s tick 状态机带休眠检测（跳变 >60s 错过的触发一律不补跑）与清醒忙碌 cron 120s 宽限、空闲派发每窗 1 个（压缩期与 goal 占用期避让、宿主抛错 fail-open）、斜杠命令经 `sendUserMessage(expandPromptTemplates)` 且 200ms watchdog 防 `runningLoopId` 卡死、`agent_end` 观测 aborted 即暂停 / 连续 2 次 error 熔断、`--max N` 与 7 天寿命到期自停、上限 10 个、`PI_SUBAGENT_CHILD=1` 全禁。`/reload` 经 `Symbol.for("cc-core.loop.registry")` 保留任务不中断，`quit`/`new`/`resume`/`fork` 彻底清空。三个模型工具 `loop_create` / `loop_list` / `loop_delete` 全部 codemode、无 promptSnippet/promptGuidelines（声明集与 system prompt 零改动），进 `core-internal` 规则族与 plan-gate。`goal` ↔ `loop` 严格双向互斥（`lib/session-exclusivity.ts` 纯判定；`CoreSnapshot.goal.drafting` 随 draft 事件即时发布）。UI：`CoreSnapshot.loop` + `CoreCommand` 的 `loopPause`/`loopResume`/`loopStop`（只在状态转移时 publish，空闲 revision 增量恒 0）、`aboveEditor` widget（槽 `loop`）、原生 footer 兜底、`cc-core-loop-tick` 面板渲染、`/loop` 交互管理面板。契约 `LOOP-BUS-01` / `LOOP-UI-01` / `LOOP-EXCL-01` 已登记；文档 `docs/{en,zh}/loop.md`。

- **smart compaction 记录补字段（spec `2026-12-26-context-economics.md` P0）**：`cc-core-compaction-metrics` 的 refused 行带 `failures`（校验失败项码）、`attempts`、`summaryModel`；applied / proposal 行带 `commitReason`（提交落点类别 `task-end` / `run-goal-step` / `git-commit` / `verified` / `forced`）与 `cutClass`；每个 phase 行带本次生效的启动点与强制线 `startTokens` / `forceTokens`。只记数字与固定原因码，不含正文和路径；旧行照常可读。
- **`bg-shell` 在原生 Windows 上完整可用（跨平台 parity Batch 2）**：`background: true`、超时自动 promote、`TaskOutput` / `TaskStop` / `TaskList`、孤儿清理与日志标记协议（`__CC_BG_EXIT__` / `__CC_BG_GONE__` / `__CC_BG_LIMIT__`）与 POSIX 一致。win32 下由零依赖的 Node runner（`extensions/bg-shell/win32-runner.mjs`）代替 `sh` 包装器，命令经一次性环境变量 `CC_CORE_BG_SPEC` 传入并按 pi 的 `commandTransport`（argv / stdin / `PI_BASH_COMMAND`）交给 shell；进程树用 `taskkill /T /F` 结束；Windows 偶发的 `EPERM` / `EBUSY` / `EACCES` 改名 / 删除带短重试。POSIX 路径不变。
- **原生 Windows 的路径与安全守卫（跨平台 parity Batch 1）**：自修改守卫 [C4]、CWD 边界、Read/Edit/Write 路径规则与 glob 在 win32 下统一折叠大小写、兼容 `\` 与 `/`（`c:\users\x\.pi\agent\SETTINGS.JSON` 不再绕过）；`~\` 展开；Git Bash 形态的 `HOME`（`/c/Users/…`）在 win32 下回退 `os.homedir()`；bash 命令分析识别 `C:\Tools\rm.exe`、`NUL`、CRLF heredoc 与带引号的 Windows `ssh.exe` 路径；win32 下额外识别盘符路径、`%USERPROFILE%` / `$env:USERPROFILE` 等外逃与敏感路径写法。macOS / Linux 行为不变。

### Security

- **Permission Modes 规则匹配加固 Batch A（spec `spec-batch-ab-perf-and-modes-security.md` v2，评审 `asgn_7b974c0f4c26`）**——以下绕过在 bypass 模式下会让 deny 规则被静默跳过，全部封堵，红测见 `extensions/modes/batch-a-hardening.test.ts`：
  - **A1 `stripOutputRedirections` 改为单趟 quote-aware 扫描器**：`'…'` / `"…"` 内的 `>` 不再被剥（`awk '$1>0'` 保持原样，`Bash(awk '$1>0')` 这类 exact 规则命中）；引号外 `>` / `>>` / `N>` / `&>` / `&>>` 连同目标整体剥离（`N>&M` 整体剥，带引号目标整段消费， glued 写法 `>~/.zshrc` / `2>/dev/null` / `>"…"` 保持），目标在空白 / `;` / `&` / `|` / `)` / `` ` `` / `(` / `}` 处终止——**`echo $(rm -rf / >/dev/null)` 与 ``echo `rm -rf / >/dev/null` `` 现在命中 `Bash(rm:*)` deny**（原正则 `[^\s;&|]+` 吞掉闭合 `)` / `` ` ``，子命令提取失败）；数字只在独立成词时当 fd（`echo a2>file` 剥成 `echo a2`）。exact 规则同时尝试未剥离的原串（对齐 CC `bashPermissions.ts:795-799`），prefix / wildcard 规则只用剥离后的串。
  - **A2 `hasNestedShellExecution`**：单引号内不再被 `\'` 骗住（`echo 'a\' $(python3 -c …)` 之前判 safe / autoApprovable）。
  - **A3 `tokenizeSegment` / `maskQuotedSpans`**：统一三段式引号规则（双引号仅未转义的 `"` 闭合、单引号任意 `'` 闭合、引号外仅未转义的引号进入引号态）——`echo "a\"" > ~/.pi/agent/settings.json`、`echo 'a'\''b' > ~/.pi/agent/settings.json` 之前让 [C4] 守卫、W3 敏感路径检查与 Read/Edit 路径 deny 全部看不到重定向目标。
  - **A4 allow 侧 env 剥离**：严格值正则 AND `SAFE_ENV_VARS` 白名单（删除 `[…]` 下标兜底；`NODE_ENV[$(id)]=1 ls` 不再剥成 `ls`），顺序改为 Phase 1 env → Phase 2 wrapper 单向（`nohup NODE_ENV=prod ls` 不再放行；deny 侧保留宽正则）。
  - **A5 递归子命令提取**：只跳过单引号，双引号内 `$()` / 反引号仍然活跃，支持嵌套 `$()`、`<()` / `>()`、反引号，深度上限 16——`echo "$(rm -rf / >/dev/null)"`、`echo $(echo $(rm -rf /))`、`cat <(rm -rf /)` 现在命中 deny。deny/ask 侧另外迭代剥离成对 `(...)` / `{ …; }`、前导 `! `、控制流关键字 `then|do|else|if|while|until`、word 0 的前导 `\` 与 `command ` / `builtin `——`(rm -rf /)`、`if true; then rm -rf /; fi`、`\rm -rf /`、`command rm -rf /` 现在命中 deny（后四类超出 CC，DEVIATIONS #173）。
  - **A6 规则家族**：`webfetch(domain:…)` 规则不区分大小写并去掉首尾空白与尾点（CC 写法 `WebFetch(domain:GitHub.com.)` 之前被静默忽略）；mcp 家族改为 **deny 永远胜出**（`deny mcp_*` + `allow mcp_exa_search` 从 allow 变 deny），无 deny 时按特异度、同层 `ask > allow`；兼容 CC 规则形态 `mcp__<server>__<tool>` / `mcp__<server>__*` / `mcp__<server>`（`mcp_<server>` 也按整服解释），并按 pi 原生 `mcp__<server>__<tool>` 名记住 server 边界，`mcp_foo_*` 不再越权匹配 server `foo_bar` 的工具（DEVIATIONS #175）。
  - **A7 `pathMatchesRulePattern`**：`/**/` 匹配 0 层目录（`Read(**/.env)` 现在也命中 cwd 根的 `.env`，这是 CC 任意深度的等价写法；相对模式仍 cwd 锚定，DEVIATIONS #176）、`**` 跨换行（`s` 标志）、连续 `**` 合并、编译结果按 `platform` 走有界缓存；目标经 `realpathNearestExisting` 解析后与原路径任一命中即匹配，每次 tool call / 每个路径只解析一次（超出 CC，DEVIATIONS #173）。
  - **A8**：`sed -n` 拦截任意 `w` 写文件命令与 `-i` / `--in-place` / `-ni`（原地改比写文件更严重）；`find` 的 `-ok` / `-okdir` / `-fprint` / `-fprint0` / `-fprintf` / `-fls` 进破坏性模式；`AUTO_APPROVABLE_EXCLUDE` 加 `/i`（一致性，非安全项）；`isDangerousBashPermission` 补 `Bash(**)` / `Bash(***)` 与 `timeout` / `nohup` / `nice` / `time` / `stdbuf`（超出 CC，DEVIATIONS #173）；规则解析器入口 `.trim()` 并对首尾空白 `diag.warn` 一次（此前整条规则静默失效）。删除 `matchShellRule` 的死参数 `allowCompound`、死三元与不可达分支，复合命令防线仍是「allow 只看单段命令」。

### Performance

- **热区优化 Batch B（同一 spec，评审精简版）**：① `matchWildcardPattern` 改为无回溯的位图 DP 匹配器（解析 `\*` / `\\` 与字面段，合并连续 `*`，保留单尾 ` *` 可选参数与 `caseInsensitive`），零热路径 `new RegExp`——`Bash(* * * * * * end)` 对 84 字符 / 40 空格的未命中输入从 ~218 ms（指数回溯）降到 < 1 ms，语义不变；② `publishCapability` 返回是否真的发布了快照，`refreshWorkingMessage` 只在发布时才推送 `fallbackAdapter.onSnapshot`（流式期间每次 `message_update` 的冗余调用消失，`fallback-adapter.test.ts` 全绿）；③ compaction `onApplyPoint` 顶部单次计算 `lastSummaryTokens` 下传给 `windowPlanFor` / `jointFeasibility`，同一 apply point 内 `buildSessionProjection()` 只做一次（位置读取、`tryPropose`、`composeFinalSummary`、`gatesForSnapshot` 共用）；④ notes 索引不再在每次 `before_agent_start` 做全量会话投影（`countCompactions` 删除），缓存只由 `session_start` / `session_tree` / `session_compact` 清空；⑤ rules 的 glob `RegExp[]` 在 `renderFor` 构建 `cachedRules` 时预编译，read / edit / write 的 `tool_call` 不再每次重编（`test/lib/rules-precompile.test.ts`）。

### Changed

- **Batch A 带来的三处用户可见行为变化（均为收紧或对齐 CC）**：① `time NODE_ENV=prod ls` 不再命中 `Bash(ls:*)` allow（`time` 是 shell 关键字，bash 实际以 `NODE_ENV=prod` 运行 `ls`，CC 保守不放行，core 跟随；`NODE_ENV=prod timeout 5 ls` 仍放行，`timeout 5 NODE_ENV=prod ls` 不再放行）；② mcp 规则 `deny` 永远胜出（见 Security）；`mcp_<server>`（无 tool）按整服解释；③ auto 模式 `allow` 条目改为「精确 或 尾 `*` 且在词边界」，`npm test` 不再匹配 `npm test -- --fg`（写 `npm test*`），裸 `*` 不匹配任何命令；`soft_deny` 保留子串语义（正确性清理，allow 配置对裁决本就没有独立贡献，DEVIATIONS #177）。
- **顶层命令收口 33 → 8（spec `2027-01-02-slash-command-consolidation.md`）**：只剩 `/core`、`/mode`、`/effort`、`/fast`、`/loop`、`/tasks`、`/goal`、`/review`（新增 `test/lib/command-surface.test.ts` CMD-SURFACE-01 钉死集合与名称）。新增 `extensions/core-panel.ts`（`CorePanelRegistry`）：`/core` 升级为统一交互设置与状态面板（无 UI 时输出 MCP 状态面板），并承接 `/core compact [status|now|mode <off|shadow|on>]`（原 `/smart-compact`）、`/core permissions [clear]`（原 `/permissions`、`/permissions-clear-grants`）、`/core profile [list|off|<name>]`（原 `/model-profile`，新增 `off` 清除当前 profile）、`/core rules`（原 `/rules`）、`/core exposure|mcp`、`/core goal-settings`；未知子命令 warning 通知用法。`/goal` 13 合 1：裸 = 状态、`/goal <topic>` 起草、`/goal pause|resume|clear [note]`（`clear` 归档并取代 `/goal-abort`）；`/goals-set`、`/goal-tweak`、`/goal-note` 删除无替代。`/review` 4 合 1：`/review config|agents|show` 子命令。删除 `/ask` `/plan` `/auto` `/bypass` 快捷命令与 `/plan-execute`（plan 执行只经 `plan_ready` 审批对话框）；`/mode` 补齐参数补全。所有提示文案、契约套件（SC-CMD-NOW / GOAL-STAB-01 / LOOP-EXCL-01 改名）与双语文档同步。

- **bg-shell 前台输出两处瘦身（spec `specs/2027-01-01-core-tool-output-ergonomics.md`）**：`sanitize` 把 `\r` 进度条按行折叠到最后一帧（先剥 ANSI 再折叠；Pi 的 `!` 管道只删 `\r`，2,974 会话回放中多帧粘连 1,241 次，现折叠为最终可见帧且 CRLF 换行不丢行）。前台 `bash` 结果被 Pi 尾截（>2,000 行 / 50 KB，`details.fullOutputPath` 存在）时，按模型侧字符预算（`CC_CORE_BASH_MAX_CHARS`，默认 16000）用完整落盘文件重建「1/3 头 + 2/3 尾」中间截断：标记注明省略字符数与 `lines A-B of N` 行号范围，完整文件保留供 `grep -n` / `sed -n`；>10 MiB 只读首尾各 256 KiB 窗口并报省略字节数（不伪造行号）；非零退出的 `Command exited with code N` 在截断后原样拼回；`structuredContent.output`（1 MiB 上限，面向 codemode）不被 16K 预算截断；读取失败 fail-open 回退 Pi 原文本；≤2,000 行且 ≤50 KB 的输出逐字节不变。文档 `docs/{en,zh}/bg-shell.md`。
- **bg-shell 完成消息 / stall 提醒改为 `steer` 注入当前 run，不再 held 到 `agent_settled`**：此前模型忙碌时任务完成的消息被压到 run 结束才以 `followUp + triggerTurn` 发出，若这一轮早已绕过该任务（重跑、读日志），settle 后会为一条只需确认的消息再跑一轮——多一个 `agent_end`，CodeIsland 等 hook 驱动的 UI 在几秒内出第二个 Stop 通知。对齐 CC 的轮内 drain（`query.ts` 在 tool results 后挂入 `next` 优先级通知）：完成与 stall 消息统一 `{ deliverAs: "steer", triggerTurn: true }`，忙碌时在下一次 LLM 请求前注入、空闲时开 run；`agentBusy` / `held` 状态与 `agent_start` / `agent_settled` 处理器删除，忙碌与空闲同一条路径（行仍只在发送成功后追加，模型先读到终态仍不发）。
- **依赖**：`@earendil-works/{pi-agent-core,pi-ai,pi-coding-agent,pi-tui}` devDependencies 1.8.0 → 1.12.0（peer 范围不变）；唯一的适配是 modes 测试的 fake host 补 `registerPendingNamespace` / `getPendingNamespaces` 两个 no-op，1.11.0 与 1.12.0 零代码改动。pi 1.9.0 起 codemode-only 工具的描述不再进 `codemode` 工具描述：系统提示的 `codemode` 段只列工具名，签名经 `api()` 查询（或调大 `codemode.inlineBudget`）；同一 core 树在真实 1.10.0 宿主上每请求的工具面实测少约 1,440 estTok。

### Fixed

- **修复（打回 2）**：会话重置（`session_start` / `session_shutdown` / `session_tree`）统一清掉本会话状态（待提交标记、切换前的模型、摘要期增长样本）；`model_select` 只在 `commitWindow: "auto"` 时按窗口计划提前启动，默认 `"off"` 走静态比例；`scripts/sc-report.mjs` 修正 outcome 枚举（`fellthrough` / `served`，新旧两种条目都计）、压缩后长度不再按 outcome 与 compaction 条目各记一次（以 compaction 条目 + 其后首条带 usage 的消息为准，缺失时才用 outcome / applied 行兜底）、`--since` 不再丢掉 `session` 头与 `model_change` 基线（否则跨边界的会话 OBS 重读会错归到无 pack）；契约夹具的假 `bash` / `sc_probe_tool` 按_pi 的 `execute(toolCallId, params, …)` 顺序取参数。
- **修复（打回 1）：git 提交 / 测试通过信号在真实会话里从不触发**：`signals/commands.ts` 之前只认 `content` 里 `type:"toolResult"` 的块，而 pi 的工具结果是 `toolCallId` / `isError` 在消息上、输出在 text 块里，结果两种信号触发 0 次、切点全部落到强制。现在按真实格式读取，`isError: true` 一律失败，文本只补充识别被管道或尾随命令掩盖的失败（非零计数、runner 失败标记），`0 failed` 不再误判。本机 1119 个会话：git 提交结果 371 个，信号触发 94.9%（未触发的 14 个 isError、5 个 nothing-to-commit）；测试结果 2038 个，触发 64.6%（未触发的 131 个 isError，其余是脚本把失败输出写进日志再 `echo exit=$?` 的掩盖失败）。
- **修复（打回 1）：切模型后摘要一直用旧模型**：切换前的模型只在新模型装不下当前上下文时写这一次摘要，提交成功或会话重置后清除；新模型装得下就直接用新模型。
- **修复（打回 1）：`/smart-compact now` 在拒算 / 不可行状态下谎报已开始**：拒算周期可按用户要求重新开始（清掉中点重试）；不可行窗口或控制器降级时如实提示、不再声称在后台生成；生成失败后复位待提交标记，不留悬挂的提交。
- **smart compaction 回测报告 `scripts/sc-report.mjs`（spec `2026-12-26-context-economics.md` §5.2）**：按模型给出等待（就绪摘要压着不提交的次数与 p50/p90；阻塞式回退的次数、时长、失败数与原因）、拒算率与原因（含失败项）、提交原因分布与自然边界命中率、切断一轮的比例、压缩后长度、重复读文件比例、OBS 重读率（口径同 `research/.../local_obs_reread.py`：同文件、行区间重叠 ≥50%、编辑前、32 回合内，分 1–2 / 3–32 回合，有 pack 与无 pack 两组）；outcome 行同时读新旧两种条目；`--since` 限定时间窗；没有压缩也没有 OBS 数据的模型不输出。删除了不在方案里的建议阈值与冷热比。：`pnpm exec tsx scripts/sc-report.mjs <session 目录或 jsonl>… [--json]` 按会话模型给出：周期数与复用率（applied / refused / fell-through / supplied-to-native / fallback）、compute / apply / ready→applied 等待耗时 p50/p90、压缩间隔（回合 / token / 分钟）、摘要与保留区尺寸、压缩后占比、冷热比（摘要调用 token 对比到下次压缩前少重发的 token）、提交原因分布，以及建议阈值（`summaryTokenEstimate` / `targetPostRatio` / `precomputeRatio` / `applyRatio`）。
- **smart compaction 手动 / 按需 / 切模型 / 恢复（spec `2026-12-26-context-economics.md` P5）**：不带指令的手动 `/compact` 不再直接走原生（原生会把上一份过长的摘要滚雪球，Air 连续 6 次从 41K 字符滚到 163K），而是先用 SC 的切点与校验（就绪快照 → 等在算的 → 在 `fallbackDeadlineMs` 内重生成），失败才退回原生；新增 `/smart-compact now`：后台生成摘要，在下一个安全 boundary 提交，期间不阻塞；切到窗口更小的模型且已过新启动点时立即后台生成，摘要优先用切换前的模型；恢复会话已过启动点时立即生成（无定时器）。
- **smart compaction 45K 提交窗口（spec `2026-12-26-context-economics.md` P4，`commitWindow: "auto"`，默认 `"off"`）**：开启后启动点按模型倒推——强制线 `Tn − 12K`、窗口 `min(45K, 12% × Tn)`、启动点 = 强制线 − 窗口 − 本会话摘要期增长 p90（不足 3 个样本取 17K），POL-09 不可行时回退静态比例；摘要就绪后不再一到比例就提交，而是在窗口内等任务 / run / goal 结束或 git 提交（后半段加上测试通过）再提交，到强制线立即提交，期间照常工作。本机 60 个历史压缩点回放（信号修复后）：38 个落在自然边界（任务结束 20、git 提交 13、测试通过 5），强制 1 个，21 个在录制的压缩点之前没等到停顿（历史看不到之后那一段），等待期中位多长 3.3K token。
- **observation-pack 占位符（spec `2026-12-26-context-economics.md` P3）**：占位符写明「结果之前已完整发送过，收起是为了省上下文，不是截断」，不再让模型以为读取被截断而重读整段文件；取回提示随会话工具集变——有 `obs_recall`（`pi.getActiveTools()`）指向它，没有时指向用 `read` 加 `offset` / `limit` 读存档路径。收起时机不变（2 次），占位符生成后逐字不变。配套的 pi-subagents 改动让带 `read` 白名单的子代理自动附带 `obs_recall`（允许但不必需）。
- **smart compaction 拒算（spec `2026-12-26-context-economics.md` P2）**：摘要要求从没写过长度上限，Air 的 3 次 `validation` 拒算都是摘要太长，重试提示却反过来要求「更完整」。现在要求里写明目标 20K 字符 / 硬上限 40K 并要求合并上一次摘要；重试按真实失败原因提示；重试后仍只缺标题或 ≤ 1.5 倍上限的摘要被接受并记录（`softAccepted`），硬性问题仍拒绝；拒算行带 `failures` / `attempts` / `summaryModel`；冷却改为「到强制线的中点即可再试」，成功提交后清零拒算次数。
- **smart compaction 文件清单（spec `2026-12-26-context-economics.md` P1）**：连续压缩时之前改过的文件不再丢——摘要末尾的 `<read-files>` / `<modified-files>` 现在合并上一次压缩的清单（SC 自己提交的 `details.ccCore` 压缩也算，此前只有 pi 写的才被继承），最新的在前，上限改过 100 / 读过 50。单周期提取仍与 pi 一致（SUM-02）。
- **smart compaction 台账（spec `2026-12-26-context-economics.md` P1）**：`## Directives (verbatim)` 不再分类、编号、跨压缩累积——只保留本次被压缩区间里最近的用户消息原文（≤ 5K 字符，最新的在前），其余收成一行会话文件路径并提示优先用 `session_recall`；rex-flow 派单文本与贴入的模板被过滤；摘要要求新增「原样引用用户最近的请求并写明做到哪一步」。格式版本 `v1` 与标题不变，旧会话照常可读。本机 59 个压缩点回放：台账中位 4,092 → 2,135 字符，2,765 行指令（其中 2,111 行只剩编号）→ 576 行原文、0 行只剩编号。
- **smart compaction 切点（spec `2026-12-26-context-economics.md` P1）**：8 种切点信号里 6 种因权重键名对不上从未生效（信号叫 `git-commit`，设置键是 `gitCommit`），现在经设置键查找；用户边界改为切在用户消息**之前**，最新请求不再被压进摘要；`git-commit` / `verified` / `tool-turn` 改在该次调用最后一条工具结果之后触发（一次调用多个工具也行，提交或测试失败不算）；`goal-step` 只认 `complete` / `aborted`；补全 `git -C … commit` / `jj commit` / `pnpm test` / `pnpm run check` / `tsc` / `then_run` 识别。本机 59 个历史压缩点回放：切断对话 36 → 5，最新请求被压掉 29 → 14（剩余的都是尾部窗口内没有回合边界、无法避免）。
- **带引号的 Windows 反斜杠路径不再绕过 bash 路径检查（parity 复审）**：`unquoteLiteral` 原先遇到任何 `\` 就把 token 当作不可解析而跳过，`echo x > "C:\Users\Alice\.pi\agent\settings.json"`、`rm "C:\Work\My Repo\.git\config"`、`cat 'C:\Users\Alice\.ssh\id_rsa'` 因此绕过受保护写检测、W3 敏感路径与 W4 deny 规则。现在单引号内一切按字面量，双引号内只在存在真正的 shell 转义（`\\`、`\"`、`\$`、`` \` ``）或变量展开时保持不透明；`cd "C:\…"` 也进入 cd 跟踪；`bash-permission-match` 的重定向目标共用同一套去引号。这些函数都接受可选 `platform`，macOS 上即可回归 Windows 场景。
- **bg-shell 启动失败时先关句柄再删日志（parity 复审）**：`launch()` 的 `catch` 原先在 `finally` 关闭 fd 之前 `rmSync` 日志，Windows 上删除未关闭句柄会 `EBUSY` / `EPERM`，既留残留又盖掉真实的 spawn 错误；`launchRunner` 还重复删了一次。现在统一走幂等的 `closeFd()` / `discardOpenLog()`，runner 的孤儿清理在子进程尚未拿到 pid 时不调用树杀。
- **`pnpm run check` / `pnpm run test` 可在原生 Windows 与 Linux root 容器里直接运行（跨平台 parity Batch 3）**：门禁脚本不再 `exec` `node_modules/.bin/*` shim（Windows 上报 `EINVAL` / `ENOENT`），改为用 `process.execPath` 直接跑 `typescript` / `vitest` / `tsx` 的 JS 入口，node:test 的 preload 以 file URL 传入；bg-shell 契约测试里「pid 1 不可信号」的用例在 Windows 上跳过（root 容器的跳过原本就有）。
- **诊断不再写终端**：pi 没有扩展日志接口也不重定向 stderr，扩展里的 `console.*` 会直接打到 tty、印在全屏编辑器的输入框里（典型现象：observation-pack 的 fail-open 行每次 LLM 调用重打一遍）。`extensions/` 与 `lib/` 运行路径的 39 处 `console.*` 全部改为 `lib/diag.ts` 的 `diag.warn` / `diag.error`，单行追加到 `<agent dir>/logs/pi-claude-code-core.log`（2 MiB 轮转为 `.log.1`，永不抛错、永不回退 stdio）；新增 `scripts/lint-console.mjs` 禁止运行时代码再出现 `console.*`。observation-pack 的 fail-open 诊断改为每会话每个原因只记 1 条（fail-open 行为不变，不覆盖被外部修改的对象文件）。headless（`!ctx.hasUI`）下 `/permissions`、`/bg`、`/review` 的命令输出仍走 stdout，不经 `console`。分类器的 `PERMISSION_MODES_CLASSIFIER_DEBUG` 调试输出现在也在该日志文件里。
- **smart compaction：修复长会话里控制器持续拒算的主因**。ledger 的指令行上限（`maxDirectiveLines` = 100）超出时会丢掉最旧的 normal 指令并留 `+N older directives — originals remain in the session file`，但 Tier B 自检仍要求这些被丢的指令出现在 block 里，于是「携带 + 新增」指令超过 100 条的会话在每个 boundary 都 `refused ledger-self-check-failed`，直到原生压缩清空台账才恢复（两机 O2 期间 12 次拒算、2 次阈值回退；mini 现场复核：拒算时需要 107 / 135 行，上限 100）。现在自检只覆盖渲染出来的指令；standing 指令排最前，不会成为被丢的对象。
- **smart compaction：ledger self-check 拒算有了诊断字段**。`refused` / `fellthrough` 行的 reason 为 `ledger-self-check-failed` 或 `ledger-over-budget` 时，现在同时写 `missing`（前 20 条 `tierA-id:` / `tierA-status:` / `tierB:<entryId>`，只有 id）、`missingTotal`、`ledgerChars`（超预算时保留真实大小，此前恒为 0）、`ledger`（降级计数）和 `degradationLevel`（0–6 梯级）。两机 12-13 起共 12 次拒算此前只有笼统原因，无法定位；行为不变，只加字段。
- **macOS `cp -c`（clone 拷贝）不再触发权限弹窗**：`cp -cR target ../ws/target` 这类命令里 `-cR` 被 mv/cp 参数分析当成未识别 flag，在 bypass 下也会弹出「`bash writes protected pi path "-cR" (mv-cp-flag-form)`」（文案也是错的——并没有写任何 pi 路径）。现在 `c` / `X` / `N` / `h` 四个 macOS/BSD 无值 flag 进无害集，并按 GNU coreutils 手册补齐 Linux 侧缺的 `-s`、`--symbolic-link`、`--no-dereference`、`--one-file-system`、`--remove-destination`、`--keep-directory-symlink`、`--reflink`，`--sparse` 按取值处理（`--parents` 不在内：它的每个源都会落到目标目录之下，`cp --parents rules/x.md ~/.pi/agent/` 会写进受保护的 rules 目录，推导出实际目标前一律询问）；仍未识别的 flag 照旧升级为询问，W3 / P1-4 / deny 扫描三条路径统一渲染 BH-R3 的「`bash write targets unverifiable: unrecognized mv/cp flag "-z" — approve, or rewrite with explicit paths`」，不再冒称 protected pi path 或 sensitive path；动态目标目录（`cp -t $DEST src`）单独报「`mv/cp target directory "$DEST" is not a literal path`」，不再误报成未识别 flag。真正的受保护路径命中（`~/.pi/agent/permission-modes.json`、rules 目录、`settings.json`）不受影响。

## 0.8.0 (2026-12-10)

### Changed

- **工具面瘦身与 Schema 压缩（spec `spec/2026-12-10-tool-surface-slimming.md`）Batch 1**：core 常驻工具表 11 → 6 个。`plan_ready`、`pi_review_report`、`get_goal`、`propose_goal_draft`、`TaskList` 改为 `exposure: "codemode"`（各自的 `promptSnippet` / `promptGuidelines` 删除），`create_goal` 工具删除。入口指引随迁：plan 模式事件自带 `tools.plan_ready({ summary })`，`/review` 指令 Step 2、`/goals` 起草提示与 bg-shell 的未知 id 报错都改写成 `tools.<name>({ ... })` 形式。plan 门禁放行只点名 `plan_ready` / `propose_goal_draft` / `get_goal` / `pi_review_report` / `TaskList` 的 codemode 脚本；goal 的 stop 锁放行只点名 `get_goal` 的脚本；`TaskList` 进入 `core-internal` 规则族。声明集在会话内仍全程恒定（CORE-STAB-01 / GOAL-STAB-01 在真实宿主上复验，后者经测试用 codemode 替身走提案全流程）。
- **工具面瘦身与 Schema 压缩 Batch 2**：删除低命中率的冗余参数——`bash.waitFor`（全量 0.1%）连同前台输出匹配 / 提前转后台分支，`TaskOutput.filter`（0.8%），`obs_recall` 的 `tail`（0%）与 `context`（2.5%，过滤上下文固定 2 行）；`write` 不再被 action-fusion 覆写，回归 pi 内置（`write.then_run` 近 60 天 1.5%），`edit.then_run` 完整保留。`obs_recall` 选择结果的 details 不再带 `tail` 字段（XPKG-04），旧会话条目仍可渲染。
- **工具面瘦身与 Schema 压缩 Batch 3**：五个常驻工具的 description / 参数说明按「职责 + 关键约束，参数只写一次」压缩——`bash` 590 → 266 estTok（相对 pi 内置净增 118）、`TaskOutput` 280 → 112、`TaskStop` 85 → 48、`edit` 556 → 452（净增 89，`then_run` 说明与工具描述尾部去重）、`obs_recall` 227 → 100（去掉 `promptSnippet`）；常驻五件合计 978 estTok（原 2,711），core 净增 467（原 2,093）。新门禁 TOOL-BUDGET-01（`test/lib/tool-surface-slimming.test.ts`）钉住单工具上限、合计 ≤ 1,120 与净增 ≤ 500。

- **碎片模块整合 Batch 2（2026-12-09，spec `spec/2026-12-09-debloat-and-module-consolidation.md`，零行为变化）**：顶层目录 14 → 10。① `extensions/core-tools/`、`extensions/web-gov/`、`extensions/mcp-gov/` 收编为 `extensions/modes/families/`（`core-tools.ts`、`web.ts`、`mcp/`），由 `families/index.ts#registerBuiltinRuleFamilies` 一个槽位按 core-internal → web → mcp 的原顺序装配（位置紧跟 notes-index，宿主处理器注册顺序与整合前逐条一致）；模块自有的两个 vitest 套件（`p4-families`、`declaration-meter`）随模块迁入 `families/`，web 规则族的 node:test 套件移植为 vitest `families/web.test.ts`（19 例同名）；② `extensions/action-fusion/`、`extensions/observation-pack/` 收口为 `extensions/economy/{action-fusion,observation-pack}/`，装配函数移到 `extensions/economy/index.ts`（`core-economy.json` 开关名不变）；③ `extensions/ui/` 原位不动。测试发现逐文件一致：迁移前后同为 180 个文件 / 2184 例（vitest 84→85 文件 1022→1041，node:test 96→95 文件 1162→1143，差值正是移植的 19 例），另新增 `test/lib/economy-assembly.test.ts` 3 例钉住两个开关独立启停与 observation-pack 的最终 `context` 槽位。同步更新 `AGENTS.md` / `AGENTS.zh.md`、`README.md`、`package.json` 描述与 `docs/{en,zh}` 架构/模块文档。
- **性能与可靠性加固 Phase A（2026-12-08，spec `spec/2026-12-08-perf-reliability-hardening.md`）**：① `modes` 的 `publishCapability` 按值去重——流式阶段 `message_update` 不再每次都抬 bus revision 并扇出（200 次更新 revision 3003 → 2，单次 1.49 → 0.89 µs）；② compaction 的宿主 `SettingsManager` 按 settings.json 的 mtime:size 缓存（单次查询 114 → 6.9 µs）；③ `loadMergedPermissionRules` 合并结果缓存 + 写入方显式失效（46 → 37 µs）；④ `pathEscapesCwdViaSymlink` 改为最近已存在祖先单次 realpath（已存在路径 37 → 25 µs）；⑤ `goal.ts` 全部钩子 fail-open（宿主 API 抛错不拒绝、不拦截，骨架照常进 system prompt）；⑥ goal 文件原子写改 `randomUUID()` 临时名并在失败时清理；⑦ 权限转发轮询响应 agent 的 abort signal；⑧ `regenerateNow` 在摘要器返回后复核 generation（`session-reset` 期间落地的摘要以 `generation-stale` 穿透）；⑨ `pi_review_report` 贴聊天失败时退回把 markdown 交给模型逐字输出；⑩ adjudication parity 的 golden fixture 把家目录归一为 `<HOME>`（跨机器可跑）。基准脚本 `scripts/perf-bench.mjs`。Review 补遗：`writeProjectPermissionsFile` / `writeGlobalPermissionsConfig` 也显式失效缓存；被 abort 的权限转发轮询删除自己的 request 文件。
- **插件内存占用优化 Phase 1（2026-12-06，spec `spec/2026-12-06-memory-footprint-reduction.md`，零行为变化）**：① `observation-pack` 的 `identity` 不再常驻工具结果原文（只存元数据，落盘与构造占位符时从当前消息取原文），并在 `session_start` / `session_shutdown` 重置状态、`session_compact` 后按当前窗口裁剪出窗条目（差分测试后放弃 `session_tree` 重置——树导航后不再多发全文，见 DEVIATIONS #136）——200 条 × 100 KB 结果三轮投影后状态 190 KB，原先常驻 20.5 MB（−99%）；② `notes` 只为 pinned 且 ≤ 1 200 字符的笔记保留 `body`，目录缓存最多 4 个；③ `rules` 每次渲染每个规则文件只读一次（`renderRules` 返回 `rules`），`cachedRules` 只留 glob 子集，`session_shutdown` 清缓存；④ 四处模块级无界 Map（`cachedReads` 64、`agentsMdCache` 32、`globRegExpCache` 256、`projectIdCache` 64）经 `lib/bounded-map.ts#remember` 做 FIFO 封顶。回归测试 MEM-01～MEM-05 先红后绿。
- **`review` 编排去 LLM 化（2026-12-06，瘦身 spec Batch B / W-P3）**：隐藏 directive 从 10–12 KB 缩到 ≤ 2 KB（`REVIEW_DIRECTIVE_MAX_CHARS` = 2 000）——主模型只需 `subagent({ label, workflow: "<runDir>/workflow.js", … })` 一次，脚本由 pi-subagents 自己从文件读取（已安装的 pi-subagents 会拒绝模型传入的 `workflowScript`，旧写法已失效）；删掉 bash 校验仪式、`- [ ]` 表演、反引号/`$` 模板字面量限制与 parse-error 重试段。`pi_review_report` 自己把报告以 `display: true` 贴到聊天并持久化，模型只回一行确认——不再逐字复读。脚本生成器移到 `src/workflow-script.ts`，`directive.ts` 19.1 KB → 4.4 KB。
- **提示词与 Harness 瘦身 Batch A（2026-12-06，spec `spec/2026-12-06-prompt-and-harness-slimming.md`）**：
  - `goal`：`GOAL_MODE_SKELETON` 成为生命周期规则的唯一载体（补入独立审计与 `[Cn]` 证据要求，≤ 900 字符）；`goalPrompt` 只剩头 + 目标 + 用户 note + 一行提示（Sisyphus 风格压成三行）；sparse checkpoint 不再重复目标/note/codemode 行（三行，≤ 450 字符，压缩后由 resync 重发）；完整 checkpoint 保留目标 + note + 四条审计要点；`paused` 消息与 tweak 提示精简为正向协议，删除已下线的 `step_complete` 提及；审计员规则移入 `GOAL_AUDITOR_SYSTEM_PROMPT`，user prompt 只带数据。字节预算测试钉住上限。源码 17 228 B → 8 817 B。
  - `modes`：`auto_mode_system_prompt.txt` 4 379 B → 2 396 B——删掉进 Tier-3 前已被规则/`adjudicate.ts` 裁决的 ALLOW 明细与 `.bashrc` 等细目，修正「git reset/删分支不是不可逆」的误导表述（force-reset/force-push 需要用户明确意图）；`modeEventText` 只输出 `[PERMISSION MODE …]` 标记行 + `Plan file:`，纪律由 `MODES_MODE_SKELETON` 承接；**不再产生 `compliance` 事件**（被拦调用已以 tool result `{ block, reason }` 回到模型；kind 保留在 details 联合类型里供旧会话反序列化）。契约 CORE-STAB-01 / MODES-MSG-01 / GOAL-STAB-01 的 README 行与断言同步更新。

### Fixed

- **core-only codemode 判定只看代码**：`plan_ready` / `propose_goal_draft` / `pi_review_report` 迁入 codemode 后，参数里的散文与字符串转义（`\n`、`\"`）会让 `isCoreOnlyCodemodeScript` 误判为「不是 core-only」——plan 模式下 `/plan`、`/goals` 被硬拦，auto 模式下白走一次分类器（`update_goal` 的多行 `completionSummary` 早就受影响）。现在由一个 fail-closed 的词法器抹掉字符串、模板文本、正则与注释内容后只扫代码；拿不准的写法（未闭合字面量、可能是正则也可能是除号的 `/`）一律不算 core-only。同时把 `this` 与 `globalThis` 并列禁用：pi 把脚本当非严格模式箭头函数体求值，顶层 `this` 就是沙箱全局对象，`this["to" + "ols"].bash()` 原先会被判成 core-only。

### Removed

- `create_goal` 工具及其常量（`CREATE_GOAL_TOOL_NAME`）、`syncGoalTools()` 里的隐藏逻辑。
- `bash.waitFor`、`TaskOutput.filter`、`obs_recall.tail` / `obs_recall.context` 参数；`write` 的 `then_run` 覆写与 `ActionFusionOptions.writeOptions`。

### Removed

- **冗余清理 Batch 1（2026-12-09，spec `spec/2026-12-09-debloat-and-module-consolidation.md`）**：① **`outside-writes` 整套下线**——写 CWD 外文件不再做同步整文件备份、不再写 `.pi/projects/<id>/tmp/outside-writes/`、不再有 `📝 tracked outside-cwd` 通知，`/outside-writes`、`/undo-outside-writes` 命令与 `outside-writes-list` 面板删除；② **正则注入扫描 `injection-probe.ts` 删除**——工具结果含注入短语不再产生 `kind: "injection"` 的 `pi-modes-event`（骨架里的数据/指令隔离句保留，`path-safety` / `protected-writes` / `bash-path-check` 硬拦截不变）；③ **`/permissions import-cc` 删除**（一次性迁移工具；`/permissions` 只列规则与 session grants，`/model-profile` 不变）；④ **`Shift+Tab` 不再弹 `Mode: …` toast**（底部常驻栏展示模式，切换失败仍通知）；⑤ **goal 的 sisyphus 变体整体移除**——`/sisyphus`、`/sisyphus-set` 命令，`create_goal` / `propose_goal_draft` 的 `sisyphus` 参数与 focus gate，起草/tweak 提示词分支、widget 徽章、`Sisyphus mode` 文件行，以及遗留的 `step_complete` 工具（自首次 `syncGoalTools()` 起就一直隐藏，对模型可见面无影响）；旧磁盘文件头里的 `"sisyphus": true` 静默忽略，旧 `goal_created` 台账行仍可解析。

### Changed

- **compaction 单一日志（2026-12-09，同一 spec W-C5）**：不再写独立的 `cc-core-compaction` 遥测条目；每个周期终态（applied / served / discarded / fellthrough / infeasible / refused）连同 reason、origin、validated 与 `conflictEdit` / `summaryModelFallback` / `ledger` / `cutClass` / `summaryChars` / `tokensBefore` / `tokensAfter` / `computeMs` / `applyMs` / `waitedMs` 作为 `cc-core-compaction-metrics` 的 `event: "outcome"` 行写入（`on` 与 `shadow` 都写；阶段行仍只在 `on`）。`scripts/compaction-metrics.mjs` 与回放脚本兼容：outcome 行不计入阶段计数，也不被当作阈值观测。
- **`modes` 的 `readBranchMessages` 辅助函数删除**（`lib/session-branch.ts`）：注入扫描是它唯一的生产调用方。

### Added

- **工具使用率与 Schema 开销审计脚本 `scripts/tool-usage-audit.mjs`（2026-12-10，只读离线）**：`pnpm exec tsx scripts/tool-usage-audit.mjs [path…] [--days N] [--json] [--no-dedup]` 扫描本机会话日志（去重口径对齐 compaction 回测），按工具聚合调用次数、会话覆盖率、最近使用、错误率与 `source`（core-declared / core-override / core-codemode / builtin-or-other），统计 `bash` / `edit` / `write` / `TaskOutput` / `obs_recall` / `pi_review_report` 的可选参数命中率，并用 Fake `ExtensionAPI` 加载 `extensions/index.ts` 给每个 core 工具的 schema 计价（`schemaChars` / `estTokens` / `idleTurnTokens`）。输出只含工具名、参数键名、日期与聚合计数（INV-7），单测 `test/lib/tool-usage-audit.test.ts` 以合成 JSONL 校验口径并断言 JSON 与文本输出不含路径、会话 ID、CWD、消息正文或参数值。
- **Smart Compaction 阶段 2：带成本刻度的回测（2026-12-06）**：`scripts/compaction-replay.mjs` 拆为 core / economics / 入口三模块；新增跨机去重（同内容哈希折叠、同 session id 前缀链取最长、分叉取最长分支）、按模型窗口表的阈值解析（`--model-windows`，优先级 cli > 实测 metrics > 窗口表 > 原生上簇）、`--latency-profile`（消费 `compaction-metrics.mjs` 新导出的 `computeMsSamples`）、双轨模拟（Track A 对齐真实穿越评接管与阻塞，Track B 连续合成轨迹评压缩次数与成本）、经济量（额外未缓存 prefill、准备层裁剪标定的摘要器输入、USD 敏感性）、比例/提前量/自适应候选网格 `--sweep`、帕累托前沿与推荐、人类可读报告。顺带修正阶段 1 视图：补上 thinking 块与工具结果（此前只覆盖 ~40% 真实 usage，M8 ≈ 2.0 是视图问题而非生产估算器），Track A 在提议时像生产一样重切。本机语料：现默认 0.60/0.75 压缩频率为原生的 3.1×、白做 50%、相对原生 +7.9M token；锚在阈值的 25 K 提前量为前沿（1.11× 原生频率、接管 1.00、白做 0、−0.4M token）。默认值未改（O2 决策归用户）。Review `REVIEW-2026-12-06-smart-compaction-phase2.md` 四处已修：原生基线摘要器输入补自测裁剪比例（0.86）、lead-adaptive 钳到可行下界、Track A 消费 p90 延迟、aggregate 去重；修正后 lead-25k 相对原生 +0.3M（默认 +8.6M）。

- **`scripts/cache-backtest.mjs`**: scans the local pi session logs, attributes prefix-cache misses to the custom entries that landed between two requests (goal / modes events, compaction) and probes the cache TTL — the measurement behind the prefix-stability batch.
- **core-internal rule family (`extensions/core-tools/`)**: core's own bounded-effect tools — the goal lifecycle tools,
  `session_recall`, `obs_recall`, `pi_review_report` — and codemode scripts that only name them are allowed
  without the classifier or a prompt, in every mode (plan still rejects codemode first). A classifier outage
  therefore no longer stalls goal completion/pause. Explicit user rules win (`Core(update_goal)`, `Core*`,
  deny > ask > allow). Scripts touching any other tool, tool discovery, `models`, escapes or `constructor`
  keep today's classifier path. The goal drafting prompt now asks for `propose_goal_draft` as a direct tool
  call instead of inside a codemode script.
- **goal lifecycle tools move to codemode (goal tools diet v2)**: `update_goal`, `pause_goal`, `abort_goal`, `apply_goal_tweak`, `goal_question` and `goal_questionnaire` are registered with `exposure: "codemode"` — nothing in the tool list in any goal state; call them from codemode scripts (`await tools.update_goal({ status: "complete", completionSummary })`). `get_goal` and `propose_goal_draft` stay direct (plan mode rejects codemode, and goal creation must work from any mode). The declared tool set no longer changes across a goal lifecycle (it used to move 6–7 times per goal), and the always-on pair shrank from 2,847 to 1,214 chars per request and the declared core tool budget in a no-goal session from 13,997 to 12,364 (description + schema + guidelines + snippet, measured on both sides with the same script). The drafting-phase rules that tool visibility used to enforce are now execute-time gates (`validateNoDraftingPhase`, `validateDraftingInterview`) and every injected goal prompt names the codemode call form. The deprecated `draftId` parameter of `propose_goal_draft` is removed.

- **`obs_recall` selection (observation-pack)**: besides byte paging, `filter` (regex over the whole stored result, `context` lines around each match, default 2) and `tail` (last N lines); `offset` pages the selection; selected lines carry their 1-based number; a third protocol line `[selection: …]` reports coverage (`matched=N of M lines`). The placeholder now names the on-disk path of the original. Bad regex / non-positive tail come back as `obs_recall: <reason>` text. First header line and plain-paging `details` unchanged (XPKG-04). Motivation: in 30 days of session logs every recall paged the object start to end (median 2, max 4 round trips).
- **bg-shell: completion follow-ups are held while the agent is busy**: the status row still appears the moment a background task exits, but the `cc-core-bg-shell` followUp (which pi only delivers after the current run settles anyway) waits for `agent_settled` and is dropped when the model already read the result through `TaskOutput` — no more wake-up turn for information the model already has. Idle behaviour unchanged.
- **bg-shell: completions that come due together wake the model once**: one poll tick's (or one run's) worth of background completions is flushed as a single `Background tasks finished (N):` message (one line per task) instead of one follow-up each — Claude Code's drain parity; a single completion keeps its frozen message shape.
- **bg-shell: stall watchdog**: a background command whose output has not grown for 45 s and whose last line looks like an interactive prompt (`Continue?`, `(y/n)`, `Press Enter`…) is reported once — with its tail, a `TaskStop` pointer and the piped-input advice — instead of sitting until its deadline.
- **bg-shell check-pipeline exit guard**: when a bash command pipes a test/build/check command (`pnpm test 2>&1 | tail -25` and the like) without setting pipefail, that invocation's shell runs with `-o pipefail` (bash/zsh only), so the reported exit status is the pipeline's, not `tail`'s. Skips `grep -q`-style probes and commands that already set pipefail. 55.6% of check command segments in 30 days of session logs went straight into a pipe.

### Changed

- **pi 1.8.0 适配：转录外的模型用量计入页脚**：分类器（`kind: classifier`，note = 工具名）、压缩摘要器（`compaction`）、goal 审计器（`goal-audit`，note = goal id）每次调用都经 `sessionManager.appendUsage` 写成会话 `usage` entry，页脚成本、`/session` 与按模型统计都会算上（pi < 1.8 为 no-op）。
- **goal 成本记账新增 `usage` entry 通道**：run 期间 pi 记下的 `usage` entry（含 pi-subagents 以后用 `pi.appendUsage` 上报的子代理开销）计入 goal 的 tokensUsed / costUsed；`cache_warm` 不计。
- **依赖**：`@earendil-works/{pi-agent-core,pi-ai,pi-coding-agent,pi-tui}` devDependencies 1.7.0 → 1.8.0（peer 范围不变）。
- **notes 索引跨机合并**：同一项目在 vault 里所有机器的目录（`<机器>-<项目>`）一起注入，本机目录优先、同名笔记以本机为准；头部 `Directory:` 列出实际读过的目录。
- **BREAKING — notes 索引默认改读 agent-notes vault**：`notesIndex` 新增 `vaultDir`（支持 `~`），每个项目解析到 `<vaultDir>/<LocalHostName>-<项目>/`（项目名取 git 根 basename；home 目录 = `global-agent-config`）；pi 项目层 `~/.pi/agent/projects/<key>/memory` 这个默认目录与全局 `pinnedDir` 删除——两者都不设就不再注入；置顶笔记改为同目录里 `pinned: true` 的文件。pi 项目层里 570 条笔记已迁入 vault。
- **模块间解耦（架构整理批 2026-11-29）**：五条 extensions 之间的横向依赖改经 `lib/`——`isSubagentChildProcess` → `lib/subagent.ts`（goal 不再 import modes）；会话条目读取器 → `lib/session-branch.ts`（notes 不再 import modes）；core 自家工具清单 → `lib/core-internal-tools.ts#CORE_DECLARED_TOOL_NAMES`（mcp-gov 不再 import goal）；档位词表与 `clampToSupported` → `lib/effort-owner.ts`（modes 不再 import effort）；compaction 的 goal ledger 视图改由 goal 经 `registerCompactionLedgerProvider` 注册，compaction 不再读 goal 的磁盘文件。
- **模块整合（架构整理批 2026-11-29）**：`notes-index` 与 `session-recall` 合并为 `notes` 模块（笔记目录索引注入 + `session_recall` 工具，一个工厂、一篇文档；`notesIndex` 配置键不变）；`goal-entries.ts` 并入 `goal-record.ts`，`widgets/goal-notifications.ts` 并入 `goal-core.ts`；`lib/glob.ts` 挪进 `extensions/rules/`（唯一消费者）。模块数 16 → 15。
- **modes 状态改走消息层(Lane 2,前缀稳定性批)**:system prompt 里 modes 只剩常量骨架 `## Permission modes`(四种模式的契约 + untrusted-output 纪律,幂等注入),plan 块、ask/bypass 一次性提醒、被拦后的 compliance、注入告警、按模式过滤 skill 全部改为只追加的 `pi-modes-event` 消息(mode / compliance / injection);进入 plan 不再改声明集(`plan_ready` 始终声明、非 plan 下执行期拒绝);`modes-context` 只留最后一条的投影改写删除。至此 core 的 system prompt 在会话内完全静态(GOAL-STAB-01 + CORE-STAB-01 在真实宿主上钉住)。
- **goal 状态改走消息层(Lane 1,前缀稳定性批)**:system prompt 里 goal 只剩一段常量骨架 `## Goal mode`,激活块、paused 块、审计驳回段、未聚焦提示、压缩后 resync、过期 checkpoint 提示全部改为只追加的 `pi-goal-event` 消息(new kinds `active` / `paused` / `complete` / `aborted` / `resync`),历史消息不再被改写;续跑 checkpoint 改为「激活/恢复后第一条完整,每两条完整之间 4 条 sparse」。回测里 goal 相关的缓存失效(113 次 / $22.40)由此消失:整个生命周期里 system prompt 字节不变(GOAL-STAB-01 在真实宿主上钉住)。
- **注释大清扫（no-comments sweep，spec 2026-11-28-no-comments-sweep）**：`extensions/`、`lib/`、`types/`、`scripts/` 与全部测试共 **342 个文件、净 −6,697 行**（这些文件里的纯注释行从 7,194 降到 628）——文件头（spec ID + 设计决策块）、票号/日期/审查轮、步骤旁白、`IMPORTANT` / `do not remove` 类说教、只解释我们自己代码的注释。保留：license 与来源声明（vendored pi-bg-bash 版权、SoL-Pi / Claude Code port 行）、代码表达不了的外部约束（pi 的 `moduleCache: false`、`entry_appended` 对扩展不可见、dash 不认 `pipefail` 等）、公共 API 契约文档（`types/index.d.mts`）。零代码改动（TypeScript printer 去注释后逐文件与改前相同）。AGENTS.md 约定从「文件头注释即文档」改为「不写文件头、不写叙述；不变量写在 docs/ 和契约测试里」；`scripts/lint-comments.mjs` 新增「文件头超过 8 行」规则、扫描范围扩到 `test/`、日期豁免表从 60 条缩到 1 条。顺带更正 `docs/{en,zh}/modes.md`：`PERMISSION_MODES_INHERITED_MODE` 由 core 自己写入（父进程环境），不是 pi-subagents 生产的。

- **memory 模块的未发布改动作废**：索引紧凑化、写侧规矩、用户层退役、整合仅手动、召回边界触发、会话稳定注入、policy 精简——这些 Changed 条目描述的模块已在同一未发布周期内整体下线（见下方 Removed），仅存档。

- **BREAKING — `model-profiles.json` 的按模式 `skills` / `tools` 键移除**:技能清单不再随模式过滤(系统提示里的 skill 列表恒定),`tools` 本就是无调用者的死键;配置里仍写这两个键会被忽略并告警一次。plan 模式的工具限制一直由调用期门禁执行,不受影响。

### Removed

- **BREAKING — the memory module is withdrawn (spec 2026-11-28-notes-index)**: automatic extraction (agent_end review, turn_end corrections, shutdown/session_start drain), recall v2 selection and injection, LLM consolidation, the `memory_consolidate` / `memory_lookup` / `knowledge_search` tools, the hermes/Claude importers, the stats probe, the `/memory*` commands and panels, the bus `memory` field and the `memory-queue` disk layout are gone — 5,146 lines and 23 test files. The Obsidian vault under the user's global AGENTS.md is the memory system every agent shares; capture is the AGENTS.md discipline plus a nightly dream agent run outside core. Core keeps **index injection only**: the new `notes-index` module appends the notes directory's index (pinned notes first, then `slug — description` rows, 25K cap) to the system prompt at session start; the directory defaults to `~/.pi/agent/projects/<sanitize(git root or cwd)>/memory` and can point at the vault via `core-economy.json` → `notesIndex.dir` (`enabled`, `pinnedDir` alongside). `session_recall` moves out unchanged as its own module. The [C4] self-modification guard for pi's governance files (write/edit block, sha256 baseline warning) moves to `modes/protected-writes.ts` unchanged in behavior. Edits into the notes directory lose their approval carve-out and bash protection and follow the normal permission path. Old session files carrying `pi-memory-recall` / `pi-memory-status` / `cc-core-memory-stats` entries still load (new contract fixture); existing `~/.pi/agent/memory-queue/` and project `memory/` files are left on disk untouched. The two unreleased "Added" entries for `memory_lookup`/`knowledge_search` and the stats probe were dropped from this changelog because neither shipped.

### Fixed

- **权限边界评审修复(2026-12-06)**:① [C4] 自修改守卫只拦 `write`/`edit`,并在匹配前解析目标(`~`、cwd 相对、`..`、尚不存在文件的上层符号链接),read/grep/find/ls 不再被误拦;② auto 模式的 edit/write 对 Claude-Code 危险路径表(`.mcp.json`、`.claude.json`、`.vscode`、`.idea`、`.ssh`、`.gitconfig`、shell rc 等)弹窗,与 bypass 对齐,`isCcSafetyPath` 解析符号链接祖先目录;③ bypass 指示器跟随会话模式(恢复/继承)而非只看 `--permission-mode` flag,`--continue` 恢复的 bypass 会话不再被 mcp-gov 镜像拒绝 MCP 调用;④ web-gov 的 `deny`/`ask` `domain:` 规则覆盖子域(与预批准列表同口径),父域 deny 不再经预批准子域绕过;⑤ 顺手:compaction `reserveTokens` 表达式加括号(无行为变化)、`path-permission-match.ts` 删除不可达的 `~/` 分支与同值三元;⑥ 复查补修:web-gov `matchesRule` 与 `resolve` 共用同一域名匹配(deny/ask 覆盖子域),显式 ask 规则在子域上于 bypass 下不再被静默放行、ask 模式走 permission-ask;[C4] `takeBaseline` 与 `tool_call` 同读 `process.env.HOME`;regenerateNow 的 `selectCut` 补传四个业务边界信号;⑦ 回测工具 `scripts/compaction-replay.mjs` 保真度修复:速率自适应触发公式写反(慢会话 Turn 1 就预压,W2「朴素自适应严格更差」是它的产物)、`cutView` 按上次压缩的 `firstKeptEntryId` 切片并携带真实内容 + 四个边界信号、`sessionThreshold` 只取原生 entry 上簇(控制器草稿/手动 `/compact` 不再把 T_n 拉低 25–35%),含控制器提交的会话排除、V8b 用生产 `estimatePost` 在真实长度上算、穿越结算为 precommitted/fallbackSupply/fallbackWait/nativeFull + 原因码并新增 `m1b_takeoverRate`/`m6b_savedBlockingShare`,M8 真正评估 `estimatePost`;新增 `--tn`/`--keep-recent`/`--window`。本机语料复跑(11 会话/12 穿越):fixed-lead 系列 M1 1.00、白做 0.00;修正后速率自适应 M1 0.75、接管 1.00、白做 0.00。
- **core follows `--agent-dir` / `PI_CODING_AGENT_DIR` (pi 1.7.0)**: about twenty places spelled `~/.pi/agent` with `homedir()` (permission-modes.json, model-profiles.json, settings.json, the [C4] governance files, rules, compaction settings, bg-shell logs, pi-review.json, mcp.json, web-gov overrides, core-economy.json, the notes/project and session directories), so a moved agent dir left core reading and writing the default one — pi's own source warns about exactly this. All of them now go through `lib/agent-dir.ts#coreAgentDir()` (HOME read from `process.env`, so sandboxed tests keep working); `session_recall` also honors `PI_CODING_AGENT_SESSION_DIR`. Path setters accept `undefined` to unpin.

## 0.7.0 (2026-11-15)

### Added

- **bg-shell TaskOutput `block`/`timeout` 参数（E4）**：可阻塞等待运行中的后台任务最多 `timeout` 秒（默认 30，上限 600，超限拒绝；不带 `block:true` 传 `timeout` 拒绝），返回当前已积累的输出与完成状态；等待被用户插话打断时立即返回快照。不传参数时行为不变（已完成任务读取即认领）。
- **modes 计划模式会话状态（E13，CORE-17）**：计划模式的「计划→批准→执行」跨回合会话状态落地为 `PlanSession`，裁决事实、批准流、转发应答与计划外写入指令分流拆出独立模块。

### Changed

- 内部拆分（行为不变）：`extensions/goal/goal.ts` 2378→1022 行（entries/turn-usage/summary/settings/commands/tools 六面），`extensions/modes/index.ts` 1975→969 行（plan-session/adjudication-facts/approval-flow/forwarding-responder/outside-writes-commands 五面 + plan-flow 特征测试）。
- **bg-shell TaskOutput `timeout` 校验收紧（TR-1）**：`0`、负数与非有限值现在直接拒绝（"timeout is in seconds (not ms); must be a finite number above 0"）——此前 0/负数被当作普通读取并返回误导性的 "[still running after 0 s]"。
- **bg-shell TaskStop 去重（TR-1）**：对同一运行中任务的并发 TaskStop 只写一行 killed 状态（此前每个汇入进行中 kill 的调用都追加一行）。
- **review 状态武装收窄（TR-1，R11 后续）**：`running` 状态只在 review 指令消息真正进入回合时武装并对其回合对账——此前任何无关 agent 回合（用户插话、goal 续跑等）都可能把 `running` 提前复位为 `idle`（报告工具随后自愈，状态行会闪断）。
- **review run-cmd 同拍超时竞态（TR-1）**：子进程在超时定时器到期前已退出（同一轮事件循环）时，现在返回真实退出码而不是误标 `timedOut`（判定延一拍让 poll 阶段先递送退出事件；与 deadline 真正同时的极端窗口仍在，已文档化）。
- 真机验收收尾（rex + GLM-5.3-flash）：SR 批 H-SC-1~7/S3 全景之后，TR 批补齐 H-SC-7 真实 orchestrator run（全判据 PASS）、S3-MiniMax 与 OpenAI 兼容路径（PASS）、H-SC-6 真·死模型严格腿（PASS）；S3-GPT 因 CPA 代理无 gpt 后端记待证据。细节见 DEVIATIONS.md SR/TR 节与 `~/.cache/pi-core-acceptance/`（证据不入库）。
- 内部：`scripts/run-tests.mjs` 空测试目录跳过（此前会触发 tsx 全仓 glob 把 vitest 套件也卷进来）；`PlanSession.startExecution` 未用接口成员删除；modes 内重复 helper 合并；review/modes 尾随换行补齐。

## 0.6.0 (2026-11-15) — 清理加固批（CH）

### Changed

- **modes plan 模式只读判定放宽（E1，D-CH-4）**：三类此前被拦的只读写法放行——重定向到 `/dev/null`（精确匹配；`>/dev/nullx`、`2>/dev/null >out` 仍算写）、`git -C <字面路径> <安全子命令>`、`&&` 链中的字面 `cd <目录>`。同时 bash 路径检查（W3/W4/P1-4/旗标）沿 `&&` 链跟踪字面 cd，后续各段的相对路径按 cd 后目录解析——`cd sub && cat ../.env` 仍会命中 `Read(./.env)` 拒绝规则。非字面 cd（`$`/反引号/`~`/`-`/无参数）与 `;`/`||`/管道后的 cd 不放行。
- **modes classifier 不可用文案（E3）**：分类器不可用时直接给出不可用说明，不再包上「Permission … denied」框架和「加权限规则」建议；真实拒绝文案不变。
- **modes gitignore 提示改用 `git check-ignore`（E8a）**：本地权限文件的「加入 .gitignore」提示能理解模式写法（如 `.pi/`），不再只认整行精确匹配；git 不可用时回退旧行为。删除空转的 `ensureLocalPermissionsGitignored`。
- **bg-shell waitFor（E2）**：`"…" never appeared` 提示只在命令转后台那条路径保留；正常退出与报错路径不再追加。参数说明明确「不等待时省略，禁止占位值」。
- **bg-shell TaskStop 已结束任务（E5）**：对已结束任务调用 TaskStop 时状态行写真实结束状态与退出码（不再把 exit 0 改写成 killed），且不与完成行重复。
- **bg-shell 任务编号跨进程连续（E6）**：`session_start` 用会话状态行里的最大编号抬高计数器，同会话不再出现 bg-N 复用。
- **memory 超时原因（E7）**：选择器/ops 内部计时器超时上报 `timeout`（外部 abort 仍为 `aborted`），`/memory` 诊断可区分。
- **observation-pack CJK token 估算（E11）**：ASCII 按 /4、非 ASCII 码点按 1 计——`"中文测试"` 从 1 修正为 4；`estimated_tokens`、投影 `removedTokens`、bus `tokensAvoided` 数值变化，字段形状不变。
- **lib writeJsonAtomic 保留权限位（E10）**：未显式传 mode 且目标文件已存在时，临时文件继承原文件权限（手工设的 0600 不再被重写回 0644）。
- **review 旗标解析（R8）**：旧带值旗标不再吞掉下一个 `--` 开头的旗标——`/review --diff --lite` 现在正确设置 lite。
- **review `--no-spawn` 真干跑（R12，D-CH-3）**：PR 目标只取 `gh pr view`/`gh pr diff` 元数据，不再完整克隆；输出如实标注 workspace/rules/history 状态。
- **review bus 状态对账（R11，D-CH-2）**：运行失败/中断/未产出报告时 `review.status` 不再卡在 running——在 `agent_end`、`session_start` 与下一次 `/review` 入口三处对账复位，不新增总线字段。
- **run-cmd 超时加固（T1–T4）**：超时先 SIGTERM、2s 后 SIGKILL 升级；孙进程占住管道时有界排水后返回；计时器触发时子进程已退出则按真实退出码；`timeoutMs ≤ 0`/非有限值 = 不设上限（文档化）；新增结构化 `timedOut` 结果字段。
- **review directive 减重（E12）**：评审者共享提示行去重（默认全员 directive 15,311 → 11,363 字符，−26%），新增 `REVIEW_DIRECTIVE_MAX_CHARS` 上限钉住。
- 内部清理：bash 单次扫描（S1–S3）、adjudicate 去重（S4）、共享 `modelIdentityKey`（S6）、`check.mjs` 死分支与 `run-tests.mjs` 写死 zsh 移除（E8b/E9）、review 死代码与失真注释清理（R4–R7、R10）、memory inFlight 守卫隔离钉测（D1）。

### Fixed

- **review PR HEAD 重取失败不再静默放行（R2）**：重取失败视为硬错误（文案区分「重取失败」与「head 已移动」），不再带着过期工作区继续评审。
- **review 未跟踪大文件不再整读进内存（R3）**：超过 1MB 的 untracked 文件以占位 hunk + warning 计数呈现，不再把整个文件读入 diff。

## 0.5.1 (2026-11-14) — 回测加固批（BH）+ 小修批（FX）

### Security

- **modes 路径规则通配符修复（BH-S1）**：路径规则（deny/ask/allow，含 bash W4 deny 复用）中的单个 `*` 此前因正则转义缺失而**永远匹配不上**，只有 `**` 生效。修复后单个 `*` 按「单层通配」匹配（`./.env.*` 能匹配 `./.env.local`，不越过目录层级）。**注意**：若你配置过含单 `*` 的路径规则（例如 `Read(./.env.*)`），它们现在会开始真正生效——这是有意的收紧。
- **web-gov 主机名解析修复（BH-S2）**：webfetch 域名治理改用 `new URL()` 解析主机名。携带 userinfo 的 URL（如 `https://github.com@evil.example/`）一律不享受预批准列表（显式 `domain:` 规则仍按真实主机匹配，否则询问）；无法解析为绝对 URL 的输入一律询问（fail-closed）；IP 字面量按主机处理（`domain:` 规则照常匹配，预批准列表永不匹配 IP）。

### Changed

- `/compaction` 命令更名 `/smart-compact`（避开与原生 `/compact` 的相邻
  误敲；`status`/`mode off|shadow|on` 子命令不变，补齐 description 与参数
  补全）。pi 的 `RegisteredCommand` 无 hidden/alias 字段，旧名不做兼容
  别名，一次到位。
- **goal 用量记账降频（BH-E1）**：usage 事件改为内存累积，落盘收敛至三个
  时机（agent_end 有变化 / session 关闭 / 真实状态转移）——单次 run 的
  `pi-goal-state` 条目从 N 条降为 ≤1 条（50 回合实测 50→1），usage 事件
  不再逐条重写 `.pi/goals/<id>.md`、不再重扫磁盘。崩溃最多丢当前 run 的
  用量增量；落盘条目格式不变。
- **effort 优先级链修复（BH-E5）**：profile 切换模型时宿主会重置 thinking
  级别，此前被 effort 记为用户显式选择并永久压制 profile 的 effort 设置；
  现在模型切换引起的级别重置只做记账，不再覆盖 env pin / 显式选择 /
  profile 的优先级链。

### Fixed

- **goal 不再在 provider 持续报错时无限续跑（BH-R1）**：连续 2 次错误终止
  即自动暂停 goal（暂停原因携带错误摘要，建议检查 provider/额度后
  `/goal resume`）。回测曾出现 13 小时 2,241 次错误、1.11 亿 token 的失控
  续跑。
- **goal 审计超时不再泄漏 auditor 会话（BH-E6）**：audit 超时后即使
  auditor 的 prompt 永不返回，会话也会被恰好一次地释放。
- **memory 密钥探测恢复正确作用域（BH-R2）**：探测只对记忆层路径生效
  （此前对一切 write/edit 生效，双机回测误拦 12 次）；edit 只扫描传入的
  新文本——记忆文件中原有的疑似密钥内容不再阻断一次干净编辑。
- **memory 队列跨项目记录可过期（BH-E2）**：过期判定（尝试上限 + 记录
  年龄）提前到项目路由跳过之前——跨项目记录不再被永久跳过、每次启动都被
  改名成新 pending 文件（回测：6 个文件、最老 37 天）。
- **bg-shell 显式 timeout 不再关闭 120 s 自动转后台（BH-R4）**：超 120 s
  仍转后台，显式 timeout 变为该后台任务的截止时间；小于阈值的 timeout 仍
  按前台超时终止；`sleep` 豁免与 waitFor 行为不变。timeout 参数描述改为
  "Seconds (not ms)"（不猜单位）。
- **then_run 新增 600 s 默认超时（BH-R5）**：挂住的命令不再同时卡死整个
  turn 与该文件的融合队列；超时错误提示改用后台 bash；工具描述不再建议
  start/restart。
- **observation-pack 三项（BH-E3）**：`obs_recall` 结果不再被重复打包成
  嵌套包；占位 ledger 行每对象每进程只写一条（此前逐请求追加，单会话
  ledger 曾达 43MB）；context 投影任何一处抛错都 fail-open，不再阻塞回合。
- **modes mv/cp 不再因无关 deny 规则被一律拒绝（BH-R3）**：只有
  `-t/--target-directory` 视为改变目标；其余旗标剥离后按裸位分析；未识别
  旗标改为询问而非拒绝；`ssh … <<EOF` 的远端 heredoc 正文不再被当成本地
  命令解析。
- **auto 模式组合命令不再绕过 soft_deny（BH-R6）**：allow / soft_deny 规则
  改为逐 shell 段匹配——`git reset … && npm test` 不再因 `npm test` 在
  allow 里就整条放行；命令替换存在时不快速放行。
- **modes 对敌意配置与故障鲁棒（BH-R7）**：配置数组中的非字符串元素不再
  让所有 bash 调用 fail-closed；裁决器抛错转为可读拒绝原因；模式切换失败
  有通知不再静默崩溃；bus 单个监听器抛错不再影响其他监听器（发布仍同步）。
- **modes setMode 竞态收敛（BH-E4）**：快速连按 Shift+Tab 时只有最新请求
  执行副作用；模型未变化时跳过 setModel（也避免连带的重置 thinking）；
  路经 plan 的切换不再留下 plan.md。
- **auto 模式 soft_deny 规则赢过 allow 规则（BH-R6 修订）**：某段命令同时
  命中 autoMode.allow 与 autoMode.soft_deny 两个清单时，此前仍被快速放行
  （allow tier 先于 soft_deny 判定，与 auto-rule-match.ts 头注释
  "soft_deny wins" 相悖，发版前双轴审查发现、承自更早版本）；现 soft_deny
  强制询问，allow-only 命令的快速放行不变。
- **effort 手动切模型不再覆盖档位选择（FX-2）**：经 `/model` 或 ctrl+p 手动
  切换模型时，宿主在切换内部重置 thinking 级别，此前被 effort 监听器采纳为
  显式选择——覆盖 `/effort` 选择、使 profile `:effort` 失效、偏离
  `PI_CORE_EFFORT` 钉死值。现在所有宿主切模型途径（不限 profile 驱动）都会
  把该重置识别为切换所致：确认切换后自动清除过期 profile 槽，并恢复 env
  钉死值或显式选择（新模型不支持的档位由宿主钳制）。已知残余：在模型选择器
  里重选当前模型时宿主不发 `model_select`，core 无法识别（宿主侧限制，见
  DEVIATIONS FX-2）。已知退化：外部扩展抢先注册 thinking_level_select 处理
  器并卡住分发时，重置仍被采纳（与修复前一致），已由单测钉住。
- **review 子进程命令全部加时限，/review 不再无限挂起（FX-1/FX-5）**：
  本地 base fetch 硬上限 15s 且 `GIT_TERMINAL_PROMPT=0`，超时/失败回落本地
  `origin/<base>` 并记区分 "timed out"/"failed" 的非致命 diffWarning；PR
  路径的 gh clone / https clone 兜底（120s）、PR head fetch（60s）、
  `gh pr view`/`gh pr diff`（60s）同样封顶——此前私有仓库在 gh 不可用时会在
  凭据提示上永久挂起。常量硬编码不可配置；同时关闭长期红的
  review-degradation 测试项（BH-10 / #131，三用例改临时目录隔离 + spy 断言
  零 fetch）。

## 0.5.0 (2026-11-11) — Smart Compaction(SC,spec 2026-11-08-smart-compaction-takeover.md)

### Changed — compaction default takeover ON (user-approved 2026-11-10)

- `extensions/compaction` 默认 `mode:"shadow"` → `"on"`:用户显式批准
  (DEVIATIONS SC-1 恢复条件②)。**user override,非 gate 通过**——跨机
  合并回放 M1=39/50=0.78<0.90 事实保留、真机 H-SC 待证据清单保留
  (DEVIATIONS SC-3)。自动降级不变(原生禁用→shadow、conflict-edit→
  shadow);回滚一行 `PI_CORE_COMPACTION=shadow`。新增 settings 测试钉住
  default-on。
- 移除 `SC_DEBUG` 调试探针(index.ts 6 处 console.error;仅调试输出,
  无行为影响)。


- **新增第 14 个模块 `extensions/compaction`**:接管式智能压缩控制器。
  - 后台与主对话并行预生成摘要(`precomputeRatio` 启动),在安全边界
    (POL-07:`turn_end`/`agent_before_settle`,排除 length/error/aborted 与
    待恢复窗口)以 boundary draft 提议落盘;以宿主分支上的 nonce 对账确认
    (`ready → proposed → committed/lost`),快照仅在确认时消耗。
  - 容量优先切点(合法边界复刻宿主规则 + user/idle-gap/run-closed/
    goal-step/git-commit/verified 语义信号打分)与 POL-09 联合可行性。
  - 确定性台账(≤12 000 字符,六级降级阶梯,Tier A/B 自检):goal 复用
    goal 模块格式化器、rex-flow 只读 board(发现+两步关联,串项目诱饵
    不进台账)、用户指令 standing/normal 分类与跨轮指针携带。
  - SUM-04 双层校验闸(逐子调用 + 装配后;E3 空摘要/截断/reasoning-only
    拒绝)、V8a 硬容量闸(overflow 更严)、FB 兜底供稿腿(单一总 deadline)。
  - `lib/compaction-seam.ts`:goal/modes/memory 压缩钩子在 draft 路径
    恰好触发一次(原生路径行为不变)。
  - 配置 `~/.pi/agent/core-compaction.json` + `PI_CORE_COMPACTION` +
    `/compaction [status|mode …]`;ST-01 遥测 entry `cc-core-compaction`。
  - **默认 `on` 发布**(曾按发布门槛 M1<0.90 临时以 shadow 发布,
    2026-11-10 用户显式批准回 on,见 DEVIATIONS.md SC-1);
    BLK-1…5 阻断性用例 7/7 全绿(真实 AgentSession)。
- 升级金丝雀 +3:SC-HOST-03(draft 提交覆盖 entries 语义)、H3(draft 落盘
  无 session_compact)、H12(length 恢复谓词)。

### Added — compaction runtime measurements (2026-11-10)

- 新增 `cc-core-compaction-metrics` v1 元数据插桩（仅 on），记录预压启动、
  就绪、提议、确认提交与原生兜底的时间/token/阶段，不含正文；不改 ST-01、
  压缩参数、settings 或 env。新增本地只读聚合脚本
  `scripts/compaction-metrics.mjs`，区分实际提前接管率与回放 M1，不虚报发布门槛达成。

### Fixed — compaction boundary accounting (2026-11-10)

- 同一宿主边界 observation 后提议不再重复推进回合计数；冷却单位/参数和
  回放行为保持不变。goal 末回合压缩漏续跑疑点经真实宿主证伪，新增 8 个
  goal 生命周期契约用例，生产 goal 逻辑不改。

### Fixed — compaction pre-release review (2026-11-11)

- 摘要计算期间发生的 `context_edit`/原生压缩不再被误并入快照基线——输入时
  固定 `branchPathIds`，中途编辑命中被压区时 V4 discard（regenerate 腿同步
  补 V1/V4 校验），防止把已被修正的旧内容重新带回上下文。
- 台账指令跨轮携带自身来源后缀 `[#entryId @time]`；无来源旧行折叠地板为
  头部保留、不再生成死指针 `[# @?]`；LED-08 自检覆盖新指令与继承指令。
- `<read-files>`/`<modified-files>` 段同样中和台账标签——LLM 输出中的伪造
  `<cc-core-ledger>` 块不能遮蔽真块污染下一轮继承。
- `SC_DEBUG` wait-path 日志原为白名单元数据修复，发版时进一步将 SC_DEBUG
  探针全量移除——调试面不再可能写出摘要正文（INV-7）。

### Fixed — compaction review Batch D (2026-11-10)

- **D1（修复 review-fix B1 引入的回归）**:多行用户指令让 LED-08 台账自检
  永久失败——B1 把指令内换行渲染成续行缩进,而自检仍用原文做
  `block.includes`,任何含换行的指令都会判 missing → draft 被丢弃、预生成
  三次后降级。自检改为走与渲染同一条管线(clamp → 续行渲染 → 标签中和,
  然后取前 40 字符);契约回归:stop 对照用例改用多行 prompt。
- **D2**:off 模式违反 G5("与未安装字节级一致")——FB-08 原生摘要审计在
  off 下仍写遥测并 notify。现在 `session_compact`/`session_compact_failed`/
  `agent_settled` 恢复标记在 off 下全部早退;shadow 保留审计(SC-5)。
- **D3**:`launchCompute` 在 `tn === null` 时静默 return,phase 永久卡在
  computing(INV-5 短路后续所有边界)。现在走 `onComputeFailed("no-threshold")`
  正常 refused+冷却;外层 catch 加代际守卫,旧代异常不再误伤新代。
- **D4**:伪造台账块遮蔽真台账——最终摘要的 narrative 段是 LLM 输出,回显
  用户文本里的 `<cc-core-ledger>` 块会让 LED-02b 继承与 run-id 提取先命中
  伪造块。现在 narrative 先经 sanitize 中和,两个解析点统一取**最后一个**
  完整 v1 块(`lastLedgerBlockBody`;未知版本仍忽略,INV-9)。
- **D5**:降级阶梯 ⑤ 对 goal 行整行 clamp,长 id 时会把 status 截断
  (LED-01⑤ 身份字段永不钳)→ `tierA-status` missing 永久丢弃。新增
  `clampGoalLine`:id/status 前缀逐字保留,只钳 objective 段。
- **D6**:指令中段出现的 `[#id @time]` 字面文本被误判为折叠指针,原文
  丢失且 entryId 被伪造。指针识别现在锚定行尾(折叠行两种形态指针都
  在行尾,合法解析不受影响)。
- **D7**:若干 P2 健壮性——regenerateNow 失败走 fellthrough 而非
  discarded(不再误清 ready 快照);`onOverridden` 只在 proposed 相位生效;
  验证 provider 抛错即使扫描兜底有数据也标注 unavailable;⑥ 指针按隐藏
  项实际归属写 .pi/goals/ 与/或 board,不再与格式器自带 `... and N more`
  双计;focused 不在 goalsById 时不再误报 open。

### Fixed — compaction review Batch C (2026-11-10)

- C1 deadline timer 泄漏(wait/regenerate 两处 clearTimeout + abort listener
  removeEventListener);C2 新提议清除陈旧 sessionTreeSinceProposal;C3
  agent_before_settle 与 session_before_compact 入口先对账;C4
  hardFitRatio 允许 1.0(0<v≤1);C6 护栏(wiring 恰 2 处 setTimeout、BLK-3
  扩为任何 ccCore compaction 禁写、off 模式零痕迹集成用例、INV-7 遥测
  无正文哨兵断言);C8 shadow 语义文档对齐 + SC-5 偏离记录。


### Fixed — compaction review P0/Batch A (2026-11-10)

- **A1 POL-07 接线（P0,rework R1 定稿）**:提议路径此前算出 applySafe 即弃、
  tryPropose 写死 `true`,length 边界上 ready 快照会落 draft 吞掉原生恢复;
  现在 stopReason 以会话 branch 为权威(`ctx.sessionManager.getBranch()` 倒序
  扫最后一条 assistant;turn_end 直接用 event.message,agent_before_settle
  从 branch 读),`length` 永不提议,未知停因保持 fail-closed。契约钉住:
  test/contracts/compaction-length-boundary.test.ts(recoverable / non-
  recoverable / stop 对照三场景)。
- **A2 served 转移**:供稿腿消费快照后相位转 idle——重新预压缩,不再对已
  消费 draft 复提议;遥测 outcome `served`(origin native-backfill)。
- **A3 overridden 上界**:会话内累计 `OVERRIDE_DEGRADE_AFTER = 2`(state.ts
  导出常量,与 conflictEditDegradeAfter 同族;无 env 缠——未登记契约的环境
  变量禁止;commit 不清零,仅 session reset 清零)次 lost(overridden) 后
  降级 shadow;每次 overridden 写 APP-08
  discarded 遥测(reason:"overridden");同批修正 conflictEditTotal 跨会话
  泄漏(reset 现在清零两个降级计数)。DEVIATIONS SC-2 增补在案。

### Changed — W1–W5 review fixes P0/P1/P2 (2026-11-08)
- **P0-1（Breaking，safety 档）allow 规则不再匹配带命令替换/敏感重定向的命令**：`git status $(rm x)`、``git status `rm x` ``、`git status > ~/.zshrc` 此前命中 `Bash(git status:*)` 即静默放行（ask/auto 也不问）；现在落回 passthrough 由各模式默认逻辑处理。CC isSafeHeredoc 已移植：`git commit -m "$(cat <<'EOF'…EOF)"` 形态豁免（引号分隔符 + 行级闭合 + 剩余字符白名单 + 参数位要求，4 个测试钉住）。迁移：被影响的命令会开始弹窗——按需批准或 `bashPathChecks: "deny"`（保留 W4、关闭 W3+P0-1+P1-4）；双机 14 天 11251 条历史回放实测新增询问 0。
- **P0-2/3 引号字面量参与判定**：`cat ".env"`（W4 拒）、`rm ".git/index"` / `echo x > ".zshrc"`（W3 弹）不再绕过；引号内含 $ ` \\ 或非整段引号仍不透明（fail-open），ssh 远程串不受影响。
- **P1-1 融合命令纳入检查**：`edit { then_run: "cat .env" }` 现在被 Read deny 拒、bypass 下 `then_run: "rm .git/index"` 弹窗（与主 bash 命令同套 W3/W4/P1-4 检查）。
- **P1-2 mv/cp 全位置参数**：`mv .git/index /tmp/x`、`cp .git/config /tmp/x` 现在弹窗（源参数也检查）；install 保持 destination-only（CC 不收录，DEVIATIONS）。
- **P1-3 sed 提取器补全**：`-i.bak`/`--in-place[=s]`/组合短选项识别为 in-place；文件参数=脚本之后全部（多文件 sed 全查）；`-f` 脚本文件参与校验、`-e` 表达式跳过（CC PATH_EXTRACTORS.sed 对照）。
- **P1-4（safety 档）bash 写 pi 自身保护路径弹窗（所有模式）**：`echo x > ~/.pi/agent/permission-modes.json`、`rm ~/.pi/agent/rules/*` 等命中 [C4] 保护集时弹窗（bypass 含；plan 硬限制优先不降级）；动作是弹窗非硬拦（启发式检测、只读 cp 备份也会命中、留人工出口）；write/edit 的 [C4] 硬拦不变。开关配置键本身在被保护文件里，agent 无法用 write/edit 改掉。
- **P2 deny/ask 对齐包装器与子命令**：SAFE_WRAPPER 五形态对齐 CC（bare `nice`、`nice -N`、`time`、`stdbuf -o0`、`timeout` 含长/短 flag 白名单值与 `--` 透传）——`nice rm x` 现在命中 `Bash(rm:*)` deny；deny/ask 方向展开 `$()`/反引号子命令（单层近似，`(...)`/`{...;}` 为已知差距）。
- **safety 档语义扩大（文档）**：现为「W3（bypass 写目标弹窗）+ P0-1 allow 收紧（所有模式）+ P1-4 保护路径弹窗（所有模式）」；`deny` 档仍仅 W4。parity golden：+3 新 case，旧 case 零漂移。
- **flash 对抗审查二审修复（同日）**：P0-1 敏感重定向检查改用 W3 同源 tokenizer（堵 `2>file`/`>>file` 贴连与引号空格目标）；mv/cp 带 pre-`--` 旗标按命中处理（CC COMMAND_VALIDATOR parity，`-t`/`--target-directory` 藏目的地失效；install 豁免 `-m 644` 常见合法形态）；裸 `Bash` allow 规则纳入 P0-1 硬化；`--` 后停止 flag 解析（sed `-- -i` / find `--` 语义修正）；W5 开关单源化穿透判定链；复合命令压制形态测试钉住（`echo x > /tmp/log; echo y > ~/.zshrc` 第二段不弹——刻意近似残余，见 DEVIATIONS #134）。

### Changed — bypass CC-alignment gaps W1–W5 (2026-11-07)
- **W1 family 默认 ask 在 bypass 下自动放行**：MCP 首见工具 / web-gov 非预批域名此前在 bypass 下仍弹 first-seen/审批窗（family 合成的默认 ask 被当显式规则）——CC 的 bypassPermissions 只对**用户显式配置的 ask 规则**弹窗，现对齐；family 有显式 ask 规则时仍弹。
- **W2 bypass 敏感路径集合扩为 CC 全集**：edit/write 的 1g 检查从窄集（.git/.env*/密钥）扩到 CC `DANGEROUS_FILES/DIRECTORIES` 全集（.gitconfig/.bashrc/.zshrc/.mcp.json/.claude.json/.vscode/.idea/.claude 等，大小写不敏感，含 .claude/worktrees 结构例外与 symlink 双检）∪ pi 额外（.env 前缀、id_rsa/id_ed25519/credentials、.ssh/.gnupg）。行为变化：bypass 下 edit `~/.ssh/config` 等现在弹窗（旧为静默放行）。
- **W3 bash 写目标安全检查（仅 bypass）**：重定向目标或写命令（tee/cp/mv/rm/install/touch/mkdir/rmdir/sed -i）参数位命中敏感集合时弹窗；分词+结构化判定（非正则），引号/变量/通配/ssh 远程串不透明，fail-open；复合命令其余段非只读时不触发（CC 近似，交由整体审批）。
- **W4（Breaking）Read/Edit deny 规则开始作用于 bash 路径类命令**：读类命令（cat/head/grep/ls/find/sed 非 -i 等）的路径参数对 `Read(...)` deny 规则、写/建类（rm/mv/cp/touch/mkdir/sed -i）与重定向目标对 `Edit(...)` deny 规则，命中即**整条命令拒绝**（所有模式、bypass 免疫）。迁移说明：此前 `cat .env` 绕过 `Read(./.env)` deny（read 工具会拒、bash 不会）——现在一致拒绝；你的 `.env.example` 若被 `Read(./.env.*)` 盖住，bash 里 `cat .env.example` 也会被拒，建议收窄规则（如去掉 `./.env.*` 或改精确列举）；`.git/**` deny 视意图收窄到 `.git/config` 等。pattern/flag/ssh/变量参数不触发。
- **W5 快速开关**：环境变量 `PI_CORE_BASH_PATH_CHECKS` 或 `~/.pi/agent/permission-modes.json` 的 `bashPathChecks` 键（四档：`all` 默认 / `safety` 仅 W3 / `deny` 仅 W4 / `off`；env 优先）控制 W3+W4，改配置免 `/reload` 即生效（env 仅对新进程生效）；关闭后行为与本次改动前完全一致。W1/W2 不受开关影响。
- adjudication-parity golden 重 pin：新增 W1×2/W3/W4 四个 bypass case，旧 case 除 W2 扩集的一个 edit 敏感 case（预期变化）外零漂移。

### Added — questionnaire dialogs report blocked status to the terminal (OSC 7501) (2026-11-03)
- goal questionnaire 全家族（含 propose_goal_draft 的 Confirm / Continue Chatting 对话框与 goal_question/goal_questionnaire 工具）通过 pi 1.5.0 的 `ctx.ui.custom` `blocked` 选项上报「等待用户输入」——Rex/Ghostty 等 agentic inbox（OSC 7501 Program Status 消费端）现在能在 goal 确认等待时正确显示 blocked 并提醒，不再错过确认消息。message 携带问题标题（单问）/ 问题数+首问（多问）。`lib/overlay.ts` 的 `showComponentOverlay` 新增 `blocked` 透传（inline 组件生效；overlay 形态 pi 上游忽略——plan approval 浮窗暂为盲区，待上游支持）。旧 pi host（<1.5.0）运行时无害忽略该字段。

### Fixed — goal audit events are view-only (2026-11-02)
- `GOAL_AUDIT_ENTRY`（started/passed/approved/rejected）全部加 `details.viewOnly` 并由 goal 的 context handler 从模型请求中剔除——审计结论此前同时走 tool result 和 custom message 两条通道进模型上下文（auditor 报告全文下一轮重复注入，还可能诱发模型"回应" auditor 多跑一轮）；现在单通道走 `update_goal` tool result，UI 渲染不变（compact 图标行 + ctrl+o 全文）。旧 transcript 中无标记的历史 audit 消息保持模型可见（向后兼容）。

### Breaking — bypass semantics aligned with Claude Code (2026-11-02, P1)

### Fixed — bypass no longer scans bash commands for sensitive paths (2026-11-03)
- 昨日 P1-A 的 1g 实现超出 CC:`commandSensitive`(bash 命令引用 `.git`/`~/.ssh`/`.env*` 即弹窗)在 bypass 下拦截了 `ssh -F ~/.ssh/config`、`grep ".git"`、`find -name ".env.example"` 等常规工作流。CC 的 1g safetyCheck(`checkPathSafetyForAutoEdit`)只覆盖 edit/write 工具路径,bash 危险检查在 CC 属于 auto/yolo classifier(bypass 不跑)。已删 bypass 分支的 bash commandSensitive 检查,保留 edit/write pathSensitive(逐字对齐 CC);parity golden 移除对应 case(55 cases)。
- **bypass 判定序重排**(CC `permissions.ts` 1a/1d → 1f/1g → 2a):显式 deny 规则、显式 ask 规则、敏感路径检查(`.git/`、SSH 密钥、`.env*`,edit/write 目标或 bash 命令引用)在 bypass 下**仍然拦截/弹窗**;其余一切静默放行。此前 bypass 是第一个分支,连 deny 规则的调用也直接批准 —— 该行为已废弃。对其余三模式(ask/plan/auto)重排是 no-op。
- **codemode 父级循环断路器(D1b)在 bypass 下完全豁免**:同参数嵌套调用不再在 20 次后断路(CC bypass 无循环防御,脚本的轮询/重试是合法形态);同批字节相同 follower(D1)在所有模式仍然拦截;非 bypass 模式 D1b 阈值仍为 20。
- adjudication-parity golden 重 pin:新增 4 个 bypass × (deny 规则/ask 规则/敏感路径) case,旧行为零变化(纯新增 diff)。

### Added — Claude Code approved-list import (2026-11-02, P2)
- `/permissions import-cc [--dry-run]`:读取 CC 三层 settings(`~/.claude/settings.json` → global、`<cwd>/.claude/settings.json` → project、`.claude/settings.local.json` → local)+ 历史 `~/.claude.json` `projects.<cwd>.allowedTools`(→ project)。规则映射:`Bash/Read/Edit/Write/Grep/Glob(...)` 原样、`WebFetch(domain:..)` → `webfetch(domain:..)`(web-gov)、`mcp__srv__tool` → `mcp(srv_tool)`(mcp-gov)、裸工具名工具级(pi 无该工具则惰性并注明);无法解析的规则进 skip 报告。dry-run 只打印计划;真实导入幂等(已存在跳过)。

### Changed — pi 1.6.0 compatibility (devDeps matrix)
- devDeps 全量矩阵 1.5.2 → 1.6.0（pi-agent-core / pi-ai / pi-coding-agent / pi-tui）；peerDeps `<2.0.0` 不变。适配点仅一处 breaking：pi-tui 1.6 组件 `render()` 返回 `readonly string[]` 且 `Container` 缓存同一数组——`bg-shell` 的 taskList 转发与 `plan-approval-dialog` 的 markdown 行缓存改为 `readonly string[]` 签名（纯转发/只读，无复制需求）；其余（`pi.exec` 信号退出码 128+N：bg-shell 走自封装 spawn 不受影响；RPC `session_start` 双发修复：契约套件全绿）零触及。三门禁 + 升级金丝雀全绿（test 1138 pass / contracts 108+4todo / canary 5）。

### Changed — pi 1.5.2 compatibility (devDeps matrix)
- devDeps 全量矩阵 1.5.0 → 1.5.2（pi-agent-core / pi-ai / pi-coding-agent / pi-tui，四项同升）；peerDeps 范围 `<2.0.0` 不变。1.5.1/1.5.2 无新增必选 ExtensionAPI、无扩展面 breaking（GrepOperations.readFile 回调变更与 `tools: []` 省略均不在本仓使用面），**零代码适配**；transitive `@earendil-works/pi-mcp` 随 pi-coding-agent 1.5.2 升至 1.5.2（曾因 node_modules 内 10-22 手动残留的 1.4.0 真实目录遮蔽 pnpm 解析、致 pi-host-semantics bun 场景 `validateMcpServerConfig` 导出失败——已删除重建链接）。三门禁 + 升级金丝雀全绿（contracts 108 passed，pi-host-semantics 修复后完整跑通）。

### Changed — pi 1.5.0 compatibility (devDeps matrix)
- devDeps 全量矩阵 1.4.0 → 1.5.0（pi-agent-core / pi-ai / pi-coding-agent / pi-tui，四项同升）；peerDeps 范围 `<2.0.0` 不变。适配点：`Type` 导入从 pi-ai 迁至 `typebox`（pi-ai 1.5 不再 re-export TypeBox）；goal 的 `StringEnum` 复刻为 typebox `Type.Unsafe`（pi-ai 版返回 pi-schema `Schema`，与 defineTool 的 typebox `TSchema` 泛型断链，wire shape 逐字节等价）；modes fake host 的 `ExecResult` 补 1.5 新增的 `truncated` 字段。三门禁 + 升级金丝雀全绿（pi-host-semantics 19 项红绿灯通过）。

### Added — notification CC-ification (2026-10-20 prototype decision)
- All ten core-owned `display: true` custom messages now render in the Claude Code visual language instead of pi's native `[customType]` box. Two new presentation modules: `ui/cc-rows.ts` (shared primitives — command bar / `⏺` summary / `⎿` body, the single source for the family, review's v0.8.5 flat-card language generalized) + `ui/cc-panels.ts` (per-type content shapers + one `pi.registerMessageRenderer` call per customType from the assembly entry).
- Command-panel family (bar + `⏺` summary + `⎿` body): `pi-core-status` (`/core` panel + `/core exposure`), `pi-memory-status` (`/memory` + both import reports), `pi-review-agents`, `model-profile-list`, `permissions-list`, `outside-writes-list` (`/outside-writes` + `/undo-outside-writes --list`), `pi-rules-list`.
- Special forms: `modes-execute` renders as a synthetic user bar (`Execute the plan now — N steps (plan approved)`) + steps block; `plan-complete` a single `⏺ Plan Complete ✓` terminal row; `pi-rules-activate` a dim `⎿` block (steer injection de-emphasized).
- The command-bar text rides new `details.command` display metadata on core's own send sites — the model-visible `content` string is byte-identical (display-layer red line). Unparseable shapes degrade (no `⏺` head / no bar), a throwing shaper falls back to pi's native box, and long bodies clip with a `ctrl+o` hint driven by the host's global expansion toggle (no per-card fold state). Only standard theme tokens are consulted, with one deliberate exception: the command-bar background is the CC user-bar constant `rgb(55,55,55)` (CC themes blank `userMessageBg`; same call as review's commandEchoRow).
- goal/review's own renderers (`pi-goal-event`, `pi-goal-audit-event`, `pi-review`) are untouched; `notify(info)` dim status lines stay as-is (user decision).

## 0.4.0 (2026-10-23)

### Added — cherry-batch3 (B4 MCP declaration economics, tier 1)
- `/core` panel now shows measured per-request tool-declaration volume (per MCP server + peak), from a fail-open `before_provider_request` meter (`extensions/mcp-gov/declaration-meter.ts`, dialect-tolerant: flat / Bedrock toolConfig / Google nested forms).
- `/core exposure <server> <tier>` switches a server's declaration tier in the global `mcp.json` (4 tiers; `codemode-deferred` normalizes to `codemode`), atomically, refusing project-level overrides; takes effect after `/reload` or restart.
- Recon report `docs/{en,zh}/b4-declaration-recon.md` (GO verdict: one direct exa server ≈ 1,343 tokens per request).


### Changed
- **Toolchain: bun → pnpm**: `packageManager` pinned to `pnpm@10.27.0`; `bun.lock` removed (gitignored against recurrence, same posture as package-lock.json) and replaced by `pnpm-lock.yaml`; `scripts/check.mjs` now resolves `node_modules/.bin/tsc` directly (was `bunx tsc` — no PATH or package-manager runtime dependency); docs/AGENTS command tables updated bilingual. Historically bun came with the SoL-Pi migration; scripts were always plain node.
- **Builtin rule set removed** (was: sources-and-references / mcp-tool-use / search-channel): user preferences do not belong in a published package — the exa-hardcoded search-channel entry was noise for any user without that MCP server. The three rules migrated to the user's own `~/.pi/agent/rules/`. The `builtin://` scope MECHANISM stays in the engine (SCOPE_PRIORITY); no builtin dir is wired. `[C4]` already protected the rules dir from agent self-writes — the migration is a manual step by design.
- **Effort write-time clamping (B5)**: unsupported thinking levels clamp to the nearest supported tier (equidistant → lower; off always legal) instead of being refused — the /effort command, the --effort flag, and mode profiles all share one clamping semantic; an unresolvable model keeps the reject. The profile path previously wrote unvalidated.
- **Memory write-root carve-out realpath-tightened (B8)**: a symlink alias inside a write root no longer rides the approval skip (fail-closed; dangling aliases rejected; new files and brand-new projects resolve via nearest-existing ancestors). The path-matching posture is documented: a convenience layer, not a sandbox.
- **Contract pin (B6)**: AgentEndEvent has no willRetry (compile-time pin, red only in the check gate); the three compaction events do carry it. Guards deferred to a recorded activation review.

### Added
- **Truncation dual verdict (B1)**: `lib/truncation-verdict.ts` distinguishes context-clamp from output-limit on `stopReason: "length"`; the modes turn_end handler now publishes one guidance notice per truncated turn — truncation is never a silent success.
- **Live JSONL reads (B2)**: `lib/live-jsonl.ts` — committed-prefix reads with O_NOFOLLOW, inode/dev recheck, a bytes double-read TOCTOU guard, torn-tail accounting (fail-open) and bad-line counting. The goal ledger rides it (cross-process append safety).
- **Contract pins (B3)**: pi-ai's `estimateContextTokens` usage-anchor invalidation criterion is pinned against regression (synthetic prefixes invalidate older usage anchors).

- **Tool-call loop guard (D1/D1b)**: byte-identical duplicate calls inside one assistant batch are blocked after the first (provider output-loop defense, runs before every permission path — bypass does not exempt it); a codemode parent stuck in an identical-call loop trips a per-parent breaker at 20 calls. Fail-open by construction; nested calls are structurally exempt from the batch check.
- **Recall frequency gates (B)**: the first 3 user turns of a conversation run no memory selector (resume seeds the counter from session history), and two selector runs are at least 2 turns apart. `PI_CORE_RECALL_{WARMUP,COOLDOWN}_TURNS` env overrides; `stats.lastReason` gains `warmup` / `cooldown`.

### Changed
- The `bash` tool's `timeout` parameter description now states the real semantics: omitted = auto-backgrounds after 120 s (sleep exempt); an explicit timeout hard-caps the run.

### Changed
- bg-shell `/tasks` transient notices (empty list, kill outcomes) now ride the shared notification entry (bus tail queue + cctui negotiation) instead of a bare host notify — the same consolidation as the C2 batch, closing its last bypass.
- `modes`: the working-stats presentation slice and the auto-mode tier-3 engine moved out of the 2k-line factory into `stats-presenter.ts` / `auto-engine.ts` (architecture review C4, batches 1–2; behavior unchanged, guarded by the full modes suite).
- `review`: the empty-diff guard now runs before the reviewer workspace clone, saving a full depth-50 clone for empty diffs.

### Fixed
- memory docs no longer point tool_call interception at the unwired legacy `guardMemoryWrites` entry; the production guard is `guardMemoryToolCall` (G1 verdicts + secret probe over `edits[]`).
- `modes` permission config reads ride the shared `readJsonCached` primitive (write-side invalidation included).
- `recall-aggregate` delivered-turn metric relabeled as "landing position" (it measured the absolute user-turn index, not the distance from the trigger).

### Internal
- goal auditor `BLOCKERS:` marker is a single shared constant between the prompt writer and the parser.
- `SelectionCandidate` declares `body?` explicitly; the selector's manifest row no longer inline-casts.

### Added (entropy-control G3: audit light improvements & recall data — docs/zh/entropy-control-spec.md)

- **auditor permission status documented [C17]**: docs/{zh,en}/goal-auditor-permissions.md — the auditor session loads zero extensions (goal-auditor.ts:183), so permission-modes rules do not apply; residual risk is prompt-bound bash; the read-only profile is deferred with reasons and revival conditions.
- **BLOCKERS format [C18]**: the audit prompt now requires a fixed-format `BLOCKERS:` block right before the verdict (`- [Bn] one-liner` / `- (none)`); `parseBlockers` handles conformant/empty/missing.
- **re-injection uses the list [C19]**: `auditorRejectionBlock` prefers the parsed blockers (each item whole, ~300-char budget, per-item truncation noting "N more"); legacy reports fall back to the original 300-char prefix (site: goal-prompts.ts, recorded per G3-P1).
- **missing-criteria reminder [C20, non-blocking]**: when the objective carries numbered criteria and the completion summary lacks some `[Cn]` lines, ONE followUp (triggerTurn:false) reminder lists the missing numbers — the audit starts unchanged; objectives without numbered criteria never trigger it.
- **third-attempt notice [C21]**: at auditAttempts=3 (`AUDIT_ATTEMPT_NOTICE`) a one-time UI warning suggests re-reading the objective; no blocking.
- **recall latency report [C22]**: `node scripts/recall-aggregate.mjs` aggregates pi-memory-recall details v1 from session transcripts — real data on this machine (258 samples): delivery immediate 3.5% / deferred 96.5%, selector p50 2977ms / p90 5146ms, delivered-turn distance median 5 turns (19.5% same-turn) → **keep waitMs=0** (blocking a first turn for ~3s costs more than late delivery). Default unchanged.
- **audit-followup review fixes**: [C20]/[C21] now have real integration tests driving the actual `update_goal` path (reminder fires once with `[Cn]` markers, audit starts regardless; the third attempt warns once, the first stays silent) — `extensions/goal/tests/audit-g3-flow.test.ts`. [C13] completed: the selector manifest row (`selector.ts` manifestRow) is now created-aware too, so a consolidated file shows its true age everywhere (manifest + freshness hint + read note), not just in the delivered block.

Gates: check 0 / full suite 0 fail / contracts 46+3todo.

### Added (entropy-control G2: memory snapshots & consolidation provenance/age — docs/zh/entropy-control-spec.md)

- **snapshots [C9/C10]**: session_start full-snapshots both memory layers to `~/.pi/agent/cc-core/memory-snapshots/<layer>/snap-<ts>/` (outside the layers — non-recursive scanning keeps them invisible to index/recall by construction). Identical content skips; the newest 10 are kept (`SNAPSHOT_KEEP`); everything fail-open. Rollback guide: docs/{zh,en}/memory-snapshot.md.
- **delete provenance [C11]**: every file deleted by `memory_consolidate` must appear in some write's `merged_from` or carry a per-file reason (`deletes` now takes `string | {file, reason}` — bare names keep parsing). Orphan deletions are rejected listing the file names.
- **created preservation [C12]**: consolidation output is stamped `created` (oldest source's created or mtime; else the overwritten same-name file's; else omitted) + `consolidated_at` (ISO), so a merge never resets fact age.
- **unified age [C13]**: `effectiveAgeMs` is the one age rule — `created` wins when the file's mtime does not postdate `consolidated_at` (5s tolerance); a hand edit after consolidation bumps mtime and falls back to it; legacy files use mtime. The read-staleness note and recall freshness header both use it; sort order stays mtime.
- **mass-deletion post-check [C14]**: at agent_end, vs this session's start snapshot — ≥3 deleted files or ≥30% byte drop without a `memory_consolidate` call surfaces ONE notice pointing at the snapshot location (never blocks, never rolls back; thresholds are named constants).

Gates: check 0 / full suite 0 fail / contracts 46+3todo.

### Added (entropy-control G1: memory write guards & self-modification protection — docs/zh/entropy-control-spec.md)

- **write guard (tool_call channel, behavior on real incidents)**: writes/edits into the memory layers are now validated by the INDEX'S OWN judgment at write time (`diagnoseFrontmatter`, same steps as `splitFrontmatter`) — an unindexable result is blocked with the specific frontmatter problem instead of silently landing as a skipped file. Memory-shaped files (`**/memory/*.md` with name+description) written outside both layers are blocked with both correct absolute dirs (the 10-03 repo-root incident). USER-layer entries embedding the current git root's absolute path (or ~/ form) without `paths:` are blocked with a PROJECT-layer pointer; a bare short repo name only warns once per session.
- **self-modification protection ([C4])**: write/edit onto permission-modes.json, the three rules dirs, or the host settings.json is blocked with a "edit manually" message (hardcoded list in `extensions/memory/protected-paths.ts`; bypass mode does not exempt — the guard is orthogonal to permission modes). A sha256 baseline of those files is taken at session_start and re-checked at agent_end: a direct-fs bypass (outside the tools) surfaces one UI notice.
- **child sessions (PI_SUBAGENT_CHILD=1) can no longer write either memory layer** — they are told to relay facts to the parent agent.
- **secret probe now covers edit's edits[]** (the old per-layer probe read edit fields pi's edit tool never sends).
- **upgrade canary**: `test/lib/upgrade-canary.test.ts` drives the real ObservationPack projection (placeholder over THRESHOLD_BYTES) and the real then_run fusion path — run it before upgrading Pi. AGENTS.md/AGENTS.zh.md commands tables + docs/en+zh/upgrade-canary.md.
- **fix (pre-existing)**: `gitCanonicalRoot` never worked on this machine's git (rev-parse --git-common-directory echoes the arg; constant null was masked by repo-root startups). Now `--show-toplevel` first, legacy probe as fallback — see DEVIATIONS #123 for the disk-layout note.

Spec + implementer review archived at docs/{zh,en}/entropy-control-spec.md. Subagent-built: [C4] (protected-paths + 11 tests), [C7] (canary + docs).

### Changed (arch review 2026-10-18 C2 — transient notices through the shared entry)

- **notify convergence**: review's inline notifier and memory's two bare `ctx.ui.notify` paths (degraded-mode `notifyOnce`, automation's side-channel notices) now flow through the shared entry in `extensions/ui/notify.ts` (bus publish + cctui negotiation) instead of hand-rolled host calls — every transient notice lands in the bus queue, so any consumer (TUI notice area, future panels) sees them uniformly. Known remaining bare-call sites outside this batch: memory/consolidate.ts manual-merge notices and review's config-edit flow — recorded as scope notes in DEVIATIONS #122. Review's headless console fallback keeps its `pi-review:` prefix semantics. `automationNotify` is exported with its stale-ctx try/catch pinned by a test.
- **frozen roots stay homedir()-based** (adversarial review R1 P1-1): an attempted agent-dir unification (modes + core-economy onto the host `getAgentDir()`) was reverted — the host honors `PI_CODING_AGENT_DIR`, which would silently relocate existing users' `permission-modes.json`/`core-economy.json` (invariant 7). Lazy path init (imports side-effect free) is kept; the two semantics (frozen core root vs host-following settings.json) are now documented in DEVIATIONS #122.

### Changed (arch review 2026-10-18 — hot-path read caching + two bug-grade fixes)

- **performance**: `lib/settings.ts` gains `readJsonCached` — an mtime-keyed cached read with automatic invalidation inside `writeJsonAtomic`. The hot paths that re-read the same small JSON every turn now stat instead of readFileSync+parse: effort settings (every `syncEffortUi`), modes project permissions (every tool call via `loadMergedPermissionRules` — the global side had its own mtime cache for years; this closes the gap), and the goal auditor config. Shared read-only result discipline, same as modes' `configCache`. The goal ledger read (`readGoalLedger`) gets the same mtime cache — the before_agent_start prompt hook read the whole JSONL up to three times per turn; `appendGoalEvent` drops the entry on every append, so same-millisecond writes never serve stale history.
- **fix (memory)**: the session-start queue drain was fire-and-forget (`void drainPendingRecords(...)`) — a rejected drain promise escaped the surrounding try (it only guards the synchronous span) and surfaced as an unhandled rejection. It now routes into the same `state.lastError` diagnostic channel the drain's own drops use.
- **fix (bg-shell)**: the `/tasks` list and output-view refresh timers only stopped on key input — a panel removed by the host kept ticking (and kept requesting renders) until the next open. Both timers now self-terminate three ticks after the host stops calling the component's `render` (the only proof the view is still on screen).

### Added (bg-shell: background shell tasks — CC parity, 2026-10-18)

- **bg-shell**: the completion notification no longer inlines the output tail (CC `<task_notification>` parity) — it carries exit status, runtime and a `TaskOutput` pointer, so the agent reads the output itself and the read renders as a tool-call row in the TUI.
- **bg-shell**: the completion notification is now agent-side only (`display: false`, CC `task_notification` parity) — the TUI no longer renders a `[cc-core-bg-shell]` block.
- **bg-shell**: `TaskOutput` reading a finished task now claims the completion notification (CC `markTaskNotified` parity) — no redundant follow-up message queues behind the turn that did the reading.
- **bg-shell**: `bash` gains a `description` parameter (CC parity) — a short human label the model gives the call, shown with the id in the completion message, `TaskList`, the `/tasks` panel and the `Background Task(bg-N · label)` pseudo tool row.
- **bg-shell**: every completion (and user kill) appends a display-only status entry (`cc-core-bg-shell-task`) — rendered by pi-claude-code-tui as a `⏺ Background Task(bg-N)` pseudo tool row with a `⎿` detail gutter (CC `task_status` parity), replayed on resume, never sent to the LLM. core registers no renderer (first-wins would shadow the TUI).
- **bg-shell module**: background shell tasks for the model's `bash` tool (`background: true` / `waitFor`), CC-parity tools `TaskOutput`/`TaskStop`/`TaskList`, a `/tasks` management panel, and automatic completion messages that start a turn when the agent is idle. Vendored from `gvanderclay/pi-bg-bash` v0.2.1 (MIT). Logs live under the new cc-core unified root `~/.pi/agent/cc-core/logs/bg-shell/`.

### Changed (memory layer-routing guidance hardened — single-repo facts can no longer justify USER entries — 2026-10-18)
- **The `<memory-policy>` scope line is now a three-rule tie-breaker, and the automation routing prompt aligns with it.** Field usage showed the failure mode concretely: machine-global entries accreting single-repo residue (commit hashes, per-repo toolchain states) because the old one-line scope rule gave no tie-breaker and `paths:` scoping read as an escape hatch. New guidance: repo-specific facts (paths, workflows, conventions, toolchain, module internals, commit/PR state) belong to PROJECT; only facts shared by several sibling repos of one workspace may stay in USER under `paths:` scoping — a single-repo fact never justifies a USER entry; USER is only for what holds in every project (identity, communication style, machine-level facts, cross-project tool behavior), and its index is a machine-global budget every line taxes; when unsure choose PROJECT (a project fact in USER pollutes all sessions' recall, the reverse is merely duplicated context). Pinned by `policyCompact` assertions; no behavioral code change — guidance text only.

### Fixed (memory_consolidate guard: contradictory batch members + actionable messages — 2026-10-18)
- **`runConsolidation` now rejects contradictory batch members up front instead of mis-computing the must-shrink invariant.** A batch that wrote and deleted the same file name (the file never lands on disk) or carried duplicate write keys (one file lands, both contents counted) skewed the `bytesAfter` accounting and could reject a legitimate batch with a bogus size delta — both shapes are now explicit validation failures, and the accounting formula is provably correct under them. The guard's `unsafe file name` / `unsafe delete target` messages now state the required format (bare kebab-case name ending in `.md`, `MEMORY.md` untouchable) and `delete target not found` points at the `layer` argument defaulting to `"project"` — field usage (a 6-rejected-attempt consolidation run that fell back to raw file edits) showed models tripping on exactly these two unstated contracts. Batch remains all-or-nothing; tool schema unchanged. Tests pin both new rejections and the message hints.

### Changed (devDeps: pi 1.1.0 → 1.2.0 matrix upgrade + `before_agent_start` union adaptation, 2026-10-14)
- **All four pi devDependencies bumped together: `pi-agent-core` / `pi-ai` / `pi-coding-agent` / `pi-tui` 1.1.0 → 1.2.0.** Unlike 1.1.0 (zero code changes), 1.2.0 makes `BeforeAgentStartEvent` a union on `messageType`: `"user"` events carry `prompt`/`images`, `"custom"` events (runs started by `pi.sendMessage(..., { triggerTurn: true })` while idle) carry only `message`. Core's two `event.prompt` consumers are fixed accordingly: goal's continuation-marker extraction feeds `""` on custom runs (inert for the marker regexes), and memory's recall selection is now **gated to user runs** — custom-message runs (goal continuations, review/modes directives) keep the full policy/index system-prompt injection but skip the recall selector entirely, so continuation loops no longer race a selector against empty text (previously impossible: 1.1.0 never fired `before_agent_start` for those runs). Adversarial review (Round 1) additionally caught two run-scoped regressions in the same handler, both fixed to keep custom runs byte-compatible with 1.1.0: the `promptMessagePending` flag now arms only on user runs (a stale-true flag on a custom run made the `message_end` short-circuit swallow the first mid-run user steer of every continuation/directive run), and the defensive `recallMachine.abort()` at run start is scoped to user runs (v1.2 supersede is latest-wins at the next **user** message — a custom run must not kill an in-flight deferred selection). Side benefit inherited from the same upstream change: `triggerTurn:true` runs no longer drop `before_agent_start`-injected system-prompt sections after their first tool call (an upstream 1.1.0 bug that broke the provider prompt cache twice per continuation run). No other 1.2.0 surface touches core: `ExtensionAPI` adds no new members (verified by member diff against 1.1.0; fake hosts unchanged), the sole `sendUserMessage` call site already passes `deliverAs`, core does not consume `pi mcp list --json` counts, `serializeConversation`, or the removed experimental exports. The host reliance is registered as contract `PI12-BAS-HOST` (union shape pinned by ⑫ against the real installed package). Tests: the 15 `before_agent_start` fixtures that model real user runs now fire with `messageType: "user"`; new pins cover the custom-run gating (policy injected, selector never called) and the steer-during-custom-run regression. Three gates green on 1.2.0: check exit 0, unit tests 937/937 (vitest) + 553/553 (node:test), contracts 44 passed / 3 todo — the `pi-host-semantics` suite (imports the real installed package) stays green as the upgrade acceptance signal.

### Fixed (effort fast mode never reached the upstream on non-Responses dialects — 2026-10-13)
- **`/fast` now actually reaches the upstream — and says when it can't.** The priority-tier injection (`service_tier: "priority"`) fired for ANY `gpt-5*` payload regardless of wire dialect, so on anthropic-messages proxy models (e.g. every GPT-5.x model behind the user's CPA) the field rode the anthropic-format body and was silently dropped by the translating proxy — verified live: the request was never fast. It also never fired for provider-prefixed ids (`CherryCodex/gpt-5.5`) because of the `gpt-5` prefix check. Now: injection is gated to `openai-responses` / `openai-codex-responses` (exactly the APIs where pi-ai itself maps a serviceTier option), the model match is a substring (gpt-5 and gpt-6 families), and `/fast on` on a non-applicable current model notifies a no-op instead of silently pretending — the setting still persists globally for the next applicable model. Pinned by integration tests including the CPA regression shape (anthropic-messages model + unknown-model fail-safe).

### Changed (devDeps: pi 1.0.1 → 1.1.0 matrix upgrade, 2026-10-09)
- **All four pi devDependencies bumped together: `pi-agent-core` / `pi-ai` / `pi-coding-agent` / `pi-tui` 1.0.1 → 1.1.0.** Zero code changes required: 1.1.0 adds no new mandatory ExtensionAPI methods (unlike 1.0.1's `registerToolRenderer`), the `pi-host-semantics` contract suite (which imports the real installed package types) stays green as the upgrade acceptance signal, and the `classifier-client` check `model.api === "azure-openai-responses"` remains correct — 1.1.0 renamed only the Azure **provider id** to `azure`, the `model.api` value is unchanged. New optional 1.1.0 surfaces (render-context `durationMs`/`outputPad`, `ToolLoadout.getPromptGuidelines`, `agent_settled.aborted`, `tool_execution_end.durationMs`) are noted as future enhancement seams; nothing consumes them yet. Three gates green on 1.1.0: check exit 0, unit tests 935/935, contracts 43 passed / 3 todo.

### Fixed (effort notifications displayed twice — DC5b completion, 2026-10-08)
- **Every effort notice now displays exactly once, in every wiring.** `createEffortUi().notify` had kept the DC3 dual write (tail-queue publish + an unconditional direct `ctx.ui.notify`), so after DC5b wired the real consumers each effort warning showed TWICE — with a modern cctui (queue consumer + direct write) and core-only (fallback adapter + direct write) alike; observed live on a real terminal in both TUI and non-TUI sessions. The wrapper now delegates to the shared presenter-facing `ui/notify.ts` entry: queue publish always, direct forward only for legacy cctui installs without the `notificationsConsumer` capability. Legacy-TUI display, headless quietness, repeatable same-text warnings, queue cap/freeze invariants, and off/on handover are pinned by `extensions/effort/tests/notify-display.test.ts` (real entry + real bus + real fallback adapter). No consumer-side dedup was added anywhere.

### Breaking (type-only `./types` subpath — spec 2026-10-07 P1-1, D4=B)
- **`@georgedong32/pi-claude-code-core/types` no longer provides a runtime export.** The `readCoreStatus()` total reader (`types/core-status.mjs`) and the `CoreStatus` interface are withdrawn; the subpath keeps only the `CoreSnapshot` / `CoreCommand` / `CoreCommandResult` type declarations (`types/index.d.mts`). A runtime `import ... from ".../types"` now fails with `ERR_PACKAGE_PATH_NOT_EXPORTED`; type-only imports are unaffected. Consumers should duck-type the snapshot on `globalThis.__piClaudeCodeCore` (or subscribe via `snapshot.onChange`) — the bus, the legacy `__piPermissionModes` / `__pmWorkingStats` aliases and cctui's own fallback reads are unchanged. No runtime consumer was found in the searched workspace; ship as a minor-version breaking bump (0.3.0 → ≥0.4.0).

### Changed (goal turn lock narrowed to real stops — spec 2026-10-07 P0-2, D3=A)
- **A goal no longer locks the turn on non-progress tool calls.** Previously, with an active auto-continue goal, any tool outside the progress list (`obs_recall`, `subagent`, MCP tools, `codemode` and its nested calls, …) set the same in-turn stop lock as a real stop, so e.g. a parallel `[obs_recall, edit]` reply had the `edit` rejected with a bogus "goal was already stopped" reason and codemode was unusable during goals. Now only the four real stop tools lock the turn after a successful execute (`pause_goal` / `abort_goal` / `update_goal=complete` / `apply_goal_tweak`); failures and audit rejections never lock, and the lock still resets on the next `turn_start`. The continuation rhythm is unchanged (it was always driven by `agent_end`). Same batch: the progress-exception check now reads the host's real `event.input` field — the old `event.args` read meant the "bash echo" and "read under `.pi/goals/`" exceptions never fired (they were counted as progress and reset the get_goal reminder).

### Changed (small refactors & cleanup — spec 2026-10-07 P3-1)
- **`plan_ready` approval now updates the plan-todos widget when execution starts** — the three plan→auto transitions (menu `/plan-execute`, the approval dialog, the agent_end offer) run through one `startPlanExecution`; the plan_ready path previously missed the widget sync after the mode flip.
- **web-gov / mcp-gov config reads are cached and warn on corruption**: `pi-core-web.json` and `mcp.json` go through the shared settings-JSON reader (malformed input warns once and falls back to the builtin list / empty inventory instead of silently falling back), with stat-fingerprint caches so unchanged files are not re-read per adjudication. Limit: in-place edits preserving mtime and length stay invisible until the next stat-visible change.
- **review internals**: one command-execution adapter replaces three copies (spawn error messages are now preserved everywhere); the unreachable `diff-file` target kind is deleted (`--diff` was already a silently-skipped flag; old manifests keep reading); `resolveReviewTarget` no longer samples `git status` early — the one sample in `acquireLocalDiff` decides the dirty verdict, so edits made during workspace preparation are no longer missed. The get_goal nudge says "recently" instead of the wrong "this turn". **Headless family first-seen now suggests its allow rule**: with no UI (headless runs, subagent children) an unauthorized family first-seen call still fails closed, but the block reason appends the family's own suggested rule and a retry hint (e.g. "add the rule `mcp_exa_*` to your permission rules in a parent/interactive session, then retry") — no grant is written and family first-seen never enters the parent-forwarding protocol.

### Changed (memory writer engine + queue-drain relocation — spec 2026-10-07 P2-3)
- **Memory document writes are centralized and atomic.** A new `memory/writer.ts` owns write/remove/reindex — the only paths that mutate memory documents or MEMORY.md. Imports that previously used plain `writeFileSync` (hermes/claude importers) now land through the unique-tmp+rename primitive with the scan cache invalidated on success and the tmp cleaned on failure; the two frontmatter serializers (store's renderFile + the importers' inline template) collapsed into one. The index reconciler moved to the writer: a failed index write keeps the old MEMORY.md and is never cached as a success. Project identity now has two named derivations in `paths.ts` — `fullProjectKey` (routing/matching authority) and `friendlyProjectHint` (display tail) — replacing three scattered inline copies with unchanged semantics. Observable reliability change: import-time crashes can no longer leave half-written memory files.
- **The queue drain orchestration moved out of automation.ts** into `memory/queue-drain.ts` (ports: complete / applyOps / blacklist), directly testable without the hook harness; automation keeps settings, correction/review scheduling, prompt templates and hooks, and aggregates the returned diagnostics. ConversationPart now lives with the queue (its type owner).

### Added (structured usage channel — spec 2026-10-07 P2-4, XPKG-08)
- **`modes.usage`**: raw usage numbers on the snapshot — `input/output/cacheRead/cacheWrite/cost` plus optional `tps`, `ctxTokens`, `ctxPercent`, `contextWindow` — derived from the SAME working-stats snapshot call as the `workingStats` string (no extra host reads; the AR1005-ST cache and invalidation table are untouched). Only finite non-negative numbers are published; a missing required cumulative field omits the whole object; unknown optionals are absent, never faked as 0 (real zeros are preserved). Session switch/shutdown explicitly clears it; mode-only patches keep the latest value. The string format and the legacy `__pmWorkingStats` key are unchanged; consumers fall back per-field to their own tracker when a field is absent.

### Added (bus cross-package surface — spec 2026-10-07 P1-1, XPKG-01..07/09)
- **`snapshot.instance`** — every snapshot now carries a random per-bus-instance id. pi builds a NEW bus on `/reload` while globalThis still serves the old snapshot; consumers detect the swap by comparing `instance` (old cores without the field: compare onChange identity) and re-subscribe. Patches can never overwrite the field.
- **`display.footer` is now actually rendered and multi-source safe.** Economy-module degrade lines previously published at factory-load time (a bus-discipline violation), overwrote each other (shallow-merge last-writer-wins), and nobody rendered them. A new `ui/footer-lines.ts` helper merges lines per source into one whole-array publish (per-bus-instance maps — no cross-reload leakage); the degrade warning still prints at load time, and the footer line is published from the first `session_start`. The core modes footer appends the channel's lines (dim, width-clamped) after its own two lines while it holds the slot; a live cctui's cc-footer renders them instead (joint acceptance with the TUI spec). After an explicit `/claude-tui off` the host stock footer shows nothing from this channel by design.
- **`goal.widget.goal.costUsed?`** added to the published types (the producer already shipped it).
- Contract rows XPKG-01..09-HOST registered (notification tail-queue negotiation, onChange, instance, obs_recall details protocol, then_run param shape incl. the `{command}` object, the cctui callArgsFor field list, display.footer ownership, modes.usage placeholder for P2-4, and the aboveEditor widget-ordering host assumption as a todo). The cctui tool-registration row was revised: cctui registers no tools since 1.8.0.

### Fixed (goal drafting send-failure reset — spec 2026-10-07 P0-2 CORE-05)
- **A failed goal-draft start no longer leaves the drafting gate stuck.** When `sendMessage` threw while starting `/goal`/`/sisyphus` intent discussion, `confirmationIntent` stayed set: the tool set remained in drafting form and accounting/turn/agent handlers kept early-returning for a draft that never started. The catch now resets the intent and re-syncs the tools (same shape as the tweak path). The turn-lock strategy and the G3 `event.args→event.input` fix from the same spec remain deferred pending the D3 decision.

### Fixed (memory-queue cross-worker claim — spec 2026-10-07 P0-3)
- **Two automation instances / pi processes can no longer drain the same queued record concurrently.** The drain previously read the queue and called the model with no ownership: overlapping sessions double-counted attempts and double-applied ops. The queue now runs a single-rename ownership protocol: claiming a record renames it to a unique `<ready>.claim.<pid>.<ts>.<nonce>` file (re-read from disk after claiming), failures rename it to a unique retryable `<ready>.pending.<nonce>`, and stale claims are recovered only past a 10-minute TTL plus a dead-owner probe. GC counts claims toward the 2MiB soft budget but never deletes a live worker's file; same-session replacement and budget eviction also claim-verify-settle instead of unlinking enumerated paths. This is a retrying best-effort queue, not exactly-once: a crash between apply and settle can re-apply (window disclosed in the docs). Staged-record files and the v1 record format are unchanged.

### Fixed (plan-mode permission precedence — spec 2026-10-07 P0-1)
- **Plan mode now enforces its read-only hard limits ahead of allow/ask permission rules.** Previously an `allow` rule (`Edit(src/**)`, `Bash(npm run build:*)`) short-circuited the gate before plan's checks ran, so plan mode happily executed writes and mutating commands; and a read tool hitting an `ask` rule prompted but the user's **Block was silently ignored** (the call passed anyway, plus a bogus compliance reminder next turn). The order is now: rule deny → plan hard limits (never prompt) → ask verdict (prompt/forward, result honored) → allow verdict → plan allowlist. Users who relied on allow rules to "open a side door" in plan should switch to auto/ask mode for the execution phase.
- **Family-governed MCP tools stay usable in plan** when their family adjudicates allow (allow rule, session grant, or first-seen approval) — unchanged behavior, now pinned by tests; their remote schema params (`command/run/cmd/then_run`) are no longer misread as local shell by plan's embedded-command scan (review R2: the old early generic scan could block an already-authorized MCP call). MCP-shaped calls with NO family remain denied (fail-closed).
- **The embedded-command gate now recognizes the real `then_run: { command }` object** that action-fusion registers (it previously only scanned string / string[] forms, so the object form silently bypassed the gate in every mode). `auto`/`ask` modes now also check this form; `bypass` is unchanged; outside plan an explicit allow rule still takes precedence.



### Added (sites entries carry toolCallId — OBS-09-SITES row correlation)
- **`observation.sites[].toolCallId`**: each per-site savings entry now carries the source tool result's `toolCallId` (optional, additive). The context projection rewrites only the provider request — the session transcript and the tool rows the user sees keep the original shape — so content shape cannot locate which row was packed; `toolCallId` is the only reliable display-side key to correlate a flashed saving with its tool row. Malformed sources degrade to field omission, never a throw; old-shape entries (without the field) and readers remain unaffected.

### Added (per-site observation savings on the bus — OBS-09-SITES)
- **`observation.sites`: display-only single-shot savings for the TUI.** The capability-bus `observation` channel gained an optional `sites: ReadonlyArray<{ tool, id, avoidedTokens }>` field: on each request where an observation is FIRST replaced (the `previousSends === FULL_SENDS` transition — the same single-shot semantics upstream SoL-Pi flashes in `showSolPiSavings`), the published patch carries one entry per first-replaced observation with that observation's `removedTokens`. The field is additive and optional: old publishers leave it undefined and old readers are unaffected (the then-current `readCoreStatus` whitelist never included observation; that reader was later withdrawn — see the Breaking entry above). It is display-layer data only — never part of a provider request or the projected messages (module invariant 9); packaging behavior, the ledger audit and `obs_recall` are unchanged. Pinned end-to-end through the real extension + real bus (exactly one sites-carrying publish per first-replacement request, none after) and as a bus-shape/backward-compat contract.

### Fixed (cross-repo review reads the TARGET repo's rules — spec 2026-10-05 AR1005-RV)
- **`/review` now discovers rule files in the final target workspace, not the calling repo**: `prepareRun` ran `discoverRulePathsLocal(callerCwd)` BEFORE the workspace even existed, so reviewing a repo that HAS rules (AGENTS.md, `.pi/rules/…`) from a caller that has none produced `rulePaths: []` and silently skipped the rulesheriff lane (the spec's reproduced case). Discovery now runs after the workspace retries/HEAD-mismatch checks settle, against the FINAL `workspacePath` — the reviewed code owns which rules apply. The caller keeps owning config loading, run artifacts and manifest/diff/workflow writes; `manifest.rulePaths`, `ChangeProfile.rulePaths`, rulesheriff routing and the directive consume the one prepared value (relative paths resolve against the workspace; the frozen manifest field shape is unchanged). gh-pr-diff authority, force-push retry semantics, local/diff-file workspace selection, rulesheriff config priorities and artifact paths are untouched. Pinned through the REAL `prepareRun` with a controlled clone that plants the target's rule files (six cases incl. the retry-replaces-first-workspace race and lite routing).

### Changed (stable observation placeholder memo — spec 2026-10-05 AR1005-OB)
- **Hot requests no longer re-scan large tool results for their placeholder excerpt**: `ProjectionState` now owns a stable placeholder memo (keyed by the existing root/toolName/toolCallId identity; value = the placeholder string + token estimate only — no full-text copies). The head/tail complete-line construction — a full-text scan measured at ~26 ms per request for an 8 MiB result — ran on EVERY replacement request; it now runs exactly once per identity per process (measured: 1 construction across 51 requests at 16 KiB / 2 MiB / 8 MiB, and 5 for five 2 MiB results; hot requests cost ~0.001 ms). Zero constructions happen during the full-send phase; a failed ledger append keeps the computed memo while the send counts/savings stay uncommitted (per-request retry, per-message fail-open preserved); the memo never crosses roots/tools and regenerates after a restart. Ledger audit rows are still appended per replacement request — the memo never skips the audit; disk id/hash/filePath, FULL_SENDS, sentinel streak and first-savings semantics are unchanged.

### Changed (streaming working-stats read cache — spec 2026-10-05 AR1005-ST)
- **`message_update` streams no longer re-read the session branch per chunk**: a new `modes/working-stats.ts` cache owns the stats snapshot and the context-usage snapshot behind a cheap key (sessionManager instance + sessionId + leafId — the legal empty-branch null is cacheable; a missing/throwing getter falls back to the uncached path on old hosts). Measured through the real modes hooks: after warmup, 200 message_updates at a 10 000-entry branch cost **zero** `getBranch` and **zero** `getContextUsage` calls (baseline made 200 `getBranch` calls — the reproduced ~2 M parent-map reads), and the benchmark holds at 1 K/10 K/50 K branches with only O(1) cheap-key reads per event. Invalidation follows the lifecycle table: reset on session_start/session_tree/session_shutdown, invalidate on session_compact, mark-dirty on message_end (fires before the host append; the leafId key also moves), usage invalidation on model_select, one forced committed read on turn_start/turn_end (turn_end previously read the branch TWICE), usage-only refresh on before_provider_request (no unconditional branch re-sum). Failed reads are never cached as successful empty snapshots — the next event retries. Display text, TPS formula, publish rhythm and legacy keys are unchanged; contract AR1005-ST-HOST pins the real-SessionManager leaf-identity signal (⑩) and registers the message_end-before-append run-loop ordering as a Phase 4 todo (⑪ — the cache never relies on it alone).

### Fixed (mid-stream ctx% regression in the working-stats cache — AR1005-ST, adversarial R1)
- **The `% ctx` line no longer disappears mid-stream on real hosts**: the turn-boundary forced refreshes called the new stats cache with a host shape missing `getContextUsage`, and the cache treated "capability absent" as "usage fresh" — so the first forced read cached `usage: undefined`, and every subsequent `message_update` key-hit reused it, hiding the context-usage line for the rest of the stream (test fakes without the capability masked this). All snapshot call sites now share one capability-consistent host shape, and a capability-less read can never mark usage fresh (one `typeof` check, zero host reads) — a later capability-bearing read always recovers. Pinned by a regression test.

### Changed (rules activations share a per-turn budget — spec 2026-10-05 AR1005-RU)
- **Rule activations within one turn now cumulatively share `DYNAMIC_STEER_MAX` (8 000 chars)**: a turn spans `turn_start` → the next `turn_start`, and every tool call in between draws from the same budget epoch. Previously each activation message was checked against the budget ALONE — one read hitting three 6 K rules sent ~18 K characters in a single turn (reproduced; baseline red: `expected 18036 ≤ 8000`). Delivery ladder per first-hit rule: full text when it fits the REMAINING budget → the existing "Read on demand" pointer → a short pointer (complete readable path, minimal note — paths and bodies are never truncated) → nothing this turn, with the rule left unactivated and retried on the next matching tool call (no background queue, no new delivery时机). A successfully sent pointer still counts as session-activated (the historical oversized-single semantics). Sends that throw synchronously roll back their reservation and stay eligible; the reserve-send-rollback runs in one synchronous pass, so parallel tool calls and re-entrant adapters cannot double-spend. Unbudgeted single-rule output is byte-identical; only over-budget turns degrade (full → pointer → next-turn retry).

### Fixed (goal timing fragments — spec 2026-10-05 AR1005-GO-A)
- **Sub-second goal activity is no longer silently discarded**: `accountProgress` floored each event's elapsed time to whole seconds and then reset the clock — every settle lost the remainder, so 8 × 250 ms tool-end events recorded 0 s of a real 2 s, and the next second recorded only 1. A new `goal-accounting.ts` clock module owns the segment start plus each unfinished goal's millisecond carry: settle returns floor((elapsed + carry)/1000) and keeps the remainder (zero-token/zero-cost events keep their fragments too); preview is a side-effect-free display read; pause (drafting / user pause / focus switch) drops the segment but keeps per-goal carries; completion/clearing releases a goal's carry. Carries never cross between goals. Disk records stay integer `activeSeconds` (frozen format, no new fields) — a process restart loses at most the current segment's sub-second remainder, never per-event loss again. Wall-clock timestamps (`updatedAt`, ledger `at`) are unchanged; the clock reads a monotonic time source (injectable in tests).
- **One accounting event parses the focused goal file exactly once (GO-B)**: `accountProgress` now threads a per-event read context from the pool reconcile into the persist prompt-merge — the focused file was previously read+parsed twice per event (reconcile pool read, then `mergeGoalPromptFromDisk` inside persist). Measured: N parses per event at N goals (baseline N+1), zero extra focused reads. The context is per-synchronous-segment only: it never crosses events or survives an await, so external objective/status/autoContinue edits and deletions are observed by the very next event (pinned), and the zero-usage early return stays after the reconcile so external cancel/delete detection never skips. The full-pool reconcile and the preserveMemoryUsage max-merge are unchanged; `writeActiveGoalFile`'s path/symlink safety and atomic write are untouched.

### Fixed (then_run success badge + zero-wrap discipline — spec 2026-10-05 AR1005-FU)
- **Successful fused runs now actually show the success badge**: the result-status scan looked for a `[then_run:ok]` token that production never writes (it writes `[then_run:succeeded]`), so every successful `then_run` rendered badge-less. Result interpretation moved to one pure module (`action-fusion/outcome.ts`): the structured `details.thenRun` outcome is the first authority — a command log containing the opposite marker can no longer flip a known success — and text compatibility (legacy replays without metadata, thrown failed/skipped error results) is line-anchored (a protocol line or a production text-block start; the legacy `ok` alias stays recognized for history; prose merely containing the token no longer matches). UI label text unchanged (`✓ ok`); the protocol token is NOT renamed.
- **Plain write/edit can no longer be badge-wrapped by their own output**: renderers now consume the host render facts (`ToolRenderContext.args`/`isPartial` — contract AR1005-FU-HOST, compile-pinned): a call whose args carry no `then_run` returns the builtin renderer object untouched even when the result body contains a marker, and partial/streaming results never show a terminal state. Hosts without those fields keep the legacy marker-scan path. `fusedCount` keeps counting only real structured successes; interpretation never rewrites `content`/`details`.

### Fixed (goal audit pre-abort + session release — spec 2026-10-05 AR1005-AU)
- **A pre-aborted `update_goal` no longer starts audit model work**: the completion-audit envelope now establishes its internal-cancellation result first, then connects the tool signal, then checks its current state — a call that is already aborted when the audit starts never invokes the auditor and returns the existing rejected outcome ("aborted by user, goal remains active"), while the started event and the `completion_requested`/`audit_started`/error `audit_result` ledger semantics stay as they were ("started" = the flow was requested, not that the model ran). Timer and both abort listeners are released on every exit path.
- **The auditor session cannot leak on any path**: the moment session creation resolves, the session is covered by a try/finally over its entire remaining lifecycle — cancellation during creation skips the prompt and disposes exactly once; `subscribe`/`prompt`/`unsubscribe` failures (including a throwing unsubscribe) all still dispose, each cleanup step guarded so one failure cannot skip the other; a creation rejection never calls a nonexistent disposer. A late completion after the flow already timed out or aborted can only clean up — it returns an aborted error outcome, never an approval. `sessionAdapter` is the new internal test seam (controlled adapter vs the real `createAgentSession`).

### Fixed (recall request lifecycle — spec 2026-10-05 AR1005-RC)
- **A session being replaced/shut down can no longer crash or ghost-deliver recall**: the recall machine gains a terminal `dispose()`; `session_shutdown` (any reason) disposes it synchronously, `session_start` defensively disposes for reload/resume drivers, and rebuilding/closing recall (model or settings change) disposes the old machine before the new one exists. Every request now owns a generation + AbortController + wait timer + cancelled resolver, so a newer message, abort, dispose or replacement invalidates it immediately — an in-flight `await` returns null right away (never hangs on a selector that ignores the signal) and a LATE completion reads no history, delivers nothing, mutates nothing. The baseline defect — reproduced against the real `ExtensionRunner`: after `invalidate()` a parked selection's completion read the stale ctx inside a void'd promise chain → `unhandledRejection` — is now pinned by contract AR1005-RC-HOST (isolated subprocess; zero sends, zero unhandled).
- **`onUserMessage` is now a total promise**: entry-stage throws (files/history/derive) and deferred-stage throws (history re-read/assemble/deliver) converge to null with at most one controlled diagnostic per failed request — the steer wiring's `void machine.onUserMessage(...)` can no longer produce an unhandled rejection. Deferred delivery commits its run-dedup and delivery counters only AFTER `deliver()` returns successfully (a throwing `sendMessage` on a stale session no longer permanently marks the file as delivered). Normal agent_end still lets an in-flight selection complete and deliver (v1.2 semantics preserved); the wait timer is cleared on every exit path.

### Fixed (JSON extraction string fidelity + lazy candidates — spec 2026-10-05 AR1005-JS)
- **`lib/json-lift.ts` repair no longer rewrites string bodies**: when a model reply had BOTH a genuine trailing comma and a string containing `,}` / `,]`, the old string-blind regex repaired the real comma AND rewrote the string (`"literal ,} sequence"` silently became `"literal } sequence"` — reproduced against the real parser). Repair is now a character-state scan tracking strings and backslash escapes: only an OUTSIDE-string comma followed by whitespace and `}`/`]` is removed, together with that whitespace; everything else passes byte-identical. Affects all four consumers (modes classifier verdicts, memory ops, recall selection, review verdicts).
- **Valid fenced/whole-text JSON no longer pays the span scan**: candidates now come from a private lazy generator shared by `jsonCandidates` (collects) and `liftJson` (iterates); the first accepted candidate ends generation, so the string-aware balanced-span scan — quadratic on pathological inputs (2K/8K/32K `{` measured 5.3/55.9/887.8 ms at baseline) — never runs for inputs whose fence or whole text already parsed. Candidate order and dedup semantics are unchanged. Inputs that still NEED the span fallback keep the disclosed quadratic worst case (deliberate, per spec AR1005-JS-03).

### Fixed (goal audit bounded-wait — spec 2026-10-04-goal-audit-hang-fix)
- **`update_goal` audits can no longer hang forever**: the completion audit now runs under a total budget (default 10 min, `auditTimeoutMs` in `.pi/goal-auditor.json`, floor 60 s). Root cause fixed live on 2026-10-04: the in-process auditor's own `find /Users/gd32 …` wedged in `~/Library/CloudStorage` (File Provider getattrlistbulk), the bash tool has no timeout, and `session.prompt()` took no signal — so the tool result never came back and the whole session froze, un-Esc-able. On expiry (or user abort) the audit now returns a rejected outcome with a `timed out`/`aborted` message, the goal stays active, and the audit is re-runnable; timeout aborts the auditor session via `AgentSession.abort()` (verified against the 1.0.1 run-loop: `prompt()` settles after abort) and the in-memory session is disposed. The auditor prompt and system prompt now forbid home/CloudStorage/network-volume scans and long-running foreground processes, confining inspection to the project directory. Unit regression (hung fake auditor → timed-out rejected outcome, abort propagation) pins the guarantee; bash-tool timeout injection was investigated and dropped (no option point in `BashToolOptions`; total budget covers it).

### Added (goal cost accounting — spec 2026-10-04-goal-cost-accounting)
- **Goal usage now carries USD cost alongside tokens**: `GoalUsage.costUsed` (fractional, upgrade-safe — pre-cost records read as 0) accumulates `usage.cost.total` from parent assistant turns AND from `tool_result` events that report execution usage (subagent runs, codemode `models.classify`/`generateImages`). Fixes the structural undercount verified 2026-10-03: three reviewer subagents (1.94M tokens / $0.49) were invisible to the goal ledger because only `role==assistant` messages were counted. Cost renders in the goal footer, one-line summary, `/goal` panel, compaction summary, pool list, "goal achieved" line, and archive report (2 decimals ≥$1, 3 below — flash-tier rounds read $0.023, not $0.02).

### Changed (pi 1.0.x adaptation — spec 2026-10-03-pi-1.0-adaptation)
- **Host compatibility widened to pi 1.x**: all four `@earendil-works/*` devDependencies move 0.99.1 → 1.0.1, and the three earendil peerDependencies open their ceiling from `<1.0.0` to `<2.0.0` (floors unchanged). Verified additive-only for every symbol core imports (pi-tui export lines extended, pi-ai/pi-agent-core no removals); the contract suite's real-package imports (`pi-host-semantics` ③④⑤⑥) now run against 1.0.1. Recorded as DEVIATIONS #97.
- **codemode interaction pinned** (2 new tests in modes): ask mode passes the `codemode` tool body silently — by design, since a script's nested tool calls go through the full agent tool pipeline (`tool_call` gates apply per tool); plan mode's snapshot/restore keeps `codemode` in the active list while the gate denies it (activity and gating are orthogonal). Plan-mode denial semantics unchanged (META-04).

## 0.2.1 (2026-10-03)

### Changed (architecture review 2026-10-03 — C2/C3/C4)
- **`/compact` no longer waits on a memory-flush LLM call (~10s typical, 60s cap)**: the awaited `session_before_compact` flush had relocated the old shutdown stall to every compaction. Compact now stages the unextracted tail as a queue record through the same zero-LLM seam as shutdown (one shared `stageUnextractedTail` — the two paths can no longer drift); the next same-project `session_start` drains it in the background.
- **`modes/utils.ts` (1247-line nine-concept grab-bag) split into concept modules**: `bash-analysis.ts` (tiered bash adjudication), `path-safety.ts` (outside-cwd/sensitive paths + project identity), `outside-writes.ts` (snapshot engine), `plan.ts` (plan.md file + plan text grammar), `mode-prompt.ts` (anchored injection + skills filter), `auto-risk.ts`, `ui/format.ts`. Pure move — disk paths, behavior, and the contract-pinned `getPlanFilePath` layout unchanged.
- **JSON-lift unified in `lib/json-lift.ts`**: one string-aware implementation replaces four drifted copies (modes classifier, memory ops, recall selector, review verdict). Fixes a real recall-selector bug — a `}` inside a string value broke span extraction and silently counted a parse failure. Trailing-comma/BOM repair now applies to all four consumers; review's brace-lift fallback now also fires when fenced blocks parse but are not verdict-shaped.
- **observation-pack: large tool results are analyzed and stored once per process, not once per provider request** (arch review C1): the projection state now memoizes candidate identity (keyed root/toolName/toolCallId — tool results are immutable in the append-only transcript) and skips the EEXIST full-read + re-hash verification for already-stored objects. Steady-state requests cost one Map.get + a placeholder slice instead of ~3× sha256 + a full disk read per >10KB result; fail-open retry semantics unchanged (a failed store is not memoized).
- **Memory auto-extraction now runs at run end, not mid-run**: the background review (bulk memory extraction) used to fire the moment a turn threshold hit — extracting from a conversation still in flight, and repeatedly on long tool-heavy runs. It now fires once per completed run (`agent_end`), with a bounded 60-part window (a monster run extracts its most recent window; the prefix waits for the next pass) and an empty-window guard (no LLM call when nothing new accumulated). User corrections still capture within 3 turns (their freshness window is what matters).
- **`/memory` no longer mislabels recall as "unresolvable" on a fresh session**: the panel read the last agent-turn's state, so before any turn a configured-and-valid `memory.recallModel` was reported as `recallModel unresolvable`. The panel now re-attempts machine creation before reporting (idempotent, no LLM call); genuinely unresolvable refs still report as such.
- **The memory policy now names the REAL project-memory directory**: the injected `<memory-policy>` block said `PROJECT memory (<project>/memory/)` — a literal directory inside the repo — while the implementation reads/writes `~/.pi/agent/projects/<git-root>/memory/`. A session following the literal text wrote memories into the repo root (untracked, never indexed, never recalled). The policy now interpolates the actual absolute path and explicitly forbids the in-repo `memory/` location (regression-pinned at both the unit and e2e seams).
- **memory: per-message duplicate work eliminated on three paths** (arch review C7): recall reuses the entry-time candidate pool at deferred delivery (the second `files()` directory scan per selection is gone; the two `deriveHistory` passes stay — they are semantically required, RV-07); `conversationParts` walks the branch backward and stops at the window (was: full-branch text extraction to keep the last 6/60 entries); `scanMemoryDirCached` gains a 1s fresh-window (second and later scans in a turn skip the readdir+stat fingerprint pass) with explicit invalidation wired into every internal write path (`atomicWriteFile`/deletes/consolidate/importers). External edits outside pi are now visible within ~1s instead of instantly.
- **goal: paused-goal auditor objection now carries the goalId header** (arch review C6): the two hand-copied `[AUDITOR REJECTION]` prompt injections (an upstream copy-paste drift — same copy, drifted headers, one unreachable extra gate) are unified into one `auditorRejectionBlock` builder; the paused prompt's block now matches the `[AUDITOR REJECTION goalId=…]` marker format used everywhere else in the goal prompt family. The render trio moved to `goal/renderers.ts` (no behavior change).
- **alt+t now belongs to the effort module and can no longer corrupt the effort state on single-level models** (arch review C5): the old hardcoded six-step table lived in modes and probed by WRITING each candidate level (`setExplicit`) until one stuck — on a model supporting only one level it pinned a clamped value into the persistent explicit slot, flipping the source to "session" and suppressing per-mode profile effort for the whole session. alt+t (and ctrl+shift+e, which had the same flaw) now share one model-aware cycle with a zero-write guard: single-level models get a notice instead of a corrupting write, and the cycle follows the model's actual supported levels. The stateful model-profile half of modes moved to `profile-apply.ts` (pure internal move).
- **session_recall works on real machines again, and is now bounded** (arch review C8): the sessions-dir path used the projects-layer naming (`-Users-…`) while pi writes the sessions layer with wrapping dashes (`--Users-…-`) — the tool silently returned "no sessions found" for every real project (found by adversarial plan review R2 against the live machine). Now fixed; additionally the scan is async (no more event-loop blocking on large session dirs), bounded by three caps (200 files / 1MB per file as a PARTIAL read, never a whole-file skip / 8MB total budget), and appends a transparency footer (`scanned=… truncated_size=… budget=… bytes=…/…`).

### Fixed (memory automation survived in-process session switches — spec 2026-10-03 A1)
- **A dead AbortController no longer silently kills all memory automation after `/new` `/resume` `/fork`**: the host fires `session_shutdown` (whose cleanup aborts the shared controller) and then REUSES the same handler closures for the next session in the same process — the review gate `!signal.aborted` stayed false forever, the cursor froze, counters never reset. `setupAutomation` now resets every per-session closure state and re-arms the controller on `session_start`. Pre-existing bug found by adversarial review; the queue design depends on the fix.

### Changed (memory exit path zero-LLM — spec 2026-10-03-memory-exit-flush)
- **`session_shutdown` no longer runs an LLM flush**: the host awaits every shutdown handler serially with no timeout, and the old awaited 10s flush on the session model measurably stalled EVERY long-session exit for the full budget (CPA→glm-5.3 on a real 23KB tail window: 11–12.4s cold, 10.5s even with a cache hit — generation speed, not prefill, was the bottleneck). The handler now stages the unextracted tail (cursor-relative suffix, ≤60 parts × 2000 chars) as ONE atomic JSON record under `~/.pi/agent/memory-queue/`; the NEXT same-project `session_start` drains it in the background (≤5 records per drain, ≤3 attempts per record with pre-call attempt persistence, exact `projectsDir` routing, 7-day age cap, 2MB dir GC, apply-fatal = consume). Records are a plaintext second copy of the session tail — disclosed in `/memory` docs. Contract-registered under P0-CT-09.
- **Side-channel model fallback chain is now `memory.model → memory.recallModel → session model`** (was `memory.model → session model`): a user who configured only `recallModel` (for a fast selector) no longer gets ops (review/correction/flush/drain) silently billed to the slow session model; a typo'd `model` falls THROUGH to `recallModel` instead of straight back. Ref resolution lives in ONE place (`llm.ts` `resolveModelRef`); `selector.ts`'s `resolveRecallModel` delegates (D3 semantics untouched: unresolvable recallModel still means recall OFF).
- Compact flush (`session_before_compact`, 60s, follows event.signal) is unchanged — it rides an already-waited, Esc-abortable path.

### Changed (recall delivery v1.2 — zero screen blocking, spec amendment)
- **`recallWaitMs` default 4000 → 0**: the prompt path never blocks the screen on the selector. A parked selection **delivers the moment it completes** via `sendMessage(triggerTurn:false)` — pi queues it as a pending custom message and flushes at the next turn_end (the first assistant message's end at the earliest): request #2 sees it within the run, the next turn's request #1 otherwise. The turn_end-gated deferred path and its discard-at-run-end semantics are gone (`onTurnEnd` removed; `agent_end` no longer aborts in-flight selections — latest-wins supersede happens at the next user message). `display:false` keeps the block invisible in both TUIs (vanilla filters live+resume; cctui doesn't touch the custom-message path).

### Added (goal notes — direct user request 2026-10-02, no spec)
- **`/goal-resume <text>` no longer drops the trailing message**: the text rides the FIRST checkpoint after resume as a one-shot `<resume_note>` block (user-provided data) and is consumed on send — in-memory by design so stale guidance can never survive a restart.
- **`/goal-pause <reason>` / `/goal-abort <reason>` / `/goal-clear <note>` no longer drop trailing text**: a pause reason becomes the user-labeled `pauseReason` (`user: …`) shown to the agent in the paused system prompt (labeled distinctly from agent pause_goal reasons via one labeling authority, cleared on resume); abort/clear reasons ride a `goal_aborted` ledger event (`user aborted: …` / `user cleared: …`) — the user-initiated termination paths had no audit trail before. `/goal-focus` stays picker-only by explicit user decision (no argument shortcut).
- **`/goal-note`**: attach a standing user note to the active goal (`/goal-note <text>`, `/goal-note clear` clears) — persists in the goal record, rides every goal prompt AND checkpoint as a `<user_note>` block, shows in `get_goal`/detailed summaries. The agent never writes it.

### Added (core tool renderers — spec 2026-10-02-core-tool-renderers)
- **`obs_recall` gets a human view**: one-line call row (`Recall Observation obs_4b1d7b39 · +15.5KB`) and a paged result view (size · lines · offset range + 5-line content preview, `end ✓`/`more ▸`, expanded shows all) built from `details`; the two model-protocol header lines are stripped from the display (the provider text is untouched). Component reuse via lastComponent per bash-renderer discipline.
- **`then_run` badges (action-fusion)**: fused write/edit calls render a dim `↳ then_run: <command>` row under the built-in call line; results gain a colored status row (`✓ ok` / `✗ failed` / `⊘ skipped`) scanned read-only from the existing markers. Plain write/edit render identically (zero-wrap rule; built-in payload never rewritten).
- **Compact rows for core tools**: `session_recall` (clipped query + hit-count header + first pointer) and `memory_consolidate` (`layer · nW/mD` call, applied-counts result).
- Shared helpers in `lib/tool-render.ts` (ThemeLike structural, humanBytes, renderRows). 14 new unit cases; cctui side: force-mode exempts obs_recall's dense result view, short obs_recall args in CC rows, then_run badge re-stated in force mode (that repo's own commit).

### Added (recall evaluation spike — spec 2026-10-02-memory-recall-v2 R2)
- `test/spikes/recall-eval.ts` (NOT in CI): offline precision/recall/latency harness for the recall selector over a private annotation file kept outside the repo (`{"cwd","text","expected"}` JSONL; `--model provider/id` or `memory.recallModel`; provider credentials via the usual env vars). Reports precision / recall / empty-selection correctness / p50·p90 latency — the R2 inputs for calibrating `recallWaitMs` and iterating the selector prompt. Baseline to beat: lexical ~38% precision.

### Added (memory layering governance — spec 2026-10-02-memory-recall-v2 R3)
- **`paths:` scoping for user-layer memories (RV-14)**: a user memory may carry `paths: ["~/Coding/SomeRepo/**"]` (inline JSON list or comma-separated; `~` expands at read time) — it then surfaces (recall manifest, system-prompt index, pinned bodies) ONLY in sessions whose git canonical root matches. Absent `paths:` = global, as before. The write policy now teaches this.
- **Write-side routing guard (RV-15)**: automation ops targeting the user layer that are anchored to the CURRENT project (mention its key, no `paths:`) are re-routed to the project layer at apply time, with the reroute surfaced in `/memory`; automation prompts now carry current-repository routing rules + a WHAT-NOT-TO-SAVE list (no task progress, nothing derivable from code/git, no one-off debugging recipes).
- **Hermes importer no longer leaks foreign projects into the user layer (RV-15)**: sections tagged with another project now route to `~/.pi/agent/projects/*-<name>/memory` (index reconciled); no matching project dir → skipped and noted instead of silently entering the global layer.
- **`/memory` misplaced-file diagnostics (RV-16)**: lists user-layer files that mention a known project key and carry no `paths:` — the R0 migration worklist.
- `lib/glob.ts`: the glob engine uprooted from rules/render (one engine for rule activation + memory scoping); rules re-exports from lib.

### Changed (memory recall v2 — BEHAVIOR CHANGE, spec 2026-10-02-memory-recall-v2 R1)
- **Recall now requires explicit configuration**: with no `memory.recallModel` in `~/.pi/agent/settings.json` there is NO automatic recall at all (previously lexical recall ran by default). Configured: recall = at most once per real user message, persisted into the transcript as a `pi-memory-recall` custom message — the request-level context projection (which re-injected one frozen selection on every request: ~30× cache-miss bytes, the "same five memories every turn" failure) is gone. Session-scoped hard dedup (one file surfaces at most once per compaction window), history-derived read suppression and byte budget, per-file truncation with a read-the-full-file path note instead of silent >4KB skips.
- **LLM manifest selector** (CC-style mechanism, own wording): reads `[layer][type] key (age): description` rows (newest first, ≤200), "empty list is a good answer" posture, recentTools anti-noise (usage docs for tools already in use are not recalled; gotchas still are). `memory.recallWaitMs` (default 4000ms, clamp 0–15000) bounds the prompt-path wait; a slow selector parks its result and delivers it at the next continuing turn_end.
- **New config keys**: `memory.recallModel` ("provider/id"; exact match, then unique bare id, ambiguity/missing = off — never falls back to the session model), `memory.recallWaitMs`.
- `/memory` now shows the recall lane: on/off + model + wait + session files/bytes + selection counters.
- Deep-module surgery: `selection.ts` / `recall-session.ts` deleted; new `recall.ts` (state machine — all session state derived from the projection history) + `selector.ts`; `llm.ts` extracted a shared `completeText` lane; recall budget constants homed in `lib/context-budget.ts` (not published on the bus).
- Fixed along the way (review 附记 A.1): automation ops returning a FULL file in `body` used to stack two frontmatter blocks, making the correction's description invisible to the index (observed live on `pi-memory-recall-reinject-symptom`); the write engine now hoists a leading frontmatter block. Contract pins: `pi-memory-recall` customType + details v1 field set (P0-CT-08) and real-package `buildSessionProjection` custom-message `details` survival (pi-host-semantics ⑥).

### Fixed (goal, interrupt safety)
- **Escape can always interrupt again while a goal is active**: the goal module's Esc-to-pause raw-input listener ran the FULL pause flow (disk writes, UI updates) synchronously inside the TUI's input-dispatch loop — when the agent was stuck (e.g. a hung audit), that synchronous side-effect chain could break the dispatch before the focused component ever saw Escape, leaving no way to interrupt. The listener now (a) never claims Escape while the agent is busy — busy Escape belongs to the interrupt path and passes through untouched, (b) dispatches the pause on the microtask queue wrapped in try/catch (the raw-input channel is observation-only; nothing in it can disturb the input chain), and (c) pauses only while the agent is idle (the convenience binding survives for idle sessions). Pinned by 5 direct cases (busy pass-through / async idle dispatch / throwing pause contained / non-Escape keys ignored / headless no-subscription).

### Fixed (plan-gate MCP shape leak, arch batch B1)
- **plan mode now recognizes every MCP call shape**: the read-only plan gate used a private double-underscore-only regex that had drifted from the rule-family authority — single-underscore native names (`mcp_exa_search`), proxy-shaped calls (tool `mcp` with `input.tool`), direct-named tools on `PI_CORE_MCP_DIRECT_SERVERS`, and bare `mcp_*` names all slipped past it (every MCP tool is a potential mutation, so plan denies them outright). The pure shape core now lives in `lib/mcp-shape.ts` and is shared verbatim by the authority (`canonicalizeMcpTool`) and the plan gate, so the two consumers cannot drift again (4 new shape pins + the p4-families authority pins stay green).

### Fixed (goal-hijack, spec 2026-10-01-goal-hijack-fix)
- **Subagent spawns no longer fail while a goal is active**: the goal module used to adopt the project's on-disk active goal in subagent child sessions (same cwd) and arm its continuation — the `<pi_goal_continuation>` checkpoint occupied the child's agent loop before the dispatched task prompt could be delivered, so every subagent dispatch in the project failed with "Agent is already processing a prompt". Child sessions (`PI_SUBAGENT_CHILD=1`) now skip disk-goal adoption entirely and never arm continuations (belt and braces); parent-session behavior is unchanged (red-green pinned).
- Test harness: `FakeHost.makeCtx` gained `idle` / `hasPendingMessages` options (the missing `hasPendingMessages` made the goal continuation path silently no-op in fakes — pre-existing fidelity gap).


### Fixed (memory recall, spec 2026-10-01-memory-recall-fix v3.1)
- **Per-turn pin & re-project**: memory recall now selects once per user turn and re-projects the byte-identical block for every provider request in the turn — previously it re-selected per request (selection drifted on tool output) and re-billed the session budget every request until recall went permanently silent at the 60KB cap.
- **Two-domain matching**: a memory qualifies via title+description overlap (≥2 tokens) or the tiered fallback (≥1 primary + ≥2 body hits); body-only overlap no longer turns every large file into a universal match (the "npm-publishing recalled during goal-dialog work" noise class).
- **Billing-only dedup**: each file is charged to the session budget once per session; surfaced files stay re-projectable across turns. Read files remain excluded until compaction.
- **Cache discipline (MR-09)**: injections are tail-appended only (never mid-history, never in the system prompt) and byte-stable within a turn; the system-prompt memory index is byte-stable while the memory dir is unchanged.
- Test hermeticity: `mode-inherit` "ignores invalid modes" now clears ambient `PERMISSION_MODES_INHERITED_MODE` (pre-existing leak when running the suite inside a pi session).


### Fixed (goal dialog height management, SPEC 2026-10-01)
- **goal**: the questionnaire / draft-confirmation dialog now manages its own height instead of overflowing the terminal — pinned header (separator, tab bar, question), scrollable context body (`ctrl+u`/`ctrl+d` half page, `PageUp`/`PageDown` full page, offset clamped), pinned footer with a ≤7-row option window and `(+N more)` hint. Works in both fullscreen and non-fullscreen tui modes, so options are always visible on long goal drafts. The selected option row gets a `selectedBg` highlight (❯ marker); short dialogs render byte-identical to before apart from that highlight. Layout math lives in `extensions/goal/questionnaire-layout.ts` (pure, table-tested).

## 0.2.0 (2026-09-30)

### Added (SoL-Pi conservative pair absorbed, SPEC 2026-09-29)
- **observation-pack module** (ported from NVlabs/SoL-Pi, MIT): pure-text tool results over 10KiB are sent in full twice, then the provider projection replaces them with a 1KiB complete-line placeholder; originals live in `<sessionDir>/observation-pack/<sessionId>/` and page back via `obs_recall` (paging header in the model-visible text). Per-message fail-open; request-level sentinel warns when the projection stops taking effect; cumulative `ObservationPatch` on the capability bus.
- **action-fusion module**: `write`/`edit` gain an optional `then_run.command` — the built-in bash runs it inside the same result (marker semantics kept exactly; the mutation-failure and nonzero-exit shapes both route to `[then_run:failed]`/`skipped`), serialized by the ported per-file queue (the official `withFileMutationQueue` cannot be the outer layer — it re-enters against the built-in tools' own queue and deadlocks, sandbox-proven). Dual-channel guidance; renderers pass through; `FusionPatch` on the bus.
- **`lib/pi-compat.ts`**: version gate + capability probes (tool factories, mutation queue, VERSION); degradation never blocks the session.
- **`lib/core-economy.ts`**: `~/.pi/agent/core-economy.json` switches (`actionFusion`, `observationPack`, both default true; malformed file degrades to defaults).
- **Host-semantics contract suite** (`test/contracts/pi-host-semantics.test.ts`) pinning the pi behaviours the economy modules lean on — the first red light on a pi upgrade.

### Added (pi 0.99 adaptation, SPEC 2026-09-30)
- **modes**: plan mode denies `codemode` and `mcp__*`-shaped tools (read-only holds once tool_search can declare MCP tools); `tool_search` passes as retrieval-only in plan and joins auto's read tier; six-cell verdict matrix pinned by tests.
- **effort**: adopts external thinking changes (`thinking_level_select`, e.g. pi's thinking-cycle keybinding) as session-level explicit, guarded by the owner's `lastApplied` echo guard (recorded before the pi write — the synchronous echo would otherwise re-adopt the owner's own change).
- devDeps: pi toolchain 0.87.1 → 0.99.1 (all four packages + typebox); runtime stays dual-compatible with 0.87.1+.

## 0.1.0 (2026-09-22)

- Initial merged core: permission-modes + effort + goal + review + rules + memory v2 + mcp-gov + web-gov on one assembly line with the capability bus.
