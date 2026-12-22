import ael
import ael.impl
import ael.ref

# ---------- 外部依赖 ----------

ael.Component("pi_host") {
    external = True
    runtime = "pi 宿主进程；扩展在同一进程内经 ExtensionAPI 接入"
    title = "pi 宿主与模型运行时"
    statement = "@earendil-works/pi-coding-agent 提供扩展入口与事件，pi-ai 负责模型调用，pi-tui 提供终端组件。"
    description = "用到的包：pi-coding-agent（ExtensionAPI、事件、消息投递）、pi-ai 与 pi-ai/compat（compaction 调摘要模型）、pi-tui（工具渲染与面板）。版本由 devDependencies 钉住，升级前先跑 upgrade canary。"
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

# ---------- 基础层：类型、共享原语、能力总线、UI 适配 ----------

ael.Component("published_types") {
    runtime = "同一个 npm 包里的 .d.mts 声明"
    title = "发布的类型 types/"
    statement = "types/index.d.mts 导出给其他扩展消费的契约类型，自身不依赖仓库里的任何东西。"
    description = "bus、modes 与 ui 引用它；它不 import 任何源码。"
    forbids = [
        ref.component("assembly"), ref.component("bus"), ref.component("ui"), ref.component("lib"), ref.component("modes"),
        ref.component("rule_families"), ref.component("effort"), ref.component("goal"), ref.component("review"), ref.component("rules"),
        ref.component("notes"), ref.component("compaction"), ref.component("bg_shell"), ref.component("economy"), ref.component("tooling"),
    ]
}

ael.Component("lib") {
    runtime = "同一个 npm 包里的共享原语"
    title = "共享原语 lib/"
    statement = "lib 是所有模块脚下共用的基础函数，只依赖 pi 宿主与 Node 内建模块，绝不反向 import extensions。"
    description = "按职责分三类：路径与平台（agent-dir.ts 的 coreAgentDir、rule-text.ts、mcp-shape.ts、fs-retry.ts、win32-process.ts、pi-compat.ts），配置与预算（settings.ts 的原子读写、context-budget.ts 的四个上限、core-economy.ts），以及思考档位的唯一归属 effort-owner.ts。lib/rule-text.ts 刻意自包含，用结构化类型而不是扩展类型。"
    uses = [ref.component("pi_host"), ref.component("node_runtime")]
    forbids = [
        ref.component("assembly"), ref.component("bus"), ref.component("ui"), ref.component("modes"), ref.component("rule_families"),
        ref.component("effort"), ref.component("goal"), ref.component("review"), ref.component("rules"), ref.component("notes"),
        ref.component("compaction"), ref.component("bg_shell"), ref.component("economy"), ref.component("tooling"),
    ]
    implements = [ref.interface("settings_json")]
}

ael.Component("bus") {
    runtime = "同一个进程里的 globalThis 快照"
    title = "能力总线 bus"
    statement = "extensions/bus.ts 把各模块的状态合成一份冻结的纯数据快照，挂在 globalThis.__piClaudeCodeCore 上给其他扩展读。"
    description = "publish 做整快照替换并让 revision 单调递增，legacy 键 __piPermissionModes 与 __pmWorkingStats 在同一同步批次里派生；命令入口是另一个全局 __piClaudeCodeCoreCmd。快照里没有函数（只有 v2 以数据携带的 onChange），没有定时器也没有轮询。"
    uses = [ref.component("lib"), ref.component("published_types"), ref.component("node_runtime")]
    forbids = [
        ref.component("assembly"), ref.component("ui"), ref.component("modes"), ref.component("rule_families"), ref.component("effort"),
        ref.component("goal"), ref.component("review"), ref.component("rules"), ref.component("notes"), ref.component("compaction"),
        ref.component("bg_shell"), ref.component("economy"), ref.component("tooling"),
    ]
    implements = [ref.interface("capability_bus_v2")]
}

ael.Component("ui") {
    runtime = "同一个进程里的呈现适配层"
    title = "呈现适配层 ui"
    statement = "extensions/ui 是模块与 pi 终端之间的薄适配：通知、面板、页脚行与缺省渲染都在这里收口。"
    description = "notify.ts 被七个模块共用；cc-panels.ts 注册面板；fallback.ts 在没有 pi-claude-code-tui 时给缺省渲染。这一层只依赖 bus 与发布的类型，不依赖任何模块逻辑，所以谁 import 它都不会成环。"
    uses = [ref.component("bus"), ref.component("published_types"), ref.component("pi_host")]
    forbids = [
        ref.component("assembly"), ref.component("modes"), ref.component("rule_families"), ref.component("effort"), ref.component("goal"),
        ref.component("review"), ref.component("rules"), ref.component("notes"), ref.component("compaction"), ref.component("bg_shell"),
        ref.component("economy"), ref.component("tooling"),
    ]
}

# ---------- 功能模块，按装配顺序 ----------

ael.Component("modes") {
    runtime = "pi 进程内的扩展工厂，拦截 tool_call"
    satisfies = [ref.requirement("cc_style_permission_modes"), ref.requirement("native_windows_parity")]
    title = "权限模式 modes"
    statement = "extensions/modes 实现 ask、plan、auto、bypass 四种权限模式，是每次工具调用的唯一一道门。"
    description = "adjudicate.ts 先收集事实（bash 路径检查、规则匹配、规则族命中、当前模式），再给出 allow、deny、prompt、firstSeen 或 classify 五种裁决之一；approval-flow.ts 把裁决翻译成弹窗或 auto 档的 classifier 复核；plan.ts 与 plan-session.ts 管 plan 模式的 plan 文件与 plan 阶段。工具调用先过批量去重与父循环熔断，裁决器自身出错时 fail-closed。"
    uses = [
        ref.component("lib"), ref.component("bus"), ref.component("published_types"), ref.component("ui"),
        ref.component("pi_host"), ref.component("node_runtime"), ref.component("typebox"),
    ]
    forbids = [ref.component("rule_families"), ref.component("assembly"), ref.component("tooling")]
    implements = [ref.interface("pi_extension_api")]
}

ael.Component("rule_families") {
    runtime = "pi 进程内的扩展工厂，由装配入口注册"
    title = "内建规则族 rule families"
    statement = "extensions/modes/families 提供随包发布的三族规则，按 core-internal、web、mcp 的顺序注册进 modes 的规则族接缝。"
    description = "族只能依赖 modes 的接缝类型与 lib，modes 不反向依赖族。web 排在 mcp 前面，带 URL 的调用先命中域名规则。mcp/family.ts 的 canonicalizeMcpTool 是「是否为 MCP 形态工具」的唯一权威，纯形态核心在 lib/mcp-shape.ts。"
    uses = [ref.component("lib"), ref.component("modes"), ref.component("node_runtime")]
    forbids = [ref.component("assembly"), ref.component("tooling")]
}

ael.Component("effort") {
    runtime = "pi 进程内的扩展工厂"
    title = "思考档位 effort"
    statement = "extensions/effort 让用户挑选并应用思考档位，真正调用 pi.setThinkingLevel 的只有 lib/effort-owner.ts。"
    description = "优先级链：env 钉死值 PI_CORE_EFFORT、会话显式选择、模式 profile、模型默认值。源码扫描 P1-EF-07 守着 extensions/ 里没有第二处 setThinkingLevel。"
    uses = [ref.component("lib"), ref.component("bus"), ref.component("ui"), ref.component("pi_host"), ref.component("node_runtime")]
    forbids = [ref.component("assembly"), ref.component("tooling")]
}

ael.Component("goal") {
    runtime = "pi 进程内的扩展工厂"
    title = "目标生命周期 goal"
    statement = "extensions/goal 让会话围绕一个目标持续推进，直到目标被标记完成、中止或暂停。"
    description = "goal.ts 管生命周期并发出 pi-goal-event 追加消息，goal-tools.ts 暴露目标工具，goal-auditor.ts 在标记完成时做独立审计，storage 子目录持久化目标记录，prompts 子目录放提示词。"
    uses = [
        ref.component("lib"), ref.component("bus"), ref.component("ui"), ref.component("pi_host"), ref.component("node_runtime"), ref.component("typebox"),
    ]
    forbids = [ref.component("compaction"), ref.component("assembly"), ref.component("tooling")]
}

ael.Component("review") {
    runtime = "pi 进程内的扩展工厂，评审时起子进程"
    title = "扇出代码评审 review"
    statement = "extensions/review 把一次评审从取 diff、选评审者到汇总报告走完，报告经 report 工具交回会话。"
    description = "src/review-run.ts 的 prepareRun 先拿到本地或 PR 的 diff 并写下 manifest，再按变更画像决定评审者与跳过项；run-cmd.ts 负责跨平台起评审进程，原生 Windows 上用 taskkill 结束进程树；gate-enforce.ts 执行门禁。"
    uses = [
        ref.component("lib"), ref.component("bus"), ref.component("ui"), ref.component("pi_host"), ref.component("node_runtime"), ref.component("typebox"),
    ]
    forbids = [ref.component("assembly"), ref.component("tooling")]
}

ael.Component("rules") {
    runtime = "pi 进程内的扩展工厂"
    title = "规则注入 rules"
    statement = "extensions/rules 扫描并激活项目里的规则文件，把规则文本按预算注入 system prompt。"
    description = "paths.ts 与 scan.ts 找规则文件，activation.ts 决定哪些生效，render.ts 渲染，产物受 lib/context-budget.ts 的 RULES_MAX 钳制。"
    uses = [ref.component("lib"), ref.component("bus"), ref.component("node_runtime")]
    forbids = [ref.component("assembly"), ref.component("tooling")]
}

ael.Component("notes") {
    runtime = "pi 进程内的扩展工厂"
    title = "记忆索引 notes"
    statement = "extensions/notes 把笔记目录的索引注入 system prompt，并提供 session_recall 工具检索历史会话。"
    description = "index-block.ts 产出注入块，notes-dir.ts 定位目录，session-recall.ts 扫会话文件；注入失败只记日志，不阻塞 turn。"
    uses = [
        ref.component("lib"), ref.component("ui"), ref.component("pi_host"), ref.component("node_runtime"), ref.component("typebox"),
    ]
    forbids = [ref.component("assembly"), ref.component("tooling")]
}

ael.Component("bg_shell") {
    runtime = "pi 进程内的扩展工厂，另起子进程跑命令"
    satisfies = [ref.requirement("background_shell_without_polling"), ref.requirement("native_windows_parity")]
    title = "后台 Shell 任务 bg-shell"
    statement = "extensions/bg-shell 让 bash 命令在后台运行，完成后把结果作为一条消息送回模型，模型不必轮询。"
    description = "bg.ts 在 bash 工具上接 background 与 waitFor 参数，registry.ts 是任务表与轮询器，launch.ts 负责日志句柄与启动，win32 runner 用 argv、stdin、env 三种传输把命令交给子进程。完成消息以 steer 注入当前 run，卡在交互提示上的任务 45 秒后收到一次 stall 提醒。"
    uses = [
        ref.component("lib"), ref.component("ui"), ref.component("pi_host"), ref.component("node_runtime"), ref.component("typebox"),
    ]
    forbids = [ref.component("assembly"), ref.component("tooling")]
    implements = [ref.interface("bg_shell_log_protocol")]
}

ael.Component("compaction") {
    runtime = "pi 进程内的扩展工厂，在 turn 边界工作"
    title = "Smart Compaction compaction"
    statement = "extensions/compaction 在 turn 边界预先算好一次上下文压缩，等阈值到了直接应用，并让一份 ledger 随摘要保留。"
    description = "index.ts 是控制器本体，state.ts 的 SessionRuntime 保存阶段机，policy.ts 是纯函数的裁决，ledger 子目录把 goal 与 flow 的 directive 渲染进台账（自检只看已渲染的行，超限走降级阶梯而不是拒绝），signals 子目录识别长任务与 rex-flow 会话。摘要模型经 pi-ai/compat 调用；预算与阈值在 settings.ts，可被会话覆盖。"
    uses = [ref.component("lib"), ref.component("goal"), ref.component("pi_host"), ref.component("node_runtime")]
    forbids = [ref.component("assembly"), ref.component("tooling")]
}

ael.Component("economy") {
    runtime = "pi 进程内的扩展工厂"
    title = "经济层 economy"
    statement = "extensions/economy 用 action-fusion 与 observation-pack 两件事减少上下文占用，两者在 lib/pi-compat.ts 的探针不通过时带警告降级。"
    description = "action-fusion 把变更与 then_run 融合同一轮；observation-pack 只改 context 投影层，把过大的工具结果换成指针，从不改历史。开关在 agent 目录的 core-economy.json。"
    uses = [
        ref.component("lib"), ref.component("bus"), ref.component("ui"), ref.component("pi_host"), ref.component("node_runtime"), ref.component("typebox"),
    ]
    forbids = [ref.component("assembly"), ref.component("tooling")]
}

ael.Component("assembly") {
    runtime = "包的默认导出，pi 每次加载扩展时调用一次"
    satisfies = [ref.requirement("one_package_one_entry")]
    title = "装配入口 extensions/index.ts"
    statement = "extensions/index.ts 是包的唯一入口，按固定顺序用同一个 ExtensionAPI 实例调用十三个模块工厂。"
    description = "顺序是 bus、modes、effort、goal、review、rules、protected-writes、notes、内建规则族、bg-shell、compaction、cc 面板、economy。每个 pi 清单条目只加载一个工厂，所以模块之间不互相装配。"
    uses = [
        ref.component("bus"), ref.component("modes"), ref.component("rule_families"), ref.component("effort"), ref.component("goal"),
        ref.component("review"), ref.component("rules"), ref.component("notes"), ref.component("bg_shell"), ref.component("compaction"),
        ref.component("ui"), ref.component("economy"), ref.component("pi_host"),
    ]
    implements = [ref.interface("pi_extension_api")]
}

ael.Component("tooling") {
    runtime = "开发者手动运行的 .mjs 脚本，运行时不被 import"
    title = "门禁与分析脚本 scripts/"
    statement = "scripts 是门禁与分析脚本：check、run-tests、两条 lint，以及压缩回放、指标统计与用量审计。"
    description = "门禁脚本用 node 直接跑 typescript、vitest、tsx 的 JS 入口而不是 .cmd，所以原生 Windows 上也能执行。脚本会 import 装配入口与 compaction 做回放；运行时代码从不 import 脚本。"
    uses = [ref.component("assembly"), ref.component("compaction"), ref.component("pi_host"), ref.component("node_runtime")]
}

# ---------- 归属与外部包名 ----------

impl.Bind(ref.component("published_types")) {
    owns = [impl.glob("types/**")]
}

impl.Bind(ref.component("lib")) {
    owns = [impl.glob("lib/**")]
}

impl.Bind(ref.component("bus")) {
    owns = [impl.glob("extensions/bus.ts")]
}

impl.Bind(ref.component("ui")) {
    owns = [impl.glob("extensions/ui/**")]
}

impl.Bind(ref.component("modes")) {
    owns = [
        impl.glob("extensions/modes/*.ts")
        impl.glob("extensions/modes/classifier-prompts/**")
        impl.glob("extensions/modes/ui/**")
    ]
}

impl.Bind(ref.component("rule_families")) {
    owns = [impl.glob("extensions/modes/families/**")]
}

impl.Bind(ref.component("effort")) {
    owns = [impl.glob("extensions/effort/**")]
}

impl.Bind(ref.component("goal")) {
    owns = [impl.glob("extensions/goal/**")]
}

impl.Bind(ref.component("review")) {
    owns = [impl.glob("extensions/review/**")]
}

impl.Bind(ref.component("rules")) {
    owns = [impl.glob("extensions/rules/**")]
}

impl.Bind(ref.component("notes")) {
    owns = [impl.glob("extensions/notes/**")]
}

impl.Bind(ref.component("bg_shell")) {
    owns = [impl.glob("extensions/bg-shell/**")]
}

impl.Bind(ref.component("compaction")) {
    owns = [impl.glob("extensions/compaction/**")]
}

impl.Bind(ref.component("economy")) {
    owns = [impl.glob("extensions/economy/**")]
}

impl.Bind(ref.component("assembly")) {
    owns = [impl.glob("extensions/index.ts")]
}

impl.Bind(ref.component("tooling")) {
    owns = [impl.glob("scripts/**")]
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

# ---------- 接口 ----------

ael.Interface("pi_extension_api") {
    mechanism = "plugin"
    compatibility = "随 pi 版本变化，升级前先跑 upgrade canary"
    delivery = "pi 进程内：默认导出一个工厂，收到 ExtensionAPI"
    title = "pi 扩展接口"
    statement = "pi 只认包的默认导出，把 ExtensionAPI 交给它，之后靠事件与工具调用交互。"
    description = "core 监听的事件有 tool_call、before_agent_start、turn_start、turn_end、message_end、model_select、session_start、session_shutdown 以及压缩相关事件；消息投递用 deliverAs 的 steer、followUp、nextTurn 三种模式。"
}

ael.Interface("capability_bus_v2") {
    mechanism = "format"
    compatibility = "快照 version 2；v1 的两个 legacy 键继续派生"
    delivery = "globalThis.__piClaudeCodeCore，只读快照"
    title = "能力总线 v2"
    statement = "其他扩展（例如 pi-claude-code-tui）通过 globalThis 上冻结的快照读取模式、工作统计等状态。"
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
    delivery = "agent 目录下的 JSON 文件，例如 core-economy.json 与压缩设置"
    title = "JSON 设置文件"
    statement = "core 的 JSON 设置统一经 lib/settings.ts 读写，读不到或格式错就退回 fallback。"
    description = "readJson 对缺失或格式错误的文件返回 fallback，只有 onInvalid 回调会报错；writeJsonAtomic 先写同目录的临时文件再 rename。"
}

# ---------- 需求 ----------

ael.Requirement("one_package_one_entry") {
    title = "一个包一个入口"
    statement = "整套扩展是一个 npm 包，pi 用一个清单条目加载它，十三个模块在内部按固定顺序装配。"
}

ael.Requirement("cc_style_permission_modes") {
    title = "四种权限模式"
    statement = "每次工具调用都经过 ask、plan、auto、bypass 之一的裁决，并带三族内置规则。"
    description = "auto 档可以用 classifier 复核高风险调用；bypass 跳过规则但继续记录工作统计。"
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

# ---------- 操作：各模块的边界入口 ----------

ael.Operation(ref.component("assembly"), "assemble") {
    title = "装配模块"
    statement = "coreExtension 依次调用十三个模块工厂，每个工厂拿到同一个 ExtensionAPI。"
    description = "工厂列表是模块级常量，顺序固定；任何一个工厂抛错都会让后面的工厂不再装配。"
    calls = [
        ref.component("bus").operation("publish"), ref.component("modes").operation("gate_tool_call"), ref.component("rule_families").operation("register_builtin"),
        ref.component("bg_shell").operation("start_task"), ref.component("compaction").operation("on_boundary"),
    ]
    satisfies = [ref.requirement("one_package_one_entry")]
}

ael.Operation(ref.component("bus"), "publish") {
    interface = ref.interface("capability_bus_v2")
    title = "发布快照"
    statement = "publish 把补丁合进当前快照，整体冻结后替换 globalThis 上的对象并派生 legacy 键。"
    description = "只能在 pi 事件处理器里同步调用，中间不能有 await；revision 每次加一。监听器抛错只记警告。"
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}

ael.Operation(ref.component("ui"), "notify") {
    title = "通知用户"
    statement = "notify 把一条消息交给终端：装了 pi-claude-code-tui 就走它的通知通道，否则用缺省渲染。"
    description = "模块不直接调 pi 的 UI 接口，统一经这里。"
    calls = [ref.component("bus").operation("publish")]
}

ael.Operation(ref.component("modes"), "gate_tool_call") {
    interface = ref.interface("pi_extension_api")
    title = "tool_call 裁决门"
    statement = "每次 tool_call 先过循环熔断，再由裁决器给出 allow、deny、prompt、firstSeen 或 classify。"
    description = "批量去重看同一批里重复的 toolCallId，父循环熔断看子调用是否在重复同一个动作；裁决器自身出错返回 block。"
    calls = [
        ref.component("lib").operation("check_bash_path"), ref.component("ui").operation("notify"), ref.component("bus").operation("publish"),
    ]
    preserves = [ref.invariant("context_budgets_hold")]
    satisfies = [ref.requirement("cc_style_permission_modes")]
}

ael.Operation(ref.component("modes"), "set_mode") {
    title = "切换权限模式"
    statement = "用户用 /permission-mode 或终端选择器切换模式，plan 模式的阶段与 plan 文件随之重置。"
    calls = [ref.component("bus").operation("publish")]
}

ael.Operation(ref.component("rule_families"), "register_builtin") {
    title = "注册内建规则族"
    statement = "registerBuiltinRuleFamily 按 core-internal、web、mcp 的顺序把三族规则注册进 modes 的接缝。"
    description = "web 在 mcp 之前，带 URL 的调用先命中域名规则。"
    calls = [ref.component("lib").operation("match_mcp_shape")]
}

ael.Operation(ref.component("lib"), "check_bash_path") {
    title = "解析 bash 命令里的路径"
    statement = "bash 路径检查把命令里的重定向目标、写参数与敏感路径解析成绝对路径，再交给规则匹配。"
    description = "带引号的 Windows 反斜杠路径按字面量解析；路径比较在 win32 下折叠大小写并兼容两种分隔符。"
    preserves = [ref.invariant("context_budgets_hold")]
}

ael.Operation(ref.component("lib"), "match_mcp_shape") {
    title = "判断是否 MCP 形态工具"
    statement = "mcp-shape.ts 是判断工具调用是否 MCP 形态的纯核心，规则族里的权威函数复用它。"
}

ael.Operation(ref.component("lib"), "load_settings") {
    interface = ref.interface("settings_json")
    title = "读写 JSON 设置"
    statement = "读设置返回 fallback 兜底，写设置先写临时文件再 rename。"
    preserves = [ref.invariant("user_data_stays_readable")]
}

ael.Operation(ref.component("effort"), "apply_thinking_level") {
    title = "应用思考档位"
    statement = "effort-owner 按 env 钉死值、会话显式选择、模式 profile、模型默认值的顺序定出档位，再夹到模型支持的档位。"
    description = "这是 extensions 里唯一调用 pi.setThinkingLevel 的地方。"
}

ael.Operation(ref.component("goal"), "announce") {
    title = "宣告目标状态"
    statement = "目标在 active、paused、complete、aborted 之间变化时，发一条 pi-goal-event 追加消息并更新总线。"
    calls = [ref.component("bus").operation("publish")]
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

ael.Operation(ref.component("review"), "prepare_review_run") {
    title = "准备一次评审"
    statement = "prepareRun 取本地或 PR 的 diff，写下 manifest，再按变更画像决定评审者与可跳过的检查。"
}

ael.Operation(ref.component("rules"), "scan_project_rules") {
    title = "扫描项目规则"
    statement = "rules 扫描项目里的规则文件，激活命中的规则并渲染成注入块。"
    preserves = [ref.invariant("context_budgets_hold")]
}

ael.Operation(ref.component("notes"), "inject_index") {
    title = "注入 notes 索引"
    statement = "把笔记目录的索引拼进 system prompt，超出预算就截断；出错只记日志。"
    preserves = [ref.invariant("context_budgets_hold"), ref.invariant("fail_open_projections")]
}

ael.Operation(ref.component("bg_shell"), "start_task") {
    interface = ref.interface("bg_shell_log_protocol")
    title = "启动后台任务"
    statement = "bash 带 background 时先打开日志文件再起子进程，任务登记进 registry 并由轮询器盯着。"
    description = "日志文件以独占方式创建、权限 0600；起不来就先关句柄再删日志，把原始错误抛回去。"
    calls = [ref.component("bg_shell").operation("poll")]
    satisfies = [ref.requirement("background_shell_without_polling")]
}

ael.Operation(ref.component("bg_shell"), "poll") {
    title = "轮询任务"
    statement = "轮询器每两秒看一次进程是否退出、日志是否停止增长，把到期完成合批发消息。"
    calls = [ref.component("bg_shell").operation("report_completion")]
}

ael.Operation(ref.component("bg_shell"), "report_completion") {
    title = "投递完成消息"
    statement = "任务退出后发一条 cc-core-bg-shell 消息，只带退出码、时长和读输出的指针。"
    description = "以 steer 投递：模型正忙时在下一次模型请求前注入，空闲时直接开一轮。模型先用 TaskOutput 读到终态就不再发。"
    calls = [ref.component("ui").operation("notify")]
    preserves = [ref.invariant("completion_wakes_one_run")]
}

ael.Operation(ref.component("bg_shell"), "read_output") {
    title = "读取任务输出"
    statement = "TaskOutput 按游标增量读日志，读到终态就认领这条完成消息。"
}

ael.Operation(ref.component("bg_shell"), "stop_task") {
    title = "停止任务"
    statement = "TaskStop 结束整个进程树；POSIX 用进程组信号，原生 Windows 用 taskkill /T /F。"
}

ael.Operation(ref.component("compaction"), "on_boundary") {
    interface = ref.interface("pi_extension_api")
    title = "turn 边界裁决"
    statement = "每个 turn 边界 SessionRuntime 调一次纯函数裁决，决定开始预计算、继续等还是放弃。"
    calls = [ref.component("compaction").operation("precompute"), ref.component("compaction").operation("render_ledger")]
    preserves = [ref.invariant("context_budgets_hold")]
}

ael.Operation(ref.component("compaction"), "precompute") {
    title = "预计算压缩"
    statement = "裁决通过就用摘要模型算一份候选压缩，算完进入 ready 等阈值到来。"
    description = "摘要模型经 pi-ai/compat 调用，失败重试耗尽就记 refused 并回退。"
}

ael.Operation(ref.component("compaction"), "render_ledger") {
    title = "渲染 ledger"
    statement = "把 goal 与 flow 的 directive 渲染成一份 ledger 随摘要保留，自检只核对已渲染的行。"
    description = "ledger 超出行数或字符上限时按级降级：先折叠，再只留指针，不拒绝整份台账。"
    preserves = [ref.invariant("context_budgets_hold")]
}

ael.Operation(ref.component("compaction"), "reconcile") {
    title = "对账提议的结局"
    statement = "提议之后核对压缩是否真的提交：提交了记 applied，被别的原因打断记 discarded，两者都回到 idle。"
    calls = [ref.component("compaction").operation("render_ledger")]
}

ael.Operation(ref.component("economy"), "project_context") {
    title = "投影上下文"
    statement = "observation-pack 在 context 事件里把过大的工具结果换成指针，只改投影层。"
    description = "没有持久会话目录、探针不通过或投影失败都只记警告并原样放行。"
    preserves = [ref.invariant("observation_pack_never_edits_history"), ref.invariant("fail_open_projections")]
}

ael.Operation(ref.component("tooling"), "run_gates") {
    title = "跑三道门禁"
    statement = "check 跑 lint 与两遍 tsc，run-tests 按框架跑单元测试，contracts 跑跨包契约套件，三者都要退出码 0。"
}

# ---------- 状态：基于真实代码 ----------

ael.State(ref.component("bg_shell"), "task") {
    form = "store"
    persistence = "disk"
    access = "owner_only"
    concurrency = "single_owner"
    consistency = "轮询器是唯一写者，TaskOutput 只读"
    phases = ["running", "exited", "exit-unknown", "killed"]
    transitions = [
        ael.Transition {
            from = "running"
            to = "exited"
            via = [ref.component("bg_shell").operation("poll")]
            condition = "日志里出现退出标记，或进程组已不存活"
        }
        ael.Transition {
            from = "running"
            to = "killed"
            via = [ref.component("bg_shell").operation("stop_task")]
            condition = "用户 TaskStop 或超过 timeout；进程树结束后再等一秒确认"
        }
        ael.Transition {
            from = "running"
            to = "exit-unknown"
            via = [ref.component("bg_shell").operation("poll")]
            condition = "进程消失但没有退出标记"
        }
    ]
    title = "后台任务"
    statement = "registry 里的任务表记录每个后台命令的 pid、日志游标与终态，日志落在 agent 目录下。"
    description = "状态由轮询器推进；launching 集合挡住在子进程起好之前就到达的查询。"
}

ael.State(ref.component("bg_shell"), "completion_notice") {
    form = "ir"
    persistence = "memory"
    access = "owner_only"
    concurrency = "single_owner"
    consistency = "每个任务最多一条消息、一行状态"
    phases = ["ready", "notified", "claimed"]
    transitions = [
        ael.Transition {
            from = "ready"
            to = "notified"
            via = [ref.component("bg_shell").operation("report_completion")]
            condition = "poll tick 末尾合批发送成功；发送抛错则留在 ready"
        }
        ael.Transition {
            from = "ready"
            to = "claimed"
            via = [ref.component("bg_shell").operation("read_output")]
            condition = "模型先用 TaskOutput 读到终态，这条完成消息作废"
        }
    ]
    title = "完成消息"
    statement = "任务退出后完成消息先置 ready 等 tick 末尾发出，模型若已自己读到结果则不再发。"
    description = "会话结束时丢弃全部待发的完成消息；stall 提醒走同一套 ready 与 tick 机制。"
    preserves = [ref.invariant("completion_wakes_one_run")]
}

ael.State(ref.component("compaction"), "controller") {
    form = "model"
    persistence = "memory"
    access = "owner_only"
    concurrency = "single_owner"
    consistency = "阶段只由纯函数 evaluate 推进"
    phases = ["idle", "computing", "ready", "proposed", "refused", "infeasible-window"]
    transitions = [
        ael.Transition {
            from = "idle"
            to = "computing"
            via = [ref.component("compaction").operation("on_boundary")]
            condition = "边界时上下文已到预计算比例，且距上次够久"
        }
        ael.Transition {
            from = "computing"
            to = "ready"
            via = [ref.component("compaction").operation("precompute")]
            condition = "摘要模型算完且版本号仍是当前这一代"
        }
        ael.Transition {
            from = "computing"
            to = "refused"
            via = [ref.component("compaction").operation("precompute")]
            condition = "重试耗尽仍算不出，记 refused 并进入冷却"
        }
        ael.Transition {
            from = "refused"
            to = "idle"
            via = [ref.component("compaction").operation("on_boundary")]
            condition = "冷却轮数用尽后的下一个边界"
        }
        ael.Transition {
            from = "idle"
            to = "infeasible-window"
            via = [ref.component("compaction").operation("on_boundary")]
            condition = "到了预计算比例，但剩余窗口放不下一次压缩，记一次 infeasible"
        }
        ael.Transition {
            from = "infeasible-window"
            to = "idle"
            via = [ref.component("compaction").operation("on_boundary")]
            condition = "某个边界重新评估时窗口变得可行，同一次评估可以直接进入 computing"
        }
        ael.Transition {
            from = "ready"
            to = "proposed"
            via = [ref.component("compaction").operation("on_boundary")]
            condition = "边界时上下文已到应用比例"
        }
        ael.Transition {
            from = "proposed"
            to = "idle"
            via = [ref.component("compaction").operation("reconcile")]
            condition = "压缩已提交则记 applied，被别的原因打断则记 discarded"
        }
    ]
    title = "compaction 阶段机"
    statement = "SessionRuntime 用一台阶段机决定何时预计算、何时提议压缩以及每种结局如何记账。"
    description = "每轮结局记进 metrics：applied、served、discarded、refused、fellthrough 或 infeasible；清单自检失败也落在这里。"
}

ael.State(ref.component("modes"), "permission_mode") {
    form = "store"
    persistence = "memory"
    access = "shared_read"
    concurrency = "atomic"
    consistency = "切换后整快照替换，legacy 键同步派生"
    phases = ["ask", "plan", "auto", "bypass"]
    transitions = [
        ael.Transition {
            from = "ask"
            to = "plan"
            via = [ref.component("modes").operation("set_mode")]
            condition = "用户选择 plan；进入后先建 plan 文件"
        }
        ael.Transition {
            from = "plan"
            to = "auto"
            via = [ref.component("modes").operation("set_mode")]
            condition = "用户确认 plan 后切到执行档，plan 阶段重置"
        }
        ael.Transition {
            from = "auto"
            to = "bypass"
            via = [ref.component("modes").operation("set_mode")]
            condition = "用户显式选择 bypass；子会话继承时需同时带 PI_SUBAGENT_CHILD"
        }
        ael.Transition {
            from = "bypass"
            to = "ask"
            via = [ref.component("modes").operation("set_mode")]
            condition = "用户回到 ask，bypass 指示器熄灭"
        }
    ]
    title = "权限模式"
    statement = "当前模式是 modes 里的单一状态，切换时经总线发布给其他扩展，并影响下一次工具调用的裁决。"
    description = "模式循环顺序是 ask、plan、auto、bypass；会话授权在切换时清空。"
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}

ael.State(ref.component("goal"), "goal_record") {
    form = "store"
    persistence = "disk"
    access = "owner_only"
    concurrency = "mutex"
    consistency = "一次只写一条记录，状态变化以追加消息发出"
    phases = ["active", "paused", "complete", "aborted"]
    transitions = [
        ael.Transition {
            from = "active"
            to = "paused"
            via = [ref.component("goal").operation("announce")]
            condition = "用户暂停，或代理因缺少决策而请求暂停"
        }
        ael.Transition {
            from = "paused"
            to = "active"
            via = [ref.component("goal").operation("announce")]
            condition = "用户恢复"
        }
        ael.Transition {
            from = "active"
            to = "complete"
            via = [ref.component("goal").operation("announce")]
            condition = "代理声明完成且独立审计通过"
        }
        ael.Transition {
            from = "active"
            to = "aborted"
            via = [ref.component("goal").operation("announce")]
            condition = "目标过时、被放弃或不安全"
        }
    ]
    title = "目标记录"
    statement = "storage 子目录保存目标及其状态，每次状态变化都发一条 pi-goal-event 追加消息。"
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

# ---------- 流程 ----------

ael.Flow("background_task_to_steer") {
    mode = "pipeline"
    trigger = ref.component("bg_shell").operation("start_task")
    title = "后台命令从启动到回到模型"
    statement = "一条后台命令从启动、被轮询、到退出后以一条 steer 消息回到当前 run，模型不必轮询。"
    steps = [
        ael.Step(ref.component("bg_shell").operation("start_task")) {
            action = "先以独占方式建日志文件，再按平台起子进程：POSIX 直接 spawn，原生 Windows 经 win32 runner 用 argv、stdin 或 env 传输命令。"
        }
        ael.Step(ref.component("bg_shell").operation("poll")) {
            action = "每两秒看一次进程与日志：退出了就登记终态，45 秒没有输出增长且末行像提示就发一次 stall 提醒。"
        }
        ael.Step(ref.component("bg_shell").operation("report_completion")) {
            action = "tick 末尾把到期的完成合成一条 cc-core-bg-shell 消息，deliverAs 为 steer、triggerTurn 为真；发送成功才追加状态行。"
        }
        "模型正忙时消息在下一次模型请求前注入，同一个 run 里就能读到；空闲时开一轮。"
        ael.Step(ref.component("bg_shell").operation("read_output")) {
            action = "模型用 TaskOutput 读输出，读到终态就认领完成消息；若在 tick 前已读到，这条完成消息根本不会发。"
        }
    ]
    satisfies = [ref.requirement("background_shell_without_polling")]
    preserves = [ref.invariant("completion_wakes_one_run")]
}

ael.Flow("tool_call_permission_gate") {
    mode = "pipeline"
    trigger = ref.component("modes").operation("gate_tool_call")
    title = "一次工具调用的裁决"
    statement = "每次工具调用先过循环熔断，再收集事实、裁决，最后按裁决放行、拦截、提示或交 classifier 复核。"
    steps = [
        ael.Step(ref.component("modes").operation("gate_tool_call")) {
            action = "同一批里重复的 toolCallId 直接拦；子调用在重复同一个动作时由父循环熔断拦下。"
        }
        ael.Step(ref.component("lib").operation("check_bash_path")) {
            action = "bash 命令里的重定向目标、写参数与敏感路径解析成绝对路径，带引号的 Windows 路径按字面量算。"
        }
        ael.Step(ref.component("rule_families").operation("register_builtin")) {
            action = "按 core-internal、web、mcp 的顺序问三族规则：带 URL 的调用先命中域名规则，再看是否 MCP 形态。"
        }
        "裁决是 allow、deny、prompt、firstSeen 或 classify 之一；bypass 档在规则之后直接放行，plan 档硬拦写操作。"
        ael.Step(ref.component("modes").operation("set_mode")) {
            action = "prompt 交给用户选，classify 交给 auto 档的 classifier 复核；会话授权与拒绝计数随之更新。"
        }
        ael.Step(ref.component("bus").operation("publish")) {
            action = "工作统计与模式状态经总线发布给终端；裁决门自身出错时返回 block，不 fail-open。"
        }
    ]
    satisfies = [ref.requirement("cc_style_permission_modes")]
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}

ael.Flow("turn_boundary_compaction") {
    mode = "reconcile"
    trigger = ref.component("compaction").operation("on_boundary")
    watches = [ref.component("compaction").state("controller")]
    title = "turn 边界的压缩决策"
    statement = "每个 turn 边界压缩控制器看一眼上下文占用，决定预计算、提议压缩还是继续等，并把结局记账。"
    steps = [
        ael.Step(ref.component("compaction").operation("on_boundary")) {
            action = "纯函数 evaluate 根据当前阶段、上下文比例与间隔做裁决，阶段机随之推进。"
        }
        ael.Step(ref.component("compaction").operation("precompute")) {
            action = "到了预计算比例就用摘要模型算一份候选；算失败重试耗尽记 refused 并回退。"
        }
        ael.Step(ref.component("compaction").operation("render_ledger")) {
            action = "goal 与 flow 的 directive 渲染进 ledger 随摘要保留；超限走降级阶梯，自检只核对已渲染的行。"
        }
        "到了应用比例就提议压缩：被采纳记 applied，被别的压缩抢先记 served，丢弃记 discarded，窗口不够记 infeasible。"
    ]
    preserves = [ref.invariant("context_budgets_hold")]
}

ael.Flow("assembly_and_bus_publish") {
    mode = "pipeline"
    trigger = ref.component("assembly").operation("assemble")
    title = "装配与状态发布"
    statement = "pi 加载包时入口按固定顺序装配十三个模块，之后各模块只在事件处理器里同步发布总线快照。"
    steps = [
        ael.Step(ref.component("assembly").operation("assemble")) {
            action = "先装总线，再装各功能模块，内置规则族在 modes 之后、bg-shell 之前，最后是 cc 面板与 economy。"
        }
        ael.Step(ref.component("ui").operation("notify")) {
            action = "模块要通知用户时经呈现适配层，不直接碰终端接口。"
        }
        ael.Step(ref.component("bus").operation("publish")) {
            action = "状态变化时整快照替换、revision 加一、派生 legacy 键；没有定时器也没有轮询。"
        }
    ]
    satisfies = [ref.requirement("one_package_one_entry")]
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}

# ---------- 不变量 ----------

ael.Invariant("bus_snapshot_is_pure_data") {
    category = "consistency"
    title = "能力总线快照是纯数据"
    statement = "globalThis 上的能力快照是冻结的纯数据，只在事件处理器里整份替换，revision 单调递增。"
    description = "快照里没有函数（v2 以数据携带的 onChange 除外），没有定时器与轮询；legacy 键在同一同步批次里派生。GOAL-STAB-01 与 CORE-STAB-01 契约测试在真实 AgentSession 上钉着这些。"
    scope = [ref.component("bus"), ref.component("modes"), ref.component("goal")]
}

ael.Invariant("system_prompt_is_session_static") {
    category = "consistency"
    title = "system prompt 在会话内静态"
    statement = "system prompt 只放会话级的静态配置，随时间变化的状态一律走只追加的 custom 消息。"
    description = "任何 context 处理器都不能编辑或丢弃模型可见的消息；声明的工具集在各模式与生命周期状态下恒定，限制在调用时执行。"
    scope = [ref.component("modes"), ref.component("goal"), ref.component("rules"), ref.component("notes")]
}

ael.Invariant("context_budgets_hold") {
    category = "budget"
    title = "上下文预算钳制住"
    statement = "rules 40K / memory index 25K / dynamic steer 8K / ledger 12K 字符，生产方必须按此钳制。"
    description = "上限是 lib/context-budget.ts 里的常量，rules、notes、compaction 的渲染都按它截断。"
    scope = [ref.component("rules"), ref.component("notes"), ref.component("compaction")]
}

ael.Invariant("observation_pack_never_edits_history") {
    category = "consistency"
    title = "observation-pack 不改历史"
    statement = "observation-pack 只重写 context 投影层，transcript、TUI 渲染、原生压缩与会话恢复都原样不动。"
    scope = [ref.component("economy")]
}

ael.Invariant("fail_open_projections") {
    category = "liveness"
    title = "投影失败不阻塞 turn"
    statement = "notes 索引注入与 observation-pack 投影出错只记警告，永远不阻塞一个 turn。"
    description = "hook 体都包在 try/catch 里，逐消息 fail-open；economy 模块用 pi-compat 探针自门控，不通过就带警告降级。"
    scope = [ref.component("notes"), ref.component("economy")]
}

ael.Invariant("completion_wakes_one_run") {
    category = "liveness"
    title = "一条完成消息只唤醒一个 run"
    statement = "一条后台完成消息要么被当前 run 在下一次模型请求前消化，要么在空闲时开一轮，不会在一个 run 结束后再起一轮。"
    description = "完成消息以 steer 投递且空闲与忙碌走同一条 tick 末尾 flush 路径；近 14 天两机 94 条完成消息回测里额外 run 为零。steer-followup.test.ts 钉着这条。"
    scope = [ref.component("bg_shell")]
}

ael.Invariant("user_data_stays_readable") {
    category = "consistency"
    title = "既有用户数据保持可读"
    statement = "session entry 类型与磁盘布局是冻结的，既有用户数据永远能被新版本原样读取。"
    description = "P0-CT-08 与 P0-CT-09 契约钉着布局；JSON 设置读不到就回 fallback，写是原子的。"
    scope = [ref.component("lib"), ref.component("bg_shell")]
}

# ---------- 决策 ----------

ael.Decision("lib_never_imports_extensions") {
    title = "lib 不反向依赖 extensions"
    statement = "共享原语放在 lib，lib 永远不 import extensions，需要扩展类型的地方用结构化类型。"
    rationale = "lib 是所有模块的地基，一旦反向依赖某个模块，地基就会跟着那个模块一起变，依赖方向再也理不清。"
    description = "lib/rule-text.ts 刻意自包含，不 import 扩展的类型。"
    rejected_alternatives = {
        "let_lib_import_extension_types": "扩展类型一动 lib 就得跟着改，地基不再是地基。",
        "move_shared_helpers_into_modes": "goal、compaction、economy 都要用同样的路径与设置逻辑，放进 modes 会让它们反过来依赖权限模块。",
    }
    governs = [ref.component("lib"), ref.component("lib").operation("load_settings")]
}

ael.Decision("completion_steer_not_hold") {
    title = "完成消息以 steer 注入当前 run"
    statement = "后台完成消息用 steer 在当前 run 的下一次模型请求前注入，不再压到 run 结束再用 followUp 唤醒。"
    rationale = "压到 settle 再唤醒，模型如果早已绕过这个任务，就为一句确认再跑一轮，多出一个 agent_end，靠 hook 驱动的 UI 会在几秒内出第二个完成消息。"
    description = "对照 CC 的 query.ts：它在收完 tool results 后就把 next 优先级的通知挂进当前轮，轮间 drain 只是空闲兜底。pi 的 steer 是同一个注入点，agent loop 在有 steering 消息时会继续转。"
    rejected_alternatives = {
        "hold_until_settle": "近 14 天 94 条完成消息里 42 条发生在忙碌期，旧规则全部多开一轮，29 条只是确认。",
        "deliver_as_followUp_immediately": "followUp 要等 run 里没有工具调用才投递，模型的最终回答先写完，再为通知多调一次。",
    }
    motivated_by = [ref.invariant("completion_wakes_one_run")]
    governs = [ref.component("bg_shell").operation("report_completion"), ref.component("bg_shell").state("completion_notice")]
}

ael.Decision("ledger_degrades_not_refuses") {
    title = "ledger 超限降级而不是拒绝"
    statement = "ledger 超过行数或字符上限时按级降级，先折叠再只留指针；自检只核对已渲染的行。"
    rationale = "现场回测里拒绝全部来自 ledger 行数超限，而不是 directive 本身缺失；拒绝一次压缩的代价比少带几条 directive 大得多。"
    description = "DEVIATIONS 的 LED-08 由「超限即拒绝」改钉为「超限即降级」；拒绝行带上 missing、ledgerChars 与 degradationLevel 便于排查。"
    rejected_alternatives = {
        "refuse_when_cap_overflows": "两机 12 次拒绝全由行数上限触发，没有一次是前置条件真的不满足。",
    }
    governs = [ref.component("compaction").operation("render_ledger")]
}

ael.Decision("mcp_shape_single_authority") {
    title = "MCP 形态判断只有一个权威"
    statement = "判断一次调用是不是 MCP 形态工具，只认 families/mcp/family.ts 的 canonicalizeMcpTool，纯核心在 lib/mcp-shape.ts。"
    rationale = "规则族、plan 门禁与声明计量都要问同一个问题；写第二份形态判断，两边迟早给出不同答案。"
    description = "内置规则族按 core-internal、web、mcp 的顺序注册，web 排在 mcp 前面，带 URL 的调用先命中域名规则。"
    rejected_alternatives = {
        "second_shape_test_in_plan_gate": "plan 门禁自己判断形态，和规则族的判断会在边界用例上分叉。",
    }
    governs = [ref.component("rule_families"), ref.component("lib").operation("match_mcp_shape")]
}

ael.Decision("economy_gates_by_compat_probe") {
    title = "经济层按探针降级"
    statement = "action-fusion 与 observation-pack 启动时用 lib/pi-compat.ts 探测宿主能力，不满足就带警告降级，不阻塞会话。"
    rationale = "这两个模块依赖宿主的导出形状，宿主升级后形状一变就可能出错；让它们挡住整个会话，比少省一点 token 代价大得多。"
    rejected_alternatives = {
        "hard_fail_when_probe_fails": "pi 一升级会话就起不来，用户连 pi 都用不了。",
        "no_probe": "形状对不上时错误会在第一次工具调用时才冒出来，更难定位。",
    }
    governs = [ref.component("economy"), ref.component("economy").operation("project_context")]
    motivated_by = [ref.invariant("fail_open_projections")]
}

ael.Decision("thinking_level_single_owner") {
    title = "思考档位只有一个归属"
    statement = "只有 lib/effort-owner.ts 可以调用 pi.setThinkingLevel，优先级是 env 钉死值、会话显式选择、模式 profile、模型默认值。"
    rationale = "模式、用户选择和模型默认值都会想改思考档位，两个地方同时写会互相覆盖，用户看到的档位和实际生效的对不上。"
    description = "P1-EF-07 源码扫描守着 extensions/ 里没有第二处 setThinkingLevel。"
    rejected_alternatives = {
        "let_modes_set_thinking_level": "模式切换与用户选择互相覆盖，现场无法回答「当前档位是谁定的」。",
    }
    governs = [ref.component("effort").operation("apply_thinking_level")]
}

# ---------- 假设 ----------

ael.Assumption("pi_loop_consumes_steer_in_run") {
    title = "pi 在同一个 run 里消化 steer"
    statement = "pi 的 agent loop 在还有待处理的 steering 消息时会继续转，steer 进来的通知不会另起一个 run。"
    description = "pi 1.10.0 的 agent loop 内层条件是有工具调用或有待处理消息就继续；完成消息靠这一点只产生一个 agent_end。"
    if_broken = "完成消息又会在 run 结束后多开一轮，CodeIsland 这类 hook 驱动的 UI 重新出现双完成通知。"
}

ael.Assumption("subagent_env_is_host_produced") {
    title = "子代理环境变量由宿主产生"
    statement = "PI_SUBAGENT_* 环境变量由 pi-subagents 产生，core 只读不写。"
    description = "PERMISSION_MODES_INHERITED_MODE 只有和 PI_SUBAGENT_CHILD=1 同时出现才生效，单独出现会被忽略。"
    if_broken = "子会话会继承到不该继承的模式，或者在测试里误读继承值，让「忽略无效模式」这类用例误红。"
}

ael.Assumption("agent_dir_moves_with_host") {
    title = "agent 目录跟着宿主走"
    statement = "core 写的每一个路径都经 lib/agent-dir.ts 的 coreAgentDir，--agent-dir 或 PI_CODING_AGENT_DIR 搬家时 core 跟着走。"
    if_broken = "用户换一个 agent 目录启动 pi，core 仍写到 ~/.pi/agent，设置与日志散落在两处。"
}
