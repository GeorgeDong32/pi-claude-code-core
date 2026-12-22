import ael
import ael.impl
import ael.ref

# ---------- 外部依赖 ----------

ael.Component("pi_host") {
    external = True
    runtime = "pi 宿主进程；扩展在同一进程内经 ExtensionAPI 接入"
    title = "pi 宿主与模型运行时"
    statement = "@earendil-works/pi-coding-agent 提供扩展入口与事件，pi-ai 负责模型调用，pi-tui 提供终端组件。"
    description = "用到的包：pi-coding-agent（ExtensionAPI、事件、消息投递、SettingsManager）、pi-ai 与 pi-ai/compat（compaction 调摘要模型）、pi-tui（工具渲染、面板与选择器）。版本由 devDependencies 钉住，升级前先跑 upgrade canary。"
}

ael.Component("node_runtime") {
    external = True
    runtime = "Node 内建模块"
    title = "Node 内建模块"
    statement = "core 只用 Node 内建模块做进程、文件、加密与压缩，运行时不带第三方依赖。"
    description = "用到的内建模块：child_process、crypto、fs、fs/promises、os、path、readline、stream/promises、url、zlib。Windows 上的差异收口在 lib/fs-retry.ts、lib/win32-process.ts 与 bg-shell 的 win32 runner。"
}

ael.Component("typebox") {
    external = True
    runtime = "npm 运行时依赖"
    title = "TypeBox"
    statement = "typebox 只用来声明工具入参的 JSON Schema。"
    description = "modes、goal、review、notes、bg-shell、economy 六个模块直接 import typebox。"
}

# ---------- 顶层：装配入口与仓库脚本 ----------

ael.Component("assembly") {
    runtime = "包的默认导出，pi 每次加载扩展时调用一次"
    satisfies = [ref.requirement("one_package_one_entry")]
    title = "装配入口 extensions/index.ts"
    statement = "extensions/index.ts 是包的唯一入口，按固定顺序用同一个 ExtensionAPI 实例调用十三个模块工厂。"
    description = "顺序是 bus、modes、effort、goal、review、rules、protected-writes、notes、内建规则族、bg-shell、compaction、cc 面板、economy。每个 pi 清单条目只加载一个工厂，所以模块之间不互相装配；任何一个工厂抛错都会让后面的工厂不再装配。"
    uses = [
        ael.Use(ref.component("bg_shell_core")) { purpose = "bg-shell 工厂" }
        ael.Use(ref.component("bus")) { purpose = "initCoreBus 是第一个工厂", via = [ref.interface("capability_bus_v2")] }
        ael.Use(ref.component("compaction_controller")) { purpose = "compaction 工厂" }
        ael.Use(ref.component("economy_entry")) { purpose = "economy 工厂是最后一个", parts = [ref.component("economy_entry").operation("assemble")] }
        ael.Use(ref.component("effort")) { purpose = "思考档位工厂" }
        ael.Use(ref.component("goal_core")) { purpose = "goal 工厂" }
        ael.Use(ref.component("modes_approval")) { purpose = "扩展工厂与权限转发" }
        ael.Use(ref.component("notes")) { purpose = "notes 工厂" }
        ael.Use(ref.component("protected_writes")) { purpose = "自修改边界工厂" }
        ael.Use(ref.component("review_core")) { purpose = "review 工厂" }
        ael.Use(ref.component("rule_family_seam")) { purpose = "registerBuiltinRuleFamilies 直接被入口调用", parts = [ref.component("rule_family_seam").operation("register_builtin")] }
        ael.Use(ref.component("rules")) { purpose = "rules 工厂" }
        ael.Use(ref.component("ui")) { purpose = "registerCcPanels 倒数第二个被调用", parts = [ref.component("ui").operation("register_cc_panels")] }
    ]
    forbids = [ael.Forbid(ref.component("tooling")) { reason = "运行时代码从不 import 开发脚本" }]
    implements = [ref.interface("pi_extension_api")]
}

ael.Component("tooling") {
    runtime = "开发者手动运行的 .mjs 脚本，运行时不被 import"
    title = "门禁与分析脚本 scripts/"
    statement = "scripts 是门禁与分析脚本：check、run-tests、两条 lint，以及压缩回放、指标统计与用量审计。"
    description = "门禁脚本用 node 直接跑 typescript、vitest、tsx 的 JS 入口而不是 .cmd，所以原生 Windows 上也能执行。回放与指标脚本 import 装配入口、compaction 控制器与 signals；运行时代码从不 import 脚本。"
    uses = [
        ael.Use(ref.component("assembly")) { purpose = "import 依赖" }
        ael.Use(ref.component("compaction_controller")) { purpose = "回放与指标脚本读控制器与 ledger 的函数", parts = [ref.component("compaction_controller").operation("write_metrics")] }
        ael.Use(ref.component("compaction_signals")) { purpose = "import 依赖" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
    ]
}

impl.Bind(ref.component("assembly")) {
    owns = [impl.glob("extensions/index.ts", "包的唯一入口")]
}

impl.Bind(ref.component("tooling")) {
    owns = [impl.glob("scripts/**", "门禁与分析脚本")]
}

impl.Bind(ref.component("pi_host")) {
    packages = [
        "@earendil-works/pi-coding-agent", "@earendil-works/pi-ai", "@earendil-works/pi-ai/compat", "@earendil-works/pi-tui",
    ]
}

impl.Bind(ref.component("node_runtime")) {
    packages = [
        "node:child_process", "node:crypto", "node:fs", "node:fs/promises", "node:os", "node:path", "node:readline",
        "node:stream/promises", "node:url", "node:zlib",
    ]
}

impl.Bind(ref.component("typebox")) {
    packages = ["typebox"]
}

# ---------- 跨包接口 ----------

ael.Interface("pi_extension_api") {
    mechanism = "plugin"
    compatibility = "随 pi 版本变化，升级前先跑 upgrade canary"
    delivery = "pi 进程内：默认导出一个工厂，收到 ExtensionAPI"
    title = "pi 扩展接口"
    statement = "pi 只认包的默认导出，把 ExtensionAPI 交给它，之后靠事件与工具调用交互。"
    description = "core 监听的事件有 tool_call、before_agent_start、turn_start、turn_end、agent_end、agent_before_settle、message_start、message_update、message_end、model_select、context、session_start、session_shutdown、session_tree、session_before_compact、session_compact、session_compact_failed；消息投递用 deliverAs 的 steer、followUp、nextTurn 三种模式。"
}

ael.Interface("capability_bus_v2") {
    mechanism = "format"
    compatibility = "快照 version 2；v1 的两个 legacy 键继续派生"
    delivery = "globalThis.__piClaudeCodeCore，只读快照"
    title = "能力总线 v2"
    statement = "其他扩展（例如 pi-claude-code-tui）通过 globalThis 上冻结的快照读取模式、工作统计等状态，并用命令入口发命令。"
    description = "整快照替换、revision 单调递增；legacy 键 __piPermissionModes 与 __pmWorkingStats 由同一份快照派生；订阅用数据携带的 onChange，不是事件系统。"
}

ael.Interface("bg_shell_log_protocol") {
    mechanism = "format"
    compatibility = "标记名 __CC_BG_* 与环境变量 CC_CORE_BG_* 一旦发布不改"
    delivery = "agent 目录下 cc-core/logs/bg-shell/<sessionId>/bg-<n>.log"
    title = "后台任务日志协议"
    statement = "子进程把退出码与消失标记写进日志，轮询器靠标记和进程组存活判断任务终态。"
    description = "原生 Windows 上 win32 runner 另写 EXIT 与 GONE 两种标记，启动参数经 CC_CORE_BG_SPEC 环境变量传入。日志完成后 gzip，超过 5 MiB 轮转。"
}

ael.Interface("settings_json") {
    mechanism = "format"
    compatibility = "缺键用默认值，多出的键忽略"
    delivery = "agent 目录或项目 .pi/ 下的 JSON 文件：permission-modes.json、core-economy.json、pi-review.json、goal-auditor.json、压缩设置"
    title = "JSON 设置文件"
    statement = "core 的 JSON 设置统一经 lib/settings.ts 读写，读不到或格式错就退回 fallback。"
    description = "readJson 对缺失或格式错误的文件返回 fallback，只有 onInvalid 回调会报错；readJsonCached 按 (path, mtime) 缓存；writeJsonAtomic 先写同目录的临时文件再 rename。"
}

ael.Interface("goal_ledger_format") {
    mechanism = "format"
    compatibility = "只追加的事件行，读取方按 goal id 与事件类型筛选"
    delivery = "agent 目录下 goals/ 的 ledger 文件，经 lib/live-jsonl.ts 读取"
    title = "goal ledger 事件格式"
    statement = "goal 模块把每次生命周期变化追加成一条事件，compaction 的 ledger 与 goal 自己都从这里重建状态。"
    description = "事件类型有 checkpoint、stale、drafting、active、paused、complete、aborted、resync；appendGoalEvent 是唯一写入口。"
}

ael.Interface("forwarding_requests_dir") {
    mechanism = "format"
    compatibility = "请求与响应都是 JSON 文件，文件名即请求 id"
    delivery = "agent 目录下的 permission-forwarding 目录，父会话 250 ms 轮询一次"
    title = "权限请求转发目录"
    statement = "pi-subagents 的子会话把权限请求写进这个目录，父会话的 modes 轮询目录、弹窗裁决并把结果写回去。"
}

# ---------- 全局需求 ----------

ael.Requirement("one_package_one_entry") {
    title = "一个包一个入口"
    statement = "整套扩展是一个 npm 包，pi 用一个清单条目加载它，十三个模块在内部按固定顺序装配。"
}

ael.Requirement("cc_style_permission_modes") {
    title = "四种权限模式"
    statement = "每次工具调用都经过 ask、plan、auto、bypass 之一的裁决，并带三族内建规则。"
    description = "auto 档可以用 classifier 复核高风险调用；bypass 跳过规则但继续记录工作统计。"
}

ael.Requirement("subagent_asks_forwarded") {
    title = "子会话的权限请求能到达父会话"
    statement = "子会话裁决不了的权限请求经转发目录到达父会话，由用户在父会话裁决，子会话按裁决执行。"
    description = "父会话不在线时请求在 600 秒后超时，子会话退回自己的裁决。"
}

ael.Requirement("background_shell_without_polling") {
    title = "后台命令不用轮询"
    statement = "模型把命令放到后台后可以继续做别的事，命令结束时会自动收到一条消息。"
}

ael.Requirement("native_windows_parity") {
    title = "原生 Windows 一致"
    statement = "macOS、Linux 与原生 Windows 上，路径守卫、后台任务与门禁脚本的行为一致。"
    description = "路径比较兼容反斜杠并折叠大小写；后台任务用 taskkill 结束进程树；门禁脚本直接跑 JS 入口。"
}

ael.Requirement("goal_mode_keeps_going") {
    title = "目标模式持续推进"
    statement = "只要目标处于 active，每个回合结束都会自动续跑，直到目标完成、暂停或被中止。"
}

ael.Requirement("smart_compaction_without_blocking") {
    title = "智能压缩不阻塞回合"
    statement = "compaction 在 turn 边界预先算好压缩，到阈值直接应用；任何失败都回退到宿主原生压缩，不拖住回合。"
}

ael.Requirement("compaction_ledger_survives_summary") {
    title = "ledger 随摘要保留"
    statement = "压缩后的上下文带着一份 ledger：目标状态、flow 派单、后台任务与文件活动都在，模型能接着做。"
}

ael.Requirement("review_fans_out_and_gates") {
    title = "评审扇出且有门禁"
    statement = "一次评审经 pi-subagents 扇出多个评审者，gate 的裁决决定报告结论，结论以 review directive 交回模型。"
}

ael.Requirement("context_is_spent_wisely") {
    title = "上下文花在刀刃上"
    statement = "action-fusion 减少往返，observation-pack 把大结果换成指针，笔记索引与规则按预算注入，上下文留给真正在做的事。"
}

ael.Requirement("tool_results_stay_reachable") {
    title = "被替换的结果仍可读回"
    statement = "任何被投影或融合掉的工具结果都能再一次读到，模型不会丢失信息。"
}

# ---------- 全局不变量 ----------

ael.Invariant("bus_snapshot_is_pure_data") {
    category = "consistency"
    title = "能力总线快照是纯数据"
    statement = "globalThis 上的能力快照是冻结的纯数据，只在事件处理器里整快照替换，revision 单调递增。"
    description = "快照里没有函数（v2 以数据携带的 onChange 除外），没有定时器与轮询；legacy 键在同一同步批次里派生。GOAL-STAB-01 与 CORE-STAB-01 契约测试在真实 AgentSession 上钉着这些。"
    scope = [ref.component("bus"), ref.component("modes_stats"), ref.component("goal_core"), ref.component("ui")]
}

ael.Invariant("system_prompt_is_session_static") {
    category = "consistency"
    title = "system prompt 在会话内静态"
    statement = "system prompt 只放会话级的静态配置，随时间变化的状态一律走只追加的 custom 消息。"
    description = "任何 context 处理器都不能编辑或丢弃模型可见的消息；声明的工具集在各模式与生命周期状态下恒定，限制在调用时执行。"
    scope = [ref.component("modes_adjudicator"), ref.component("modes_permissions"), ref.component("goal_core"), ref.component("rules"), ref.component("notes"), ref.component("review_core"), ref.component("bg_shell_notify"), ref.component("observation_pack")]
}

ael.Invariant("context_budgets_hold") {
    category = "budget"
    title = "上下文预算钳制住"
    statement = "rules 40K / memory index 25K / dynamic steer 8K / ledger 12K 字符，生产方必须按此钳制。"
    description = "上限是 lib/context-budget.ts 里的常量，rules、notes、compaction 的渲染都按它截断；量化约束见 context_budget_chars。"
    scope = [ref.component("rules"), ref.component("notes"), ref.component("compaction_ledger"), ref.component("modes_permissions"), ref.component("goal_core")]
}

ael.Invariant("observation_pack_never_edits_history") {
    category = "consistency"
    title = "observation-pack 不改历史"
    statement = "observation-pack 只重写 context 投影层，transcript、TUI 渲染、原生压缩与会话恢复都原样不动。"
    scope = [ref.component("observation_pack")]
}

ael.Invariant("fail_open_projections") {
    category = "liveness"
    title = "投影失败不阻塞 turn"
    statement = "notes 索引注入、observation-pack 投影与 action-fusion 融合出错只记警告，永远不阻塞一个 turn。"
    description = "hook 体都包在 try/catch 里，逐消息 fail-open；economy 模块用 pi-compat 探针自门控，不通过就带警告降级。"
    scope = [ref.component("notes"), ref.component("observation_pack"), ref.component("action_fusion")]
}

ael.Invariant("completion_wakes_one_run") {
    category = "liveness"
    title = "一条完成消息只唤醒一个 run"
    statement = "一条后台完成消息要么被当前 run 在下一次模型请求前消化，要么在空闲时开一轮，不会在一个 run 结束后再起一轮。"
    description = "完成消息以 steer 投递且空闲与忙碌走同一条 tick 末尾 flush 路径；近 14 天两机 94 条完成消息回测里额外 run 为零。steer-followup.test.ts 钉着这条。"
    scope = [ref.component("bg_shell_notify"), ref.component("bg_shell_core")]
}

ael.Invariant("user_data_stays_readable") {
    category = "consistency"
    title = "既有用户数据保持可读"
    statement = "session entry 类型与磁盘布局是冻结的，既有用户数据永远能被新版本原样读取，core 不静默改写用户的设置文件。"
    description = "P0-CT-08 与 P0-CT-09 契约钉着布局；JSON 设置读不到就回 fallback，写是原子的；goal ledger 只追加。"
    scope = [ref.component("lib_contracts"), ref.component("bg_shell_core"), ref.component("goal_storage"), ref.component("protected_writes"), ref.component("review_core")]
}

ael.Invariant("permission_gate_is_never_skipped") {
    category = "consistency"
    title = "权限门永不被跳过"
    statement = "每次工具调用都经过裁决门，裁决器自身出错时拦截而不是放行；plan 硬限制与受保护文件守卫不因模式而豁免。"
    description = "只有循环熔断这一段 fail-open，它只是防呆不是权限门；bypass 档也在 deny 规则之后才放行。"
    scope = [ref.component("modes_adjudicator"), ref.component("modes_permissions"), ref.component("modes_bash_path"), ref.component("modes_approval"), ref.component("modes_loop_guard"), ref.component("modes_plan"), ref.component("modes_auto"), ref.component("rule_families"), ref.component("protected_writes")]
}

ael.Invariant("web_family_before_mcp_order") {
    category = "consistency"
    title = "web 规则族先于 mcp"
    statement = "规则族的注册顺序与询问顺序都是 core-internal、web、mcp，带 URL 的调用先命中域名规则。"
    scope = [ref.component("rule_family_seam"), ref.component("family_core_tools"), ref.component("family_web"), ref.component("family_mcp"), ref.component("modes_adjudicator")]
}

ael.Invariant("goal_completion_is_audited") {
    category = "consistency"
    title = "目标完成必须经审计"
    statement = "目标只有在独立审计通过后才被标记 complete，审计拒绝或不可用时目标停在原状态。"
    scope = [ref.component("goal_core"), ref.component("goal_audit")]
}

ael.Invariant("review_gate_verdict_is_enforced") {
    category = "consistency"
    title = "评审门禁的裁决被执行"
    statement = "gate 的裁决决定报告结论，报告阶段不能改写它；gate 关闭时报告里明示。"
    scope = [ref.component("review_gate"), ref.component("review_report"), ref.component("review_core")]
}

ael.Invariant("compaction_never_blocks_turn") {
    category = "liveness"
    title = "压缩不阻塞回合"
    statement = "预计算失败、候选不满足校验或提议被打断时，compaction 一律回退到宿主原生压缩并记指标，不拖住回合。"
    scope = [ref.component("compaction_controller")]
}

ael.Invariant("compaction_ledger_survives_apply") {
    category = "consistency"
    title = "ledger 随压缩一起落地"
    statement = "提议压缩时 ledger 已经渲染并自检通过；压缩被采纳后 ledger 在新上下文里，被打断时下一份从上一份 ledger 块接续。"
    scope = [ref.component("compaction_controller"), ref.component("compaction_ledger")]
}

ael.Invariant("ledger_self_check_only_rendered") {
    category = "consistency"
    title = "ledger 自检只看已渲染的 directive"
    statement = "自检核对的是已渲染进 ledger 块的 directive，超限被降级截掉的不计入缺失；cap overflow 的结果是降级而不是拒绝。"
    scope = [ref.component("compaction_ledger"), ref.component("compaction_controller")]
}

# ---------- 顶层操作 ----------

ael.Operation(ref.component("assembly"), "assemble") {
    interface = ref.interface("pi_extension_api")
    title = "装配模块"
    statement = "coreExtension 依次调用十三个模块工厂，每个工厂拿到同一个 ExtensionAPI。"
    description = "工厂列表是模块级常量，顺序固定；任何一个工厂抛错都会让后面的工厂不再装配。"
    calls = [
        ref.component("rule_family_seam").operation("register_builtin"), ref.component("ui").operation("register_cc_panels"), ref.component("economy_entry").operation("assemble"),
    ]
    post = ["总线上有初始快照，所有工具、命令与事件处理器都已注册"]
    errors = {
        "factory_failed": "某个工厂抛错：后续工厂不再装配，错误进 diag",
    }
    satisfies = [ref.requirement("one_package_one_entry")]
}

ael.Operation(ref.component("tooling"), "run_gates") {
    title = "跑三道门禁"
    statement = "check 跑 lint 与两遍 tsc，run-tests 按框架跑单元测试，contracts 跑跨包契约套件，三者都要退出码 0。"
    description = "scripts/run-tests.mjs 用 process.execPath 跑 typescript、vitest、tsx 的 JS 入口，node:test 的 preload 以 file URL 传入；pid 1 的用例在 win32 上跳过。"
    effects = { has = ["io", "blocking"], forbids = [] }
    post = ["三道门禁的退出码都是 0"]
    errors = {
        "gate_failed": "任一失败：非零退出码，输出不截断",
    }
    satisfies = [ref.requirement("native_windows_parity")]
}

ael.Operation(ref.component("tooling"), "lint_sources") {
    title = "lint 注释与 console"
    statement = "lint-comments 拒绝横幅、日期、说教标记与注释掉的代码，lint-console 拒绝 extensions/ 与 lib/ 里的 console.*。"
    description = "两条 lint 把仓库的约定变成确定性守卫，而不是靠提示词。"
    effects = { has = ["io"], forbids = [] }
}

ael.Operation(ref.component("tooling"), "replay_compaction") {
    title = "回放压缩"
    statement = "compaction-replay 系列脚本用真实的会话日志回放 compaction 的裁决，统计拒绝率、降级分布与经济性。"
    description = "回放 import 控制器、ledger 与 signals 的纯函数，不起 pi。"
    calls = [ref.component("compaction_controller").operation("on_boundary"), ref.component("compaction_signals").operation("observe_signals")]
    effects = { has = ["io"], forbids = [] }
}

# ---------- 顶层流程 ----------

ael.Flow("assembly_and_bus_publish") {
    mode = "pipeline"
    trigger = ref.component("assembly").operation("assemble")
    title = "装配与状态发布"
    statement = "pi 加载包时入口按固定顺序装配十三个模块，之后各模块只在事件处理器里同步发布总线快照。"
    steps = [
        ael.Step(ref.component("assembly").operation("assemble")) {
            action = "先装总线，再装各功能模块，内建规则族在 modes 之后、bg-shell 之前，最后是 cc 面板与 economy。"
        }
        ael.Step(ref.component("rule_family_seam").operation("register_builtin")) {
            action = "三族规则按 core-internal、web、mcp 的顺序注册进接缝。"
        }
        ael.Step(ref.component("ui").operation("register_cc_panels")) {
            action = "把面板形状函数注册到 pi-claude-code-tui；没有它就什么都不注册。"
        }
        ael.Step(ref.component("economy_entry").operation("assemble")) {
            action = "按 core-economy.json 装上经济层的两个子模块。"
        }
        ael.Step(ref.component("bus").operation("publish")) {
            action = "之后状态变化时整快照替换、revision 加一、派生 legacy 键；没有定时器也没有轮询。"
        }
    ]
    satisfies = [ref.requirement("one_package_one_entry")]
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}
