import ael
import ael.impl
import ael.ref

# ---------- 父组件：权限模式 ----------

ael.Component("modes") {
    satisfies = [ref.requirement("cc_style_permission_modes"), ref.requirement("subagent_asks_forwarded"), ref.requirement("native_windows_parity")]
    title = "权限模式 modes"
    statement = "extensions/modes 实现 ask、plan、auto、bypass 四种权限模式，是每次工具调用的唯一一道门，也是子会话权限请求的转发站。"
    description = "十个子模块：裁决器、规则与 profile、bash 与路径事实、扩展工厂与权限转发、循环熔断、auto 档的 classifier、plan 会话、工作统计、终端表面，以及随包发布的三个规则族（下分接缝与三族）。子模块之间可以互相 import，但不 import 其他功能模块。"
    implements = [ref.interface("pi_extension_api")]
    forbids = [
        ael.Forbid(ref.component("goal")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("compaction")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("review")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("bg_shell")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("economy")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("effort")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("rules")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("notes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("protected_writes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("assembly")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("tooling")) { per = [ref.decision("modules_couple_through_the_bus")] }
    ]
}

ael.Component("modes_adjudicator") {
    parent = ref.component("modes")
    visibility = "public"
    runtime = "同一个进程里的裁决器，由 tool_call 事件驱动"
    title = "裁决器 modes_adjudicator"
    statement = "裁决器在每次 tool_call 上收集事实、按当前模式与规则给出五种裁决之一，并把裁决翻译成弹窗、classifier 复核或放行。"
    description = "adjudicate.ts 的 createPermissionAdjudicator 是裁决器；adjudication-facts.ts 收集 bash 路径、规则与规则族事实；interpret.ts 把裁决翻译成 promptWithOptions / promptApproval / firstSeenPrompt / editWriteChoicePrompt；dangerous-permissions.ts 在 auto 档剥离危险规则；denial-tracking.ts 记连续拒绝；fusion-tools.ts 是融合工具的内嵌命令；test-fixtures.ts 随源码发布的测试夹具。"
    uses = [
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("modes_auto")) { purpose = "auto 档的 tier 判定与 classifier 复核" }
        ael.Use(ref.component("modes_bash_path")) { purpose = "bash 与路径事实、受保护路径" }
        ael.Use(ref.component("modes_permissions")) { purpose = "规则、profile 与当前模式" }
        ael.Use(ref.component("modes_plan")) { purpose = "plan 模式的会话状态与 plan 门禁" }
        ael.Use(ref.component("rule_family_seam")) { purpose = "registerRuleFamily 接缝、规则族注册表与会话放行" }
    ]
}

ael.Component("modes_permissions") {
    parent = ref.component("modes")
    visibility = "public"
    runtime = "同一个进程里的规则与 profile 加载器"
    title = "规则与 profile modes_permissions"
    statement = "规则与 profile 子模块负责规则文本的解析、全局 / 项目 / 内建规则的合并与 evaluateToolPermission，模型 profile 的加载与应用，permission-modes.json 配置，以及子会话的模式继承。"
    description = "profiles.ts 与 profile-apply.ts 让一次模式切换同时改思考档位等宿主设置；mode-inherit.ts 只在 PI_SUBAGENT_CHILD=1 时读 PERMISSION_MODES_INHERITED_MODE；mode-prompt.ts 是模式提示与阶段类型的来源。"
    uses = [
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("modes_auto")) { purpose = "auto 档的 tier 判定与 classifier 复核" }
        ael.Use(ref.component("modes_bash_path")) { purpose = "bash 与路径事实、受保护路径" }
        ael.Use(ref.component("modes_plan")) { purpose = "plan 模式的会话状态与 plan 门禁" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("rule_family_seam")) { purpose = "规则族接缝与会话放行" }
        ael.Use(ref.component("ui")) { purpose = "通知与弹窗的终端出口" }
    ]
    consumes = [ref.interface("settings_json")]
}

ael.Component("modes_bash_path") {
    parent = ref.component("modes")
    visibility = "public"
    runtime = "同一个进程里的纯函数"
    title = "bash 与路径事实 modes_bash_path"
    statement = "bash 与路径子模块把命令解析成事实：分档、重定向目标与写参数、敏感路径、受保护路径，以及 shell 规则与 auto 档规则的匹配。"
    description = "bash-path-check.ts 与 bash-permission-match.ts 共用 unquoteLiteral：带引号的 Windows 反斜杠按字面量解析；path-permission-match.ts 在 win32 下折叠大小写并兼容两种分隔符；protected-paths.ts 列出 pi 自己的受保护文件，protected-writes 直接 import 它；shell-rule-matching.ts 与 auto-rule-match.ts 做参数级的规则匹配。"
    uses = [
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("modes_permissions")) { purpose = "规则、profile 与当前模式" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
    ]
}

ael.Component("modes_approval") {
    parent = ref.component("modes")
    visibility = "public"
    runtime = "pi 进程内的扩展工厂，拦截 tool_call"
    title = "扩展工厂与权限转发 modes_approval"
    statement = "modes 的扩展工厂与权限请求转发的两端：注册事件与命令，把裁决翻成弹窗流程；子会话把请求写进转发目录，父会话轮询目录、弹窗裁决并回写。"
    description = "index.ts 注册 tool_call、before_agent_start、turn_start、turn_end、before_provider_request、message_*、model_select 等事件，装配入口只 import 它；approval-flow.ts 是裁决到弹窗的翻译；permission-forwarding.ts 是子会话端，forwarding-responder.ts 是父会话端，250 ms 轮询、600 s 超时。"
    uses = [
        ael.Use(ref.component("bus")) { purpose = "状态经总线发布" }
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("modes_adjudicator")) { purpose = "裁决器与事实函数" }
        ael.Use(ref.component("modes_auto")) { purpose = "auto 档的 tier 判定与 classifier 复核" }
        ael.Use(ref.component("modes_bash_path")) { purpose = "bash 与路径事实、受保护路径" }
        ael.Use(ref.component("modes_loop_guard")) { purpose = "批量去重与父循环熔断" }
        ael.Use(ref.component("modes_permissions")) { purpose = "规则、profile 与当前模式" }
        ael.Use(ref.component("modes_plan")) { purpose = "plan 模式的会话状态与 plan 门禁" }
        ael.Use(ref.component("modes_stats")) { purpose = "流式累计工作统计并交给总线" }
        ael.Use(ref.component("modes_ui")) { purpose = "确认框、plan 审批、页脚与 plan 部件" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("published_types")) { purpose = "总线快照的契约类型" }
        ael.Use(ref.component("rule_family_seam")) { purpose = "规则族接缝与会话放行" }
        ael.Use(ref.component("ui")) { purpose = "通知与弹窗的终端出口" }
    ]
    consumes = [ref.interface("pi_extension_api")]
}

ael.Component("modes_loop_guard") {
    parent = ref.component("modes")
    visibility = "internal"
    runtime = "同一个进程里的纯函数与小状态"
    title = "循环熔断 modes_loop_guard"
    statement = "loop-guard.ts 用同一批里的重复 toolCallId 与父调用下重复的动作键，拦下模型原地打转的工具调用。"
    description = "createParentLoopBreaker 最多记 256 个父调用、每个父调用 64 个键，同一键重复 20 次即拦；这一段出错时 fail-open 并记警告。"
}

ael.Component("modes_auto") {
    parent = ref.component("modes")
    visibility = "internal"
    runtime = "同一个进程里的 classifier 客户端与风险判定"
    title = "auto 档 modes_auto"
    statement = "auto-engine.ts 把命令分成三档：低风险直接放行，白名单脚本放行，高风险交 classifier 复核。"
    description = "auto-risk.ts 的 checkAutoRisk 给出档位；bash-analysis.ts 的 classifyBashTiers 识别读类、写类与危险命令；classifier-*.ts 是 classifier 客户端、提示词、转录投影、重试与脱敏；denial-tracking.ts 在 classifier 连续拒绝后退回弹窗。"
    uses = [
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("modes_adjudicator")) { purpose = "裁决器与事实函数" }
        ael.Use(ref.component("modes_bash_path")) { purpose = "bash 与路径事实、受保护路径" }
        ael.Use(ref.component("modes_permissions")) { purpose = "规则、profile 与当前模式" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("typebox")) { purpose = "工具入参 schema" }
    ]
    consumes = [ref.interface("pi_extension_api")]
}

ael.Component("modes_plan") {
    parent = ref.component("modes")
    visibility = "internal"
    runtime = "同一个进程里的 plan 会话"
    title = "plan 会话 modes_plan"
    statement = "plan-session.ts 维护 plan 模式的 exploring、refining、executing 三阶段，plan.ts 读写 plan 文件并抽取待办项。"
    description = "plan-gate.ts 的 planHardBlock 在 plan 模式下硬拦写操作，不受 allow / ask 规则影响；切换模式时重置阶段。"
    uses = [
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("modes_adjudicator")) { purpose = "裁决器与事实函数" }
        ael.Use(ref.component("modes_bash_path")) { purpose = "bash 与路径事实、受保护路径" }
        ael.Use(ref.component("modes_permissions")) { purpose = "规则、profile 与当前模式" }
        ael.Use(ref.component("modes_ui")) { purpose = "确认框、plan 审批、页脚与 plan 部件" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
        ael.Use(ref.component("typebox")) { purpose = "工具入参 schema" }
        ael.Use(ref.component("ui")) { purpose = "通知与弹窗的终端出口" }
    ]
    consumes = [ref.interface("pi_extension_api")]
}

ael.Component("modes_stats") {
    parent = ref.component("modes")
    visibility = "internal"
    runtime = "同一个进程里的流式统计"
    title = "工作统计 modes_stats"
    statement = "working-stats.ts 与 branch-stats.ts 只对新增的分支条目增量累计用量，再由 stats-presenter.ts 整理成总线上的工作统计。"
    description = "pi 在流式输出期间冻结分支，所以按新条目累加而不用每次 message_update 重算整段会话。"
    uses = [
        ael.Use(ref.component("bus")) { purpose = "状态经总线发布" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("modes_approval")) { purpose = "扩展工厂与权限转发" }
        ael.Use(ref.component("modes_ui")) { purpose = "确认框、plan 审批、页脚与 plan 部件" }
        ael.Use(ref.component("published_types")) { purpose = "总线快照的契约类型" }
        ael.Use(ref.component("ui")) { purpose = "通知与弹窗的终端出口" }
    ]
    consumes = [ref.interface("capability_bus_v2")]
}

ael.Component("modes_ui") {
    parent = ref.component("modes")
    visibility = "internal"
    runtime = "同一个进程里的 pi-tui 组件"
    title = "终端表面 modes_ui"
    statement = "extensions/modes/ui 是 modes 自己的 pi-tui 组件：确认框、plan 审批弹窗、plan 部件、页脚行与模式元数据。"
    description = "runPlanApprovalDialog 把 plan 全文渲染成可滚动的审批框；confirmChoice 是通用的二选一；footer.ts 缩短路径给页脚。"
    uses = [
        ael.Use(ref.component("bus")) { purpose = "状态经总线发布" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("modes_permissions")) { purpose = "规则、profile 与当前模式" }
        ael.Use(ref.component("modes_plan")) { purpose = "plan 模式的会话状态与 plan 门禁" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
    ]
    consumes = [ref.interface("pi_extension_api")]
}

ael.Component("rule_family_seam") {
    parent = ref.component("rule_families")
    visibility = "public"
    runtime = "pi 进程内的扩展工厂，由装配入口注册"
    title = "规则族接缝 rule_family_seam"
    statement = "规则族接缝：registerRuleFamily 让更多治理族挂进裁决门，并维护会话级放行（session grants）；families/index.ts 是三族随包发布的装配入口。"
    description = "注册顺序 core-internal、web、mcp 固定；装配入口直接调 registerBuiltinRuleFamilies。grantSession / hasSessionGrant / clearSessionGrants 都在 rule-families.ts。"
    uses = [
        ael.Use(ref.component("family_core_tools")) { purpose = "core-internal 族" }
        ael.Use(ref.component("family_mcp")) { purpose = "mcp 族" }
        ael.Use(ref.component("family_web")) { purpose = "web 族" }
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("modes_permissions")) { purpose = "规则、profile 与当前模式" }
    ]
}

ael.Component("family_core_tools") {
    parent = ref.component("rule_families")
    visibility = "internal"
    runtime = "pi 进程内的扩展工厂，由装配入口注册"
    title = "core-internal 族 family_core_tools"
    statement = "core-internal 族是 pi 自己那一组工具（bash、edit、write、read 等）的规则，是三族里的第一族。"
    description = "规则文本来自 lib/core-internal-tools.ts 的清单；auto 档在裁决器里剥离其中的危险条目。"
    uses = [
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("modes_permissions")) { purpose = "规则、profile 与当前模式" }
        ael.Use(ref.component("rule_family_seam")) { purpose = "规则族接缝与会话放行" }
    ]
}

ael.Component("family_web") {
    parent = ref.component("rule_families")
    visibility = "internal"
    runtime = "pi 进程内的扩展工厂，由装配入口注册"
    title = "web 族 family_web"
    statement = "web 族是带域名的规则，必须先于 mcp 族注册，这样带 URL 的调用先命中域名规则。"
    description = "域名匹配在 canonicalize 之后的 URL 上做，plan 门禁共用同一套路径事实。"
    uses = [
        ael.Use(ref.component("family_mcp")) { purpose = "mcp 族" }
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("modes_permissions")) { purpose = "规则、profile 与当前模式" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("rule_family_seam")) { purpose = "规则族接缝与会话放行" }
    ]
    consumes = [ref.interface("settings_json")]
}

ael.Component("family_mcp") {
    parent = ref.component("rule_families")
    visibility = "internal"
    runtime = "pi 进程内的扩展工厂，由装配入口注册"
    title = "mcp 族 family_mcp"
    statement = "mcp 族处理 MCP 形态的工具调用：family.ts 的 canonicalizeMcpTool 是「是否为 MCP 形态工具」的唯一权威，broker.ts 处理子代理转发，declaration-meter.ts 与 panel.ts 做声明计量。"
    description = "形态核心复用 lib/mcp-shape.ts，不写第二份形态测试；族只依赖接缝类型与 lib。"
    uses = [
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("modes_permissions")) { purpose = "规则、profile 与当前模式" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("rule_family_seam")) { purpose = "规则族接缝与会话放行" }
    ]
    consumes = [ref.interface("settings_json")]
}

ael.Component("rule_families") {
    parent = ref.component("modes")
    runtime = "pi 进程内的扩展工厂，由装配入口注册"
    title = "内建规则族 rule families"
    statement = "extensions/modes/families 提供随包发布的三族规则，按 core-internal、web、mcp 的顺序注册进 modes 的规则族接缝。"
    description = "四个子模块：接缝（rule-families.ts 与 families/index.ts）、core-internal 族、web 族、mcp 族。族只能依赖接缝类型与 lib；裁决器反过来 import 族的注册入口。"
}

impl.Bind(ref.component("modes_adjudicator")) {
    owns = [
        impl.glob("extensions/modes/adjudicate.ts", "adjudicate")
        impl.glob("extensions/modes/adjudication-facts.ts", "adjudication-facts")
        impl.glob("extensions/modes/interpret.ts", "interpret")
        impl.glob("extensions/modes/dangerous-permissions.ts", "dangerous-permissions")
        impl.glob("extensions/modes/denial-tracking.ts", "denial-tracking")
        impl.glob("extensions/modes/fusion-tools.ts", "fusion-tools")
        impl.glob("extensions/modes/test-fixtures.ts", "test-fixtures")
    ]
}

impl.Bind(ref.component("modes_permissions")) {
    owns = [
        impl.glob("extensions/modes/permissions.ts", "permissions")
        impl.glob("extensions/modes/permission-rule-parser.ts", "permission-rule-parser")
        impl.glob("extensions/modes/permissions-loader.ts", "permissions-loader")
        impl.glob("extensions/modes/profiles.ts", "profiles")
        impl.glob("extensions/modes/profile-apply.ts", "profile-apply")
        impl.glob("extensions/modes/config.ts", "config")
        impl.glob("extensions/modes/mode-inherit.ts", "mode-inherit")
        impl.glob("extensions/modes/mode-prompt.ts", "mode-prompt")
    ]
}

impl.Bind(ref.component("modes_bash_path")) {
    owns = [
        impl.glob("extensions/modes/bash-analysis.ts", "bash-analysis")
        impl.glob("extensions/modes/bash-path-check.ts", "bash-path-check")
        impl.glob("extensions/modes/bash-permission-match.ts", "bash-permission-match")
        impl.glob("extensions/modes/path-permission-match.ts", "path-permission-match")
        impl.glob("extensions/modes/path-safety.ts", "path-safety")
        impl.glob("extensions/modes/protected-paths.ts", "protected-paths")
        impl.glob("extensions/modes/shell-rule-matching.ts", "shell-rule-matching")
        impl.glob("extensions/modes/auto-rule-match.ts", "auto-rule-match")
    ]
}

impl.Bind(ref.component("modes_approval")) {
    owns = [
        impl.glob("extensions/modes/approval-flow.ts", "approval-flow")
        impl.glob("extensions/modes/permission-forwarding.ts", "permission-forwarding")
        impl.glob("extensions/modes/forwarding-responder.ts", "forwarding-responder")
        impl.glob("extensions/modes/index.ts", "index")
    ]
}

impl.Bind(ref.component("modes_loop_guard")) {
    owns = [impl.glob("extensions/modes/loop-guard.ts", "批量去重与父循环熔断")]
}

impl.Bind(ref.component("modes_auto")) {
    owns = [
        impl.glob("extensions/modes/auto-engine.ts", "auto 档引擎")
        impl.glob("extensions/modes/auto-risk.ts", "风险判定")
        impl.glob("extensions/modes/classifier-*.ts", "classifier 客户端、提示词、转录、重试、脱敏、投影")
        impl.glob("extensions/modes/classifier-prompts/**", "classifier 提示词")
    ]
}

impl.Bind(ref.component("modes_plan")) {
    owns = [
        impl.glob("extensions/modes/plan.ts", "plan 文件与待办项")
        impl.glob("extensions/modes/plan-gate.ts", "plan 硬限制")
        impl.glob("extensions/modes/plan-session.ts", "plan 会话与阶段")
    ]
}

impl.Bind(ref.component("modes_stats")) {
    owns = [
        impl.glob("extensions/modes/working-stats.ts", "流式用量累计")
        impl.glob("extensions/modes/stats-presenter.ts", "统计呈现")
        impl.glob("extensions/modes/branch-stats.ts", "分支统计")
    ]
}

impl.Bind(ref.component("modes_ui")) {
    owns = [impl.glob("extensions/modes/ui/**", "modes 自己的终端组件")]
}

impl.Bind(ref.component("rule_family_seam")) {
    owns = [
        impl.glob("extensions/modes/rule-families.ts", "规则族接缝与会话放行")
        impl.glob("extensions/modes/families/index.ts", "三族装配入口")
    ]
}

impl.Bind(ref.component("family_core_tools")) {
    owns = [impl.glob("extensions/modes/families/core-tools.ts", "core-internal 族")]
}

impl.Bind(ref.component("family_web")) {
    owns = [impl.glob("extensions/modes/families/web.ts", "web 族")]
}

impl.Bind(ref.component("family_mcp")) {
    owns = [
        impl.glob("extensions/modes/families/mcp/broker.ts", "broker")
        impl.glob("extensions/modes/families/mcp/declaration-meter.ts", "declaration-meter")
        impl.glob("extensions/modes/families/mcp/family.ts", "family")
        impl.glob("extensions/modes/families/mcp/index.ts", "index")
        impl.glob("extensions/modes/families/mcp/panel.ts", "panel")
    ]
}

ael.Operation(ref.component("modes_bash_path"), "check_bash_path") {
    title = "解析 bash 命令里的路径"
    statement = "bash 路径检查把命令里的重定向目标、写参数与敏感路径解析成绝对路径，再交给规则匹配。"
    description = "带引号的 Windows 反斜杠路径按字面量解析；路径比较在 win32 下折叠大小写并兼容两种分隔符；&& 链上的字面 cd 会移动后续段的基准目录。"
    satisfies = [ref.requirement("native_windows_parity")]
}

# ---------- 配置 ----------

ael.Config(ref.component("modes_bash_path"), "bash_path_checks") {
    set_at = "boot"
    values = ["all", "safety", "deny", "off"]
    default = "all"
    title = "bash 路径检查档位"
    statement = "bashPathChecks 决定 bash 命令里的路径要过哪几类检查，环境变量 PI_CORE_BASH_PATH_CHECKS 优先于配置文件。"
    description = "all 全开；safety 只查受保护写；deny 只查 deny 规则；off 全关。"
}

ael.Config(ref.component("modes_auto"), "classifier_enabled") {
    set_at = "boot"
    values = ["true", "false"]
    default = "true"
    title = "classifier 开关"
    statement = "permission-modes.json 的 classifier.enabled 决定 auto 档是否对 tier-3 调用跑 classifier。"
    description = "关掉后 tier-3 直接弹窗。"
}

ael.Config(ref.component("modes_auto"), "classifier_fail_closed") {
    set_at = "boot"
    values = ["true", "false"]
    default = "true"
    title = "classifier 失败即拒绝"
    statement = "classifier.failClosed 为 true 时 classifier 不可用或超时就拒绝调用，为 false 时退回弹窗。"
    description = "重试次数由 MAX_CLASSIFIER_FAILURES 钉住，单次超时 timeoutMs 缺省 15 秒。"
}

# ---------- 操作：裁决门 ----------

ael.Operation(ref.component("modes_approval"), "gate_tool_call") {
    interface = ref.interface("pi_extension_api")
    title = "tool_call 裁决门"
    statement = "index.ts 的 tool_call 处理器是每次工具调用的唯一入口：先过循环熔断，再调裁决器，按裁决结果放行、拦截、弹窗或交 classifier 复核。"
    description = "处理器把裁决器的 Block 翻译成 pi 的事件动作：block 直接返回原因；prompt 走 approval-flow 的弹窗；classify 调 auto 档引擎；plan 的硬限制与子会话的转发请求也在这里分流。"
    pre = ["事件来自 pi 的 tool_call，带 toolName 与 input", "当前会话的模式已解析（含子会话继承）"]
    post = ["返回一个 Block：放行、拦截并附原因、或请求弹窗", "被拒绝的调用不会到达工具执行"]
    errors = {
        "loop_blocked": "同一批重复或父循环熔断：block，原因是重复的工具调用",
        "denied_by_rule": "命中 deny 规则或 bash 路径 deny：block，原因带规则来源",
        "plan_hard_block": "plan 模式下的写操作：block，不弹窗",
        "adjudicator_failed": "裁决器抛错：block 并写明「permission check failed」，不 fail-open",
    }
    reads = [ref.component("modes_permissions").state("permission_mode"), ref.component("rule_family_seam").state("session_grants")]
    preserves = [ref.invariant("permission_gate_is_never_skipped"), ref.invariant("web_family_before_mcp_order")]
    satisfies = [ref.requirement("cc_style_permission_modes"), ref.requirement("native_windows_parity")]
    calls = [ref.component("modes_loop_guard").operation("check_loop"), ref.component("modes_adjudicator").operation("adjudicate_call"), ref.component("modes_auto").operation("classify_tier3"), ref.component("modes_ui").operation("confirm_choice"), ref.component("modes_approval").operation("forward_permission_ask")]

}

ael.Operation(ref.component("modes_adjudicator"), "adjudicate_call") {
    title = "裁决一次调用"
    statement = "createPermissionAdjudicator 收齐 bash 路径、规则与规则族三类事实，按当前模式给出 allow、deny、prompt、firstSeen 或 classify。"
    description = "adjudicate.ts 的顺序是：硬拦截（规则 deny、bash 路径 deny）→ bypass 档在规则之后放行 → plan 硬限制 → 规则 allow → 规则族 firstSeen → auto 档 classify 或 allow → ask 规则 → 兜底 prompt。"
    pre = ["工具名、参数与当前模式已知"]
    post = ["一个带原因的裁决，不含任何弹窗或 UI 动作"]
    reads = [ref.component("modes_permissions").state("permission_mode"), ref.component("rule_family_seam").state("session_grants")]
    preserves = [ref.invariant("permission_gate_is_never_skipped"), ref.invariant("web_family_before_mcp_order")]
    calls = [ref.component("modes_bash_path").operation("check_bash_path"), ref.component("modes_permissions").operation("resolve_rules"), ref.component("rule_family_seam").operation("match_family"), ref.component("modes_plan").operation("hard_block_writes"), ref.component("modes_auto").operation("check_auto_risk")]

}

ael.Operation(ref.component("modes_permissions"), "apply_mode_profile") {
    title = "应用模型 profile"
    statement = "profile-apply.ts 在模式切换时按 profile 改思考档位等宿主设置，经 effort-owner 这一个归属调用 setThinkingLevel。"
    calls = [ref.component("lib_contracts").operation("resolve_effort_owner"), ref.component("ui").operation("notify")]
    post = ["宿主的思考档位与 profile 一致，或按优先级链被 env 钉死值 / 会话显式选择覆盖"]
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

ael.Operation(ref.component("modes_loop_guard"), "check_loop") {
    title = "循环熔断"
    statement = "checkBatchDup 拦同一批里重复的 toolCallId，parentLoopBreaker 拦子调用在同一个父调用下重复同一个动作。"
    description = "熔断自身出错时 fail-open 并记警告，与裁决器的 fail-closed 相反：它只是防呆，不是权限门。"
    errors = {
        "guard_failed_open": "熔断检查抛错：放行并写 diag 警告",
    }
    preserves = [ref.invariant("permission_gate_is_never_skipped")]
    reads = [ref.component("modes_loop_guard").state("loop_guard")]
    writes = [ref.component("modes_loop_guard").state("loop_guard")]

}

ael.Operation(ref.component("modes_permissions"), "resolve_rules") {
    title = "合并并评估规则"
    statement = "loadMergedPermissionRules 合并内建、全局与项目规则，evaluateToolPermission 按 pi 工具名映射到 CC 工具名后逐条匹配。"
    description = "规则缓存按文件 mtime 失效；项目规则文件没有被 gitignore 时给一次警告；畸形规则被 sanitizePermissionModesConfig 过滤并一次性告警。"
    pre = ["permission-modes.json 与项目规则文件可读；读不到按空规则继续"]
    post = ["返回合并后的 allow / deny / ask 三组规则与命中的那条规则"]
    errors = {
        "invalid_rules": "规则列表里有非字符串：过滤掉并告警，其余规则照常生效",
    }
    calls = [ref.component("lib_contracts").operation("load_settings")]

}

ael.Operation(ref.component("rule_family_seam"), "register_builtin") {
    title = "注册内建规则族"
    statement = "families/index.ts 的 registerBuiltinRuleFamilies 按 core-internal、web、mcp 的顺序把三族规则注册进 modes 的接缝。"
    description = "注册顺序就是询问顺序，带 URL 的调用因此先命中 web 的域名规则再到 mcp。"
    calls = [
        ref.component("family_core_tools").operation("register_core_tools"), ref.component("family_web").operation("register_web"), ref.component("family_mcp").operation("register_mcp"),
    ]
    post = ["规则族注册表里依次有 core-internal、web、mcp 三族"]
    writes = [ref.component("rule_family_seam").state("registry")]
    preserves = [ref.invariant("web_family_before_mcp_order")]
    satisfies = [ref.requirement("cc_style_permission_modes")]
}

ael.Operation(ref.component("family_core_tools"), "register_core_tools") {
    title = "注册 core-internal 族"
    statement = "core-tools.ts 用 lib/core-internal-tools.ts 的工具清单生成 core-internal 族并挂到接缝上。"
    calls = [ref.component("lib_contracts").operation("list_core_internal_tools")]
    writes = [ref.component("rule_family_seam").state("registry")]
}

ael.Operation(ref.component("family_web"), "register_web") {
    title = "注册 web 族"
    statement = "web.ts 注册带域名规则的 web 族。"
    writes = [ref.component("rule_family_seam").state("registry")]
}

ael.Operation(ref.component("family_mcp"), "register_mcp") {
    title = "注册 mcp 族"
    statement = "mcp/index.ts 注册 mcp 族，形态判定统一走 family.ts 的 canonicalizeMcpTool。"
    calls = [ref.component("family_mcp").operation("canonicalize_mcp_tool")]
    writes = [ref.component("rule_family_seam").state("registry")]
}

ael.Operation(ref.component("family_mcp"), "canonicalize_mcp_tool") {
    title = "判定并规范化 MCP 调用"
    statement = "canonicalizeMcpTool 是「是否为 MCP 形态工具」的唯一权威：形态核心复用 lib/mcp-shape.ts，认领后把调用规范化成带服务名与工具名的形状。"
    calls = [ref.component("lib_contracts").operation("match_mcp_shape")]
    post = ["规范化后的 MCP 调用，或不是 MCP 形态的结论"]
    preserves = [ref.invariant("web_family_before_mcp_order")]
}

ael.Operation(ref.component("rule_family_seam"), "match_family") {
    title = "问规则族认领"
    statement = "matchFamily 按注册顺序问每一族是否认领这次调用，familyVerdictFor 给出 firstSeen、prompt 或 allow。"
    description = "认领的依据是工具名与入参的形状；MCP 形态由 canonicalizeMcpTool 判定，带 server 名的调用整体归 mcp 族。"
    reads = [ref.component("rule_family_seam").state("registry")]
    preserves = [ref.invariant("web_family_before_mcp_order"), ref.invariant("permission_gate_is_never_skipped")]
}

ael.Operation(ref.component("family_mcp"), "meter_declarations") {
    title = "MCP 声明计量"
    statement = "declaration-meter.ts 统计每个 MCP server 的工具声明占用，超过阈值的 server 走 pi 原生的 exposure 档位瘦身。"
    description = "只计量与建议，不发明第二套 exposure 机制。"
}

ael.Operation(ref.component("modes_auto"), "classify_tier3") {
    title = "classifier 复核高风险调用"
    statement = "approveTier3 对 tier-3 调用跑 classifier：带转录与 AGENTS.md 构造提示词，按 attempts × timeoutMs 重试，解析 XML 裁决。"
    description = "裁决允许就放行，拒绝就拦；classifier 不可用时按 classifier_fail_closed 决定拒绝还是退回弹窗；连续拒绝后 shouldFallbackToPrompting 让后续调用直接弹窗。"
    pre = ["auto 档且 classifier_enabled", "调用被 checkAutoRisk 判为 tier-3"]
    post = ["放行、拒绝或退回弹窗三者之一，并记录拒绝计数"]
    errors = {
        "classifier_unavailable": "重试耗尽仍拿不到裁决：failClosed 为 true 则拒绝，否则退回弹窗",
        "verdict_unparsable": "XML 裁决解析失败：按不可用处理",
    }
    when = [ael.ConfigGate { config = ref.component("modes_auto").config("classifier_enabled"), any_of = ["true"] }]
    reads = [ref.component("modes_auto").state("denial_tracking")]
    writes = [ref.component("modes_auto").state("denial_tracking")]
    effects = { has = ["blocking"], forbids = [] }
    preserves = [ref.invariant("permission_gate_is_never_skipped")]
    calls = [ref.component("modes_auto").operation("project_transcript"), ref.component("modes_auto").operation("call_classifier_with_retry"), ref.component("modes_auto").operation("parse_classifier_verdict")]

}

ael.Operation(ref.component("modes_auto"), "check_auto_risk") {
    title = "判定风险档位"
    statement = "checkAutoRisk 把一次调用分到 tier-1 直接放行、tier-2 白名单放行或 tier-3 交 classifier。"
    description = "classifyBashTiers 识别读类、写类与危险命令；宽泛的包管理器 allow 规则在进 auto 档时被剥离，git hook 与 worktree 类命令降到 tier-3。"
    post = ["返回档位与给 classifier 的审查标签"]
}

ael.Operation(ref.component("modes_approval"), "set_mode") {
    title = "切换权限模式"
    statement = "用户用 /permission-mode 或终端选择器切换模式：index.ts 重置 plan 会话、清空会话授权、按需剥离或恢复危险规则，应用 profile 并把新模式发布到总线。"
    description = "切进 auto 档时剥离危险规则，切出时恢复；bypass 指示器随模式开关；profile 的宿主设置由 modes_permissions 应用。"
    calls = [
        ref.component("modes_plan").operation("reset_on_mode_switch"), ref.component("modes_adjudicator").operation("strip_dangerous_rules"), ref.component("modes_permissions").operation("apply_mode_profile"), ref.component("bus").operation("publish"),
    ]
    writes = [ref.component("modes_permissions").state("permission_mode"), ref.component("rule_family_seam").state("session_grants")]
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}

ael.Operation(ref.component("modes_adjudicator"), "strip_dangerous_rules") {
    title = "剥离危险规则"
    statement = "stripDangerousPermissionRules 在进入 auto / bypass 档时移除过宽的 allow 规则，restoreDangerousPermissionRules 在离开时放回。"
    description = "isDangerousBashPermission 判定类似 Bash(*) 这种会让 auto 档形同虚设的规则。"
}

ael.Operation(ref.component("modes_permissions"), "inherit_mode_for_child") {
    title = "子会话继承模式"
    statement = "applyInheritedModeForChild 读 PERMISSION_MODES_INHERITED_MODE，只在 PI_SUBAGENT_CHILD=1 时把它当成本会话的初始模式。"
    description = "非法值被忽略，退回默认的 ask。"
    pre = ["PI_SUBAGENT_CHILD=1 与 PERMISSION_MODES_INHERITED_MODE 同时存在"]
    post = ["子会话以继承的模式启动，并经总线发布"]
    errors = {
        "invalid_inherited_mode": "值不在四种模式内：忽略，按 ask 启动",
    }
    writes = [ref.component("modes_permissions").state("permission_mode")]
}

ael.Operation(ref.component("modes_approval"), "forward_permission_ask") {
    interface = ref.interface("forwarding_requests_dir")
    title = "子会话转发权限请求"
    statement = "子会话把无法自己裁决的权限请求写进转发目录，然后以 250 ms 间隔轮询父会话的响应，最长等 600 秒。"
    description = "writeForwardedRequest 写请求文件，pollForwardedResponse 等响应；响应是 allow、allow_always_local、allow_always_global、block 四种之一。"
    pre = ["PI_SUBAGENT_CHILD=1 且父会话在线"]
    post = ["拿到四种裁决之一并应用到本会话"]
    errors = {
        "timeout": "600 秒内没有响应：退回子会话自己的裁决",
        "invalid_response": "响应文件形状不对：忽略并继续轮询",
    }
    writes = [ref.component("modes_approval").state("forwarded_request")]
    effects = { has = ["blocking", "io"], forbids = [] }
    satisfies = [ref.requirement("subagent_asks_forwarded")]
}

ael.Operation(ref.component("modes_approval"), "answer_forwarded_ask") {
    interface = ref.interface("forwarding_requests_dir")
    title = "父会话回应转发请求"
    statement = "父会话的 createForwardingPoller 每 250 ms 扫一次转发目录，对每条请求弹窗，把用户的裁决写成响应文件。"
    description = "响应由 writeForwardedResponse 原子写入；请求文件处理后删除。"
    reads = [ref.component("modes_approval").state("forwarded_request")]
    writes = [ref.component("modes_approval").state("forwarded_request")]
    effects = { has = ["io"], forbids = [] }
    satisfies = [ref.requirement("subagent_asks_forwarded")]
    description = "弹窗经 approval-flow 与 modes 的确认框，响应文件名即请求 id。"

}

ael.Operation(ref.component("modes_plan"), "hard_block_writes") {
    title = "plan 硬限制"
    statement = "planHardBlock 在 plan 模式下拦截写操作与 codemode 本体，不受 allow / ask 规则影响。"
    description = "只读命令与字面 cd 链放行；plan 文件本身是唯一可写的目标。"
    preserves = [ref.invariant("permission_gate_is_never_skipped")]
}

ael.Operation(ref.component("modes_plan"), "reset_on_mode_switch") {
    title = "切换时重置 plan 会话"
    statement = "离开 plan 模式时清空阶段与待办项，plan 文件保留在磁盘上。"
    writes = [ref.component("modes_plan").state("plan_session")]
}

ael.Operation(ref.component("modes_plan"), "track_plan_progress") {
    title = "跟踪 plan 进度"
    statement = "turn_end 时从助手消息里抽取待办项与已完成的步骤，推进 exploring、refining、executing 三阶段并更新 plan 部件。"
    description = "isCompletionSignal 判断计划是否写完；extractTodoItems 解析编号列表；plan 文件内容变化时重算 hash。"
    writes = [ref.component("modes_plan").state("plan_session"), ref.component("modes_plan").state("plan_file")]
    calls = [ref.component("modes_ui").operation("update_plan_widget"), ref.component("modes_ui").operation("run_plan_approval_dialog")]

}

ael.Operation(ref.component("modes_ui"), "run_plan_approval_dialog") {
    title = "plan 审批弹窗"
    statement = "runPlanApprovalDialog 把 plan 全文渲染成可滚动的审批框，等用户选执行、留在 plan 或修改。"
    description = "视口行数按终端尺寸计算，滚轮事件解析成翻页；审批通过才切到执行档。"
    effects = { has = ["blocking"], forbids = [] }
    description = "选择结果交回 approval-flow，由 index.ts 据此切换模式。"

}

ael.Operation(ref.component("modes_ui"), "confirm_choice") {
    title = "确认框"
    statement = "confirmChoice 弹一个带标题与选项的确认框，把用户的选择返回给调用方。"
    effects = { has = ["blocking"], forbids = [] }
}

ael.Operation(ref.component("modes_ui"), "update_plan_widget") {
    title = "更新 plan 部件"
    statement = "updatePlanWidget 把待办项渲染成 plan 部件，clearPlanWidget 在离开 plan 模式时清掉。"
}

ael.Operation(ref.component("modes_stats"), "accumulate_working_stats") {
    title = "增量累计工作统计"
    statement = "message_update 与 message_end 只对新增的分支条目累计 token 与工具调用，不重算整段会话。"
    description = "accumulateBranchStats 是纯函数；会话分支被切换时按 entry id 重新对齐。"
    calls = [ref.component("bus").operation("publish")]
    writes = [ref.component("modes_stats").state("working_stats")]
}

ael.Operation(ref.component("modes_approval"), "fail_closed") {
    title = "裁决失败即拦截"
    statement = "tool_call 处理器捕到裁决器抛出的错误时返回 block 并写明 permission check failed，同时把错误写进诊断日志；不放行。"
    calls = [ref.component("lib_platform").operation("append_diag")]
    post = ["一个带原因的 block，调用不会到达工具执行"]
    preserves = [ref.invariant("permission_gate_is_never_skipped")]
}

ael.Operation(ref.component("modes_auto"), "project_transcript") {
    title = "投影并脱敏转录"
    statement = "buildTranscriptForClassifier 从当前分支构造转录条目，compactTranscriptEntry 逐条压缩，redactForClassifier 脱敏并限长，再拼上 AGENTS.md 与分类器系统提示词。"
    post = ["一份带限制长度的分类器输入"]
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

ael.Operation(ref.component("modes_auto"), "call_classifier_with_retry") {
    title = "带重试地调 classifier"
    statement = "classifyToolCall 按 classifier 阶段配置调模型，runClassifierAttempts 负责重试与时钟；同一调用的 verdict 有缓存，缓存随会话树变化失效。"
    calls = [ref.component("modes_auto").operation("parse_classifier_verdict")]
    pre = ["classifier 已配置且模型可解析"]
    post = ["一次 verdict，或重试耗尽"]
    errors = {
        "model_failed": "模型调用失败或输出不是合法 XML：重试耗尽后抛错",
    }
    effects = { has = ["io", "blocking", "allocates"], forbids = [] }
}

ael.Operation(ref.component("modes_auto"), "parse_classifier_verdict") {
    title = "解析 classifier 裁决"
    statement = "parseClassifierVerdict 解析 XML verdict：allow 直接放行，其余理由回到裁决器变成 prompt 或 deny。"
    post = ["allow，或带理由的拒绝"]
    errors = {
        "bad_xml": "输出不是合法 verdict：视为失败",
    }
}

ael.Operation(ref.component("modes_auto"), "record_unavailable") {
    title = "记下 classifier 不可用"
    statement = "classifier 不可用或重试耗尽时生成 buildClassifierUnavailableMessage，并按 classifier_fail_closed 决定拦截还是退回弹窗。"
    post = ["拦截，或一次普通弹窗"]
    preserves = [ref.invariant("permission_gate_is_never_skipped")]
}

# ---------- 状态 ----------

ael.State(ref.component("modes_loop_guard"), "loop_guard") {
    form = "cache"
    persistence = "memory"
    access = "owner_only"
    concurrency = "single_owner"
    consistency = "有界：最多 256 个父调用、每个 64 个键，超出的按 LRU 淘汰"
    invalidation = "每轮 turn_start 清空批量去重；父调用表按键 LRU 淘汰，会话结束整体丢弃"
    title = "熔断计数"
    statement = "批量去重记同一批里见过的 toolCallId，父循环熔断记每个父调用下各动作键的出现次数，同一键重复 20 次即拦。"
    description = "这一段出错时 fail-open 并记警告；它只是防呆，不是权限门。"
    phases = ["tracking", "tripped"]
    transitions = [
        ael.Transition {
            from = "tracking"
            to = "tripped"
            via = [ref.component("modes_loop_guard").operation("check_loop")]
            condition = "同一批重复的 toolCallId，或同一父调用下同一动作键重复 20 次"
        }
    ]
}

ael.State(ref.component("modes_permissions"), "permission_mode") {
    form = "store"
    persistence = "memory"
    access = "shared_write"
    concurrency = "atomic"
    consistency = "切换后整快照替换，legacy 键同步派生"
    phases = ["ask", "plan", "auto", "bypass"]
    transitions = [
        ael.Transition {
            from = "ask"
            to = "plan"
            via = [ref.component("modes_approval").operation("set_mode")]
            condition = "用户选择 plan；进入后先建 plan 文件"
        }
        ael.Transition {
            from = "plan"
            to = "auto"
            via = [ref.component("modes_approval").operation("set_mode"), ref.component("modes_ui").operation("run_plan_approval_dialog")]
            condition = "用户在 plan 审批弹窗里选执行，或手动切到 auto"
        }
        ael.Transition {
            from = "auto"
            to = "bypass"
            via = [ref.component("modes_approval").operation("set_mode")]
            condition = "用户显式选择 bypass"
        }
        ael.Transition {
            from = "bypass"
            to = "ask"
            via = [ref.component("modes_approval").operation("set_mode")]
            condition = "用户回到 ask，bypass 指示器熄灭"
        }
        ael.Transition {
            from = "ask"
            to = "auto"
            via = [ref.component("modes_permissions").operation("inherit_mode_for_child")]
            condition = "子会话带 PI_SUBAGENT_CHILD=1 与合法的继承模式"
        }
    ]
    title = "权限模式"
    statement = "当前模式是 modes_gate 里的单一状态，切换时经总线发布给其他扩展，并决定下一次工具调用的裁决路径。"
    description = "模式循环顺序是 ask、plan、auto、bypass；会话授权在切换时清空。"
    preserves = [ref.invariant("bus_snapshot_is_pure_data"), ref.invariant("system_prompt_is_session_static")]
}

ael.State(ref.component("rule_family_seam"), "session_grants") {
    form = "store"
    persistence = "memory"
    access = "shared_write"
    concurrency = "single_owner"
    title = "会话授权"
    statement = "用户在弹窗里选「本次会话始终允许」后，按规范化的工具 id 记进会话授权，同一会话内再调用不再问。"
    description = "切换模式即清空；listSessionGrants 供 UI 展示。"
}

ael.State(ref.component("modes_approval"), "forwarded_request") {
    form = "store"
    persistence = "disk"
    access = "owner_only"
    concurrency = "single_owner"
    consistency = "请求与响应各一个文件，文件名即 id；写入是原子的"
    phases = ["pending", "answered", "timed_out"]
    transitions = [
        ael.Transition {
            from = "pending"
            to = "answered"
            via = [ref.component("modes_approval").operation("answer_forwarded_ask")]
            condition = "父会话弹窗拿到用户裁决并写回响应文件"
        }
        ael.Transition {
            from = "pending"
            to = "timed_out"
            via = [ref.component("modes_approval").operation("forward_permission_ask")]
            condition = "600 秒内没有响应文件"
        }
    ]
    title = "转发的权限请求"
    statement = "子会话的每条权限请求是转发目录里的一个文件，父会话处理后写回响应并删除请求。"
    preserves = [ref.invariant("permission_gate_is_never_skipped")]
}

ael.State(ref.component("modes_plan"), "plan_session") {
    form = "model"
    persistence = "memory"
    access = "owner_only"
    concurrency = "single_owner"
    phases = ["exploring", "refining", "executing"]
    transitions = [
        ael.Transition {
            from = "exploring"
            to = "refining"
            via = [ref.component("modes_plan").operation("track_plan_progress")]
            condition = "助手消息里出现 plan 文件的首个实质版本"
        }
        ael.Transition {
            from = "refining"
            to = "executing"
            via = [ref.component("modes_plan").operation("track_plan_progress"), ref.component("modes_ui").operation("run_plan_approval_dialog")]
            condition = "计划写完（isCompletionSignal）且用户在审批弹窗里选执行"
        }
    ]
    title = "plan 会话"
    statement = "plan 会话记当前阶段、plan 文件 hash 与待办项，会话分支切换时从上一条分支条目恢复。"
    description = "阶段作为 overlay 字段写进会话条目，所以 fork 与 resume 都能接上。"
}

ael.State(ref.component("modes_plan"), "plan_file") {
    form = "store"
    persistence = "disk"
    access = "owner_only"
    concurrency = "single_owner"
    title = "plan 文件"
    statement = "plan 文件按 cwd 定位，是 plan 模式下唯一可写的目标，也是 plan 审批弹窗的内容来源。"
    description = "ensurePlanFile 不存在时创建占位；isPlanFilePath 让写守卫放行它。"
}

ael.State(ref.component("modes_auto"), "denial_tracking") {
    form = "model"
    persistence = "memory"
    access = "owner_only"
    concurrency = "single_owner"
    title = "classifier 拒绝计数"
    statement = "recordClassifierDenial 与 recordClassifierSuccess 维护连续拒绝数，超过阈值后 shouldFallbackToPrompting 让后续调用直接弹窗。"
    description = "切模式时重置；计数只为避免 classifier 与模型反复拉锯。"
}

ael.State(ref.component("modes_stats"), "working_stats") {
    form = "store"
    persistence = "memory"
    access = "shared_read"
    concurrency = "single_owner"
    consistency = "按新条目增量累加，读者经总线快照取到一致的一代"
    title = "工作统计"
    statement = "本次会话的 token 与工具调用累计，发布在总线快照的 workingStats 上。"
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}

ael.State(ref.component("rule_family_seam"), "registry") {
    form = "store"
    persistence = "memory"
    access = "shared_write"
    concurrency = "single_owner"
    title = "规则族注册表"
    statement = "registerRuleFamily 按注册顺序保存规则族，裁决器按同一顺序询问。"
    description = "clearRuleFamilies 供测试与 reload 使用。"
}

# ---------- 流程 ----------

ael.Flow("tool_call_permission_gate") {
    mode = "pipeline"
    trigger = ref.component("modes_approval").operation("gate_tool_call")
    title = "一次工具调用的裁决"
    statement = "index.ts 的 tool_call 处理器先过循环熔断，再把调用交给裁决器，最后按裁决结果走其中一条分支：放行、拦截、弹窗、交 classifier 复核，或在子会话里把请求转发给父会话。"
    steps = [
        ael.Step(ref.component("modes_loop_guard").operation("check_loop")) {
            action = "同一批里重复的 toolCallId 直接拦；子调用重复同一个动作时由父循环熔断拦下。"
            on_error = ref.component("lib_platform").operation("append_diag")
        }
        ael.Step(ref.component("modes_adjudicator").operation("adjudicate_call")) {
            action = "收齐 bash 路径、规则、规则族、plan 与 auto 档的事实并按当前模式裁决；裁决器内部的顺序见 adjudication_facts_and_verdict。"
            on_error = ref.component("modes_approval").operation("fail_closed")
        }
        ael.Step(ref.component("modes_auto").operation("classify_tier3")) {
            action = "裁决为 classify 时交 classifier 复核，复核的内部步骤见 auto_mode_classifier_review。"
        }
        ael.Step(ref.component("modes_ui").operation("confirm_choice")) {
            action = "裁决为 prompt、firstSeen 或 editWrite 时弹窗让用户选；选「始终允许」写进会话授权。"
        }
        ael.Step(ref.component("modes_approval").operation("forward_permission_ask")) {
            action = "子会话里没有终端可弹窗：把请求转发给父会话，见 subagent_ask_forwarding。"
        }
        "裁决门自身出错时返回 block 并写明原因，不 fail-open；被拒绝的调用不会到达工具执行。"
    ]
    satisfies = [ref.requirement("cc_style_permission_modes"), ref.requirement("native_windows_parity")]
    preserves = [ref.invariant("permission_gate_is_never_skipped"), ref.invariant("web_family_before_mcp_order")]
}

ael.Flow("adjudication_facts_and_verdict") {
    mode = "pipeline"
    trigger = ref.component("modes_adjudicator").operation("adjudicate_call")
    title = "裁决器内部：事实与裁决"
    statement = "createPermissionAdjudicator 先一次性收齐五类事实，再由纯函数 decide 按固定顺序裁决；这里只发生一次调用内的计算，不弹窗也不调模型。"
    steps = [
        ael.Step(ref.component("modes_bash_path").operation("check_bash_path")) {
            action = "bash 命令里的重定向目标、写参数与敏感路径解析成绝对路径，带引号的 Windows 路径按字面量算。"
        }
        ael.Step(ref.component("modes_permissions").operation("resolve_rules")) {
            action = "合并内建、全局与项目规则，逐条匹配给出 deny、allow、ask 或建议的 allow 规则。"
        }
        ael.Step(ref.component("rule_family_seam").operation("match_family")) {
            action = "按 core-internal、web、mcp 的顺序问三族规则：带 URL 的调用先命中域名规则，再看是否 MCP 形态。"
        }
        ael.Step(ref.component("modes_plan").operation("hard_block_writes")) {
            action = "plan 档下算出写操作的硬拦截原因，交给 decide 最先处理。"
        }
        ael.Step(ref.component("modes_auto").operation("check_auto_risk")) {
            action = "auto 档下给命令分档，并给出 tier-3 复核的标签。"
        }
        "decide 的顺序：规则 deny 与 bash 路径 deny → plan 硬拦截 → bypass 档在 deny 之后放行 → 规则 allow → 规则族 firstSeen → auto 档 classify 或 allow → ask 规则 → 兜底 prompt。"
    ]
    preserves = [ref.invariant("permission_gate_is_never_skipped"), ref.invariant("web_family_before_mcp_order")]
}

ael.Flow("plan_mode_gate_and_transition") {
    mode = "pipeline"
    trigger = ref.component("modes_plan").operation("track_plan_progress")
    title = "plan 模式的推进与放行"
    statement = "plan 档里每次 turn_end 抽取 plan 文件的待办项并推进阶段；计划出现实质版本时弹审批框，用户选执行才切到 auto 开始执行。"
    steps = [
        ael.Step(ref.component("modes_ui").operation("update_plan_widget")) {
            action = "待办项有变化就刷新终端里的 plan 部件，阶段从 exploring 推进到 refining。"
        }
        ael.Step(ref.component("modes_ui").operation("run_plan_approval_dialog")) {
            action = "plan 内容的 hash 一变就把全文渲染成可滚动审批框，等用户选执行、留在 plan 或修改。"
        }
        "选执行：以 raw 方式把模式切成 auto、发 modes-execute 消息并解除只读限制；选修改：提示模型继续完善 plan。plan 档期间写操作的硬拦截见 adjudication_facts_and_verdict。"
    ]
    preserves = [ref.invariant("permission_gate_is_never_skipped"), ref.invariant("system_prompt_is_session_static")]
}

ael.Flow("mode_switch_takes_effect") {
    mode = "pipeline"
    trigger = ref.component("modes_approval").operation("set_mode")
    title = "一次模式切换生效"
    statement = "用户用 /permission-mode 或终端选择器切换模式时，index.ts 依次重置 plan 会话、处理 auto 档的危险规则、应用模型 profile，再把新模式发布到总线。"
    steps = [
        ael.Step(ref.component("modes_plan").operation("reset_on_mode_switch")) {
            action = "切入 plan 时从 exploring 起步并确保 plan 文件存在；切出时清掉执行态。"
        }
        ael.Step(ref.component("modes_adjudicator").operation("strip_dangerous_rules")) {
            action = "切进 auto 档时剥离过宽的 allow 规则，切出时放回。"
        }
        ael.Step(ref.component("modes_permissions").operation("apply_mode_profile")) {
            action = "按 profile 改思考档位等宿主设置。"
        }
        ael.Step(ref.component("bus").operation("publish")) {
            action = "新模式与 plan 阶段整快照发布给终端。"
        }
    ]
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}

ael.Flow("subagent_ask_forwarding") {
    mode = "recovery"
    trigger = ref.component("modes_approval").operation("forward_permission_ask")
    title = "子会话权限请求的转发"
    statement = "子会话把裁决不了的权限请求原子写进转发目录并每 250 ms 看一次响应；父会话的 poller 发现请求、收集用户裁决、写回并删除请求；子会话拿到响应后按裁决放行或拦截。"
    watches = [ref.component("modes_approval").state("forwarded_request")]
    recovers = [ref.component("modes_approval").state("forwarded_request")]
    steps = [
        ael.Step(ref.component("modes_approval").operation("answer_forwarded_ask")) {
            action = "父会话侧：poller 发现请求文件，经 approval-flow 收集用户裁决，writeForwardedResponse 写回并删除请求。"
        }
        "子会话拿到 allow / allow_always_* / block 后在自己的 tool_call 处理器里应用；600 秒内没有响应就退回子会话自己的裁决，请求文件留在目录里直到被清理。"
    ]
    satisfies = [ref.requirement("subagent_asks_forwarded")]
    preserves = [ref.invariant("permission_gate_is_never_skipped")]
}

ael.Flow("auto_mode_classifier_review") {
    mode = "pipeline"
    trigger = ref.component("modes_auto").operation("classify_tier3")
    title = "auto 档的高风险复核"
    statement = "auto 档里被判为 tier-3 的调用不直接放行也不直接弹窗，而是由 approveTier3 带着脱敏后的转录交 classifier 复核：通过则放行，不通过则回到裁决器变成弹窗或拦截，classifier 不可用时按 classifier_fail_closed 决定。"
    steps = [
        ael.Step(ref.component("modes_auto").operation("project_transcript")) {
            action = "从当前分支构造转录条目，逐条压缩并脱敏，再拼上 AGENTS.md 与分类器系统提示词。"
        }
        ael.Step(ref.component("modes_auto").operation("call_classifier_with_retry")) {
            action = "runClassifierAttempts 包着 classifyToolCall：按 classifier 阶段配置调模型并解析 XML verdict，输出不合法就重试；同一调用的 verdict 有缓存。"
            on_error = ref.component("modes_auto").operation("record_unavailable")
        }
        "verdict 为 allow 直接放行；其余理由回到裁决器变成 prompt 或 deny。"
    ]
    preserves = [ref.invariant("permission_gate_is_never_skipped")]
    satisfies = [ref.requirement("cc_style_permission_modes")]
}

ael.Config(ref.component("modes_permissions"), "inherited_mode") {
    set_at = "boot"
    values = ["", "ask", "plan", "auto", "bypass"]
    default = ""
    title = "子会话继承的模式"
    statement = "环境变量 PERMISSION_MODES_INHERITED_MODE 给出子会话的初始模式，只在 PI_SUBAGENT_CHILD=1 时生效；非法值回默认模式。"
}

ael.Config(ref.component("modes_permissions"), "subagent_child") {
    set_at = "boot"
    values = ["0", "1"]
    default = "0"
    title = "是否子代理会话"
    statement = "环境变量 PI_SUBAGENT_CHILD=1 表示当前会话由 pi-subagents 起起；modes 的继承逻辑与 goal 的审计派单都据此判断。"
}
