# lib/ — 共享原语

> 中文版。English: [../en/lib.md](../en/lib.md)

八个小型模块,所有扩展均可使用。**规则:`lib/` 不 import `extensions/`**——
需要扩展形状数据的助手以结构化方式接收。

| 文件 | 用途 | 关键事实 |
|---|---|---|
| `settings.ts` | JSON 设置原语(P0-LB-01) | `readJson` 对缺失/空/畸形/非对象输入返回 fallback、不抛错(抛错的 `onInvalid` 回调是唯一例外);写为同目录 tmp+rename 原子写;并发写按 last-rename-wins 解决。替代了四份逐包拷贝。 |
| `overlay.ts` | Overlay 选择器骨架(P0-LB-03) | 把 `ctx.ui.custom` + `overlayOptions` 包成带选中态的竖排列表;非 TUI 环境降级为 `ctx.ui.select`,headless 返回 null。消费方:effort 选择器、plan 审批对话框、goal 对话框。 |
| `model-id.ts` | `"provider/model[:effort]"` 解析器(P0-LB-02) | 与 pm 2.8.0 的解析器逐字节等价;尾部 `:` 视为无 effort;坏输入返回 null、不抛错。用于 modes profiles 与 review 模型解析。 |
| `rule-text.ts` | 权限规则文本助手 | `ruleValueText` / `ruleMatchesId` —— ruleValue→文本与通配匹配的唯一深点(此前 4 + 2 份拷贝)。调用方:modes/rule-families、mcp-gov、web-gov。刻意自包含(结构化 `RuleLike`,无反向依赖)。 |
| `path-compare.ts` | 跨平台路径比较原语 | `normalizePathForCompare` / `samePath` / `isInsideDir`:统一成正斜杠,win32 下折叠大小写(默认不区分大小写的文件系统);每个原语都接受可选的 `platform`(默认 `process.platform`),Windows 规则因此能在 macOS / Linux 上单测。纯函数、零 import,所以位于平台层与契约层之下。调用方:modes/path-safety、modes/protected-paths、agent-paths。 |
| `effort-owner.ts` | 思考档位所有权链(P1-EF-05) | 同时拥有档位词表:`ALL_LEVELS`、`EffortLevel`、`getAvailableThinkingLevels`、`clampToSupported`(effort 再导出;modes 的 profile apply 从这里引)。单一所有者:① `PI_CORE_EFFORT` env 钉死 > ② 会话显式选择(/effort、picker、alt+t)> ③ 模式 profile `:effort` > ④ 模型默认。**core 中唯一的 `pi.setThinkingLevel` 调用点**(P1-EF-07 源码扫描强制)。 |
| `context-budget.ts` | 静态注入预算切分(P3-RU-10) | `RULES_MAX` 40 000 / `MEMORY_INDEX_MAX` 25 000 / `DYNAMIC_STEER_MAX` 8 000 字符;以只读 `contextBudget` 通道发布到总线。是常量不是分配器——两个生产方场景下够用。 |
| `core-economy.ts` | economy 功能开关(SPEC DEC-02) | `~/.pi/agent/core-economy.json` → `{ version: 1, actionFusion, observationPack, notesIndex: { enabled, vaultDir, dir } }`,布尔缺省 true,路径缺省未设;文件畸形时降级为默认值并警告一次(刻意不同于上游 SoL-Pi 的 fail-fast)。 |
| `json-lift.ts` | 模型文本 JSON 提取(架构巡查 C4;AR1005-JS) | `jsonCandidates` / `liftJson` / `repairJsonCandidate` / `balancedObjectSpans` —— 面向 modes 分类器、review verdict 的唯一字符串感知实现。候选顺序:fenced ```json 块从后往前 → 整文 trim → 字符串感知 balanced spans → 最外层 slice。AR1005-JS-01:repair 为字符状态扫描(跟踪字符串/转义),真实尾逗号只删除该逗号本身 —— `"literal ,} sequence"` 等字符串正文逐字保留(旧正则会改写它们)。AR1005-JS-02:候选由两个导出共享的私有惰性 generator 产生;阶段 1/2 成功即终止生成,整文/fence 已可解析的输入不再支付(可能平方的)span 扫描。仍需 span fallback 的输入保留已披露的平方最坏情形(AR1005-JS-03)。 |
| `pi-compat.ts` | pi 宿主兼容性探针(SPEC CMP-01..06) | `MIN_PI_VERSION = "0.87.0"`;探测工具工厂 + `withFileMutationQueue`。economy 模块依赖的每个 pi 能力都是显式探针,绝非隐式假设(要防的失败模式:pi 升级静默破坏机制)。不 import pi 运行时对象——全部注入,可纯单测。 |
| `agent-dir.ts` | agent 配置目录解析 | `coreAgentDir()`:设了 `PI_CODING_AGENT_DIR`(`--agent-dir`)就用它,否则 `<HOME>/.pi/agent`,HOME 从 `process.env` 读(worker 线程里 `os.homedir()` 看不到沙盒 HOME)。core 所有 agent 目录下的路径都经它,不再直接 `homedir()`(pi 1.7.0 的 `--agent-dir` 搬的是宿主,不是 core) |
| `agent-paths.ts` | 项目层/会话路径助手 | `agentDir`、`gitCanonicalRoot`(识别 worktree)、`localHostName`、`vaultNotesDir(cwd, vaultDir)` → `<vault>/<LocalHostName>-<项目>`(git 根 basename;home 目录 = `global-agent-config`)、`vaultNotesDirs` → 同一项目在所有机器上的目录,本机优先、`sessionsDirFor`(pi 的 `--<path>--` 命名;尊重 `PI_CODING_AGENT_SESSION_DIR`)。可选 `home` 参数保留 `<home>/.pi/agent` 布局给测试用 |
| `diag.ts` | 扩展诊断落盘 | `diag.warn` / `diag.error` 向 `<agent dir>/logs/pi-claude-code-core.log` 追加单行（2 MiB 上限，轮转为 `.log.1`）。pi 没有扩展日志接口、也不重定向 stderr，所以 `extensions/` 与 `lib/` 的运行时代码不调用 `console.*`（`scripts/lint-console.mjs`）；`setDiagSinkForTest` 把诊断行改送到测试 sink，这里任何情况都不抛错、不写 stdio。 |
| `usage-report.ts` | 转录外用量记录 | `appendSessionUsage(ctx, kind, message, note?)` → `sessionManager.appendUsage`(pi ≥ 1.8,否则 no-op);`withUsageRecording(registry, onResponse)` 包装 `complete()`。生产方:modes 分类器(`classifier`)、compaction 摘要器(`compaction`)、goal 审计器(`goal-audit`) |
| `subagent.ts` | pi-subagents 进程事实 | 读 `PI_SUBAGENT_CHILD` / `PI_SUBAGENT_PARENT_SESSION` 环境变量:`isSubagentChildProcess`、`resolveParentSessionId`。调用方:modes(模式继承、审批转发)与 goal(子进程里不跑 goal 生命周期) |
| `session-branch.ts` | 会话条目读取器 | 对 pi `sessionManager` 形状做结构化读取:`readBranchEntries` / `readCustomEntryData` / `readLeafId` / `readSessionId` / `readGitBranch` / `readSessionProjection`。调用方:modes(plan 会话、工作统计、转发)与 notes |
| `core-internal-tools.ts` | core 自家工具清单 | `CORE_INTERNAL_TOOL_NAMES`(`core-internal` 规则族免分类器放行的有界效果工具)与 `CORE_DECLARED_TOOL_NAMES`(core 注册的全部工具——mcp-gov 声明计量不能把它们算成 MCP);`isCoreOnlyCodemodeScript`(只扫代码:fail-closed 词法器把字符串、模板文本、正则与注释内容抹空,凡词法上没把握的写法——未闭合的字面量、可能是正则也可能是除号的 `/`——都不算 core-only;`this` 与 `globalThis` 是沙箱全局的别名,与 `tools` 动态获取同样拒绝)、`canonicalizeCoreToolCall` |
| `compaction-seam.ts` | 压缩通知 + ledger provider | `registerCompactionSubscriber`(before/after 钩子,每 entry 恰好一次)与 `registerCompactionLedgerProvider(name, fn)`:拥有磁盘状态的模块把 ledger 视图交给 compaction,compaction 不再读别人的文件(goal 注册 `goal`) |

测试:`test/lib/*.test.ts`(vitest)—— 每个原语一个套件,另有跨模块接线套件。

Agent 注意事项:

- 新增扩展共享的 lib 助手时,保持无依赖、结构化类型;若与某扩展内已有逻辑
  重复,收敛进 lib 而不是保留两份(Standards #4,REVIEW-2026-09-22)。
- `settings.ts` 是读写 `~/.pi/agent/*.json` 配置的唯一许可途径——不要在
  模块里手写 `readFileSync(JSON.parse)`。
