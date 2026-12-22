import ael
import ael.impl
import ael.ref

# ---------- 父组件：地基层 ----------

ael.Component("foundation") {
    satisfies = [ref.requirement("one_package_one_entry")]
    title = "地基层 foundation"
    statement = "foundation 是所有模块脚下的地基：发布的类型、共享原语（下分三个子模块）、能力总线与呈现适配层，它们之间只允许单向依赖。"
    description = "依赖方向固定为 published_types ← bus ← ui，lib 被前两者共用；没有子组件 import 任何功能模块。"
    forbids = [
        ael.Forbid(ref.component("modes")) { per = [ref.decision("lib_never_imports_extensions"), ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("goal")) { per = [ref.decision("lib_never_imports_extensions"), ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("compaction")) { per = [ref.decision("lib_never_imports_extensions"), ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("review")) { per = [ref.decision("lib_never_imports_extensions"), ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("bg_shell")) { per = [ref.decision("lib_never_imports_extensions"), ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("economy")) { per = [ref.decision("lib_never_imports_extensions"), ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("small_modules")) { per = [ref.decision("lib_never_imports_extensions"), ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("assembly")) { per = [ref.decision("lib_never_imports_extensions")] }
        ael.Forbid(ref.component("tooling")) { per = [ref.decision("lib_never_imports_extensions")] }
    ]
}

ael.Component("published_types") {
    parent = ref.component("foundation")
    runtime = "同一个 npm 包里的 .d.mts 声明"
    title = "发布的类型 types/"
    statement = "types/index.d.mts 导出能力总线的契约类型，是 bus 与 ui 之间唯一共享的类型来源。"
    description = "CoreSnapshot、CoreCommand、CoreCommandResult 在这里定义；bus.ts 再导出它们，modes 与 ui 直接 import。"
}

ael.Component("lib") {
    parent = ref.component("foundation")
    runtime = "同一个 npm 包里的共享原语"
    title = "共享原语 lib/"
    statement = "lib 是所有模块脚下共用的基础函数，只依赖 pi 宿主与 Node 内建模块，绝不反向 import extensions。"
    description = "三个子模块：平台与宿主边界 lib_platform、跨模块契约 lib_contracts、通用工具 lib_utils。lib/rule-text.ts 刻意自包含，用结构化类型而不是扩展类型。"
}

ael.Component("lib_platform") {
    parent = ref.component("lib")
    visibility = "public"
    runtime = "同一个 npm 包里的共享原语"
    title = "平台与宿主边界 lib_platform"
    statement = "agent 目录与路径、fs 重试、win32 进程、诊断日志、pi-compat 探针、子代理环境、会话分支与 live jsonl 都在这一层，是 core 与宿主、操作系统之间唯一的边界。"
    description = "coreAgentDir 让 --agent-dir / PI_CODING_AGENT_DIR 把 core 随宿主一起搬；diag 是运行期唯一的诊断出口；probePiCompat 给经济层做版本门控；PI_SUBAGENT_* 只在这里读。"
    uses = [
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
    ]
    implements = [ref.interface("pi_extension_api")]
}

ael.Component("lib_contracts") {
    parent = ref.component("lib")
    visibility = "public"
    runtime = "同一个 npm 包里的共享原语"
    title = "跨模块契约 lib_contracts"
    statement = "JSON 设置读写、上下文预算常量、core-economy 配置、思考档位的唯一归属、MCP 形态判定、规则文本、内建工具族清单与 compaction 缝合点，是模块之间共用的契约层。"
    description = "settings.ts 读 fallback、写原子；context-budget.ts 的 40K / 25K / 8K 是生产方的钳制上限；effort-owner.ts 是 extensions 里唯一调用 setThinkingLevel 的归属；mcp-shape.ts 是「是否 MCP 形态」的纯核心；rule-text.ts 刻意自包含，用结构化类型。"
    uses = [
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
    ]
    implements = [ref.interface("settings_json")]
}

ael.Component("lib_utils") {
    parent = ref.component("lib")
    visibility = "public"
    runtime = "同一个 npm 包里的共享原语"
    title = "通用工具 lib_utils"
    statement = "不含业务语义的小工具：会话条目 overlay、有界 map、模型 id 解析、工具行渲染、截断判别与用量报告。"
    description = "这一层不被 lib 的另外两个子模块依赖，谁都可以 import。"
    uses = [
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
    ]
}

ael.Component("bus") {
    parent = ref.component("foundation")
    runtime = "同一个进程里的 globalThis 快照"
    title = "能力总线 bus"
    statement = "extensions/bus.ts 把各模块的状态合成一份冻结的纯数据快照，挂在 globalThis.__piClaudeCodeCore 上给其他扩展读。"
    description = "createCoreBus 的 publish 做整快照替换并让 revision 单调递增，legacy 键 __piPermissionModes 与 __pmWorkingStats 在同一同步批次里派生；命令入口 __piClaudeCodeCoreCmd 走 handleCommand。快照里没有函数（只有 v2 以数据携带的 onChange），没有定时器也没有轮询。"
    uses = [
        ael.Use(ref.component("lib_platform")) { purpose = "diag 日志与错误文本" }
        ael.Use(ref.component("node_runtime")) { purpose = "randomUUID 标识每条命令" }
        ael.Use(ref.component("published_types")) { purpose = "CoreSnapshot / CoreCommand 的契约类型，并向外再导出" }
    ]
    implements = [ref.interface("capability_bus_v2")]
}

ael.Component("ui") {
    parent = ref.component("foundation")
    runtime = "同一个进程里的呈现适配层"
    title = "呈现适配层 ui"
    statement = "extensions/ui 是模块与 pi 终端之间的薄适配：通知、面板、状态行与缺省渲染都在这里收口。"
    description = "notify.ts 的 publishNotification 把通知交给 TUI 的通知通道或进 bus 队列；cc-panels.ts 的 registerCcPanels 注册面板；fallback.ts 在没有 pi-claude-code-tui 时给缺省渲染；footer-lines.ts 维护页脚。这一层只依赖 bus 与发布的类型，不依赖任何模块逻辑，所以谁 import 它都不会成环。"
    uses = [
        ael.Use(ref.component("bus")) { purpose = "状态经总线发布" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
        ael.Use(ref.component("published_types")) { purpose = "总线快照的契约类型" }
    ]
    consumes = [ref.interface("pi_extension_api")]
    consumes = [ref.interface("capability_bus_v2")]
}

impl.Bind(ref.component("published_types")) {
    owns = [impl.glob("types/**")]
}

impl.Bind(ref.component("lib_platform")) {
    owns = [
        impl.glob("lib/agent-dir.ts", "agent-dir")
        impl.glob("lib/agent-paths.ts", "agent-paths")
        impl.glob("lib/fs-retry.ts", "fs-retry")
        impl.glob("lib/win32-process.ts", "win32-process")
        impl.glob("lib/diag.ts", "diag")
        impl.glob("lib/pi-compat.ts", "pi-compat")
        impl.glob("lib/subagent.ts", "subagent")
        impl.glob("lib/session-branch.ts", "session-branch")
        impl.glob("lib/live-jsonl.ts", "live-jsonl")
    ]
}

impl.Bind(ref.component("lib_contracts")) {
    owns = [
        impl.glob("lib/settings.ts", "settings")
        impl.glob("lib/json-lift.ts", "json-lift")
        impl.glob("lib/context-budget.ts", "context-budget")
        impl.glob("lib/core-economy.ts", "core-economy")
        impl.glob("lib/effort-owner.ts", "effort-owner")
        impl.glob("lib/mcp-shape.ts", "mcp-shape")
        impl.glob("lib/rule-text.ts", "rule-text")
        impl.glob("lib/core-internal-tools.ts", "core-internal-tools")
        impl.glob("lib/compaction-seam.ts", "compaction-seam")
    ]
}

impl.Bind(ref.component("lib_utils")) {
    owns = [
        impl.glob("lib/overlay.ts", "overlay")
        impl.glob("lib/bounded-map.ts", "bounded-map")
        impl.glob("lib/model-id.ts", "model-id")
        impl.glob("lib/tool-render.ts", "tool-render")
        impl.glob("lib/truncation-verdict.ts", "truncation-verdict")
        impl.glob("lib/usage-report.ts", "usage-report")
    ]
}

impl.Bind(ref.component("bus")) {
    owns = [impl.glob("extensions/bus.ts")]
}

impl.Bind(ref.component("ui")) {
    owns = [impl.glob("extensions/ui/**")]
}

# ---------- 操作 ----------

ael.Operation(ref.component("bus"), "publish") {
    interface = ref.interface("capability_bus_v2")
    title = "发布快照"
    statement = "publish 把补丁合进当前快照，整体冻结后替换 globalThis 上的对象并派生 legacy 键。"
    description = "只能在 pi 事件处理器里同步调用，中间不能有 await；revision 每次加一。监听器抛错只记警告。"
    effects = { has = ["io"], forbids = [] }
    pre = ["调用方在 pi 事件处理器内，且当前没有 await 悬在中间"]
    post = ["globalThis.__piClaudeCodeCore 指向新的冻结快照，revision 比之前大一", "两个 legacy 键与快照来自同一次 publish"]
    errors = {
        "listener_failed": "某个 onChange 监听器抛错：记 diag 警告，发布本身仍然成功",
    }
    writes = [ref.component("bus").state("snapshot")]
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
    calls = [ref.component("bus").operation("derive_legacy_keys"), ref.component("bus").operation("notify_listeners")]

}

ael.Operation(ref.component("bus"), "init") {
    title = "初始化总线"
    statement = "initCoreBus 建立初始快照（revision 0、version 2）并挂到 globalThis，是装配入口调用的第一个工厂。"
    post = ["globalThis.__piClaudeCodeCore 指向初始冻结快照"]
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}

ael.Operation(ref.component("bus"), "derive_legacy_keys") {
    title = "派生 legacy 键"
    statement = "deriveLegacy 从当前快照派生 v1 留下的 __piPermissionModes 与 __pmWorkingStats，每次 publish 在同一同步批次里调用。"
    writes = [ref.component("bus").state("legacy_keys")]
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}

ael.Operation(ref.component("bus"), "notify_listeners") {
    title = "通知监听器"
    statement = "publish 末尾逐个调用 onChange 监听器；监听器抛错只记 diag 警告，发布本身仍然成功。"
    calls = [ref.component("lib_platform").operation("append_diag")]
    errors = {
        "listener_failed": "某个监听器抛错：记警告，继续下一个",
    }
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}

ael.Operation(ref.component("bus"), "handle_command") {
    interface = ref.interface("capability_bus_v2")
    title = "处理总线命令"
    statement = "其他扩展经 __piClaudeCodeCoreCmd 发来的命令由总线分发给注册了该命令的模块，并返回 CoreCommandResult。"
    description = "命令是数据，不是函数引用；总线只做路由，不实现任何命令。"
    reads = [ref.component("bus").state("snapshot")]
}

ael.Operation(ref.component("ui"), "notify") {
    title = "通知用户"
    statement = "publishNotification 把一条消息交给终端：装了 pi-claude-code-tui 就走它的通知通道，否则用 fallback 渲染。"
    description = "模块不直接调 pi 的 UI 接口，统一经这里。"
    calls = [ref.component("bus").operation("publish")]
    effects = { has = ["io"], forbids = [] }
}

ael.Operation(ref.component("ui"), "register_cc_panels") {
    title = "注册 cc 面板"
    statement = "registerCcPanels 把核心状态、评审者、模型 profile、权限、执行档、计划、规则等面板注册到 pi-claude-code-tui。"
    description = "没有 TUI 时什么都不注册；面板的形状函数（shapeCoreStatus 等）把总线快照投影成行。"
    calls = [ref.component("bus").operation("publish")]
    when = [ael.ConfigGate { config = ref.component("ui").config("tui_present"), any_of = ["true"] }]
}

ael.Operation(ref.component("ui"), "render_fallback") {
    title = "缺省渲染"
    statement = "createFallbackAdapter 在没有 pi-claude-code-tui 时提供 noop 适配与最基本的行渲染。"
}

ael.Operation(ref.component("lib_contracts"), "match_mcp_shape") {
    title = "判断是否 MCP 形态工具"
    statement = "mcp-shape.ts 是判断工具调用是否 MCP 形态的纯核心，规则族里的权威函数复用它。"
    description = "modes 的 plan 门禁共用同一个核心，不写第二份形态测试。"
}

ael.Operation(ref.component("lib_contracts"), "load_settings") {
    interface = ref.interface("settings_json")
    title = "读写 JSON 设置"
    statement = "读设置返回 fallback 兜底，写设置先写临时文件再 rename。"
    description = "readJsonCached 以 (path, mtime) 为键缓存，mtime 一动就重读；坏文件触发 onInvalid 并回 fallback。"
    effects = { has = ["io"], forbids = [] }
    errors = {
        "invalid_json": "文件不是合法 JSON 或形状不对：调用 onInvalid，返回 fallback",
        "write_failed": "临时文件写失败：原文件原样保留，异常上抛",
    }
    preserves = [ref.invariant("user_data_stays_readable"), ref.invariant("system_prompt_is_session_static")]
}

ael.Operation(ref.component("lib_platform"), "probe_pi_compat") {
    title = "探测宿主兼容性"
    statement = "probePiCompat 按宿主导出的 version 与函数形状给出 PiCompat 结论，assessEconomyModule 据此判断某个经济层模块能否启用。"
    description = "versionAtLeast 是最低版本判断；不满足时 degradeEconomyModule 带警告返回 noop 工厂。"
}

ael.Operation(ref.component("lib_contracts"), "list_core_internal_tools") {
    title = "列出 pi 自己的工具"
    statement = "core-internal-tools.ts 给出 pi 内建工具的清单与规范名，core-internal 规则族与裁决器的工具名映射都从这里取。"
    post = ["一份按规范名排序的工具清单"]
}

ael.Operation(ref.component("lib_contracts"), "resolve_effort_owner") {
    title = "取思考档位的唯一归属"
    statement = "getSharedEffortOwner 让 effort 模块与 modes 的 profile 都经同一个 EffortOwner 改思考档位。"
    description = "优先级链 env 钉死值 > 会话显式选择 > 模式 profile > 模型默认值；clampToSupported 把档位夹到模型支持的档位。"
}

ael.Operation(ref.component("lib_platform"), "append_diag") {
    title = "写诊断日志"
    statement = "diag.warn / diag.error 把诊断追加到 agent 目录下 logs/pi-claude-code-core.log，运行时代码不得用 console。"
    description = "scripts/lint-console.mjs 拒绝 extensions/ 与 lib/ 里的 console.*：pi 没有扩展日志器，console 会落到全屏编辑器上。"
    effects = { has = ["io"], forbids = [] }
    writes = [ref.component("lib_platform").state("diag_log")]
}

# ---------- 状态 ----------

ael.State(ref.component("bus"), "snapshot") {
    form = "store"
    persistence = "memory"
    access = "shared_read"
    concurrency = "immutable"
    consistency = "每次 publish 整份替换，读者拿到的永远是一份完整快照"
    title = "总线快照"
    statement = "current 是 globalThis.__piClaudeCodeCore 上的冻结对象，带 instance、version 2 与单调递增的 revision。"
    description = "deepFreeze 递归冻结；onChange 是用数据携带的订阅表，版本门控。"
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}

ael.State(ref.component("bus"), "legacy_keys") {
    form = "ir"
    persistence = "memory"
    access = "shared_read"
    derived_from = ref.component("bus").state("snapshot")
    invalidation = "随每次 publish 在同一同步批次里重新派生"
    title = "legacy 键"
    statement = "__piPermissionModes 与 __pmWorkingStats 是 v1 留下的两个全局键，由快照派生而不是各自维护。"
    description = "deriveLegacy 在 publish 里同步调用，读者永远看到同一代数据。"
}

ael.State(ref.component("lib_contracts"), "settings_cache") {
    form = "cache"
    persistence = "memory"
    access = "shared_read"
    concurrency = "mvcc"
    derived_from = ref.component("lib_contracts").state("settings_files")
    invalidation = "以 (path, mtime) 为键，mtime 或大小一变就重读"
    title = "设置缓存"
    statement = "readJsonCached 缓存解析后的设置文件，热路径上的重复读坍缩成 stat。"
    description = "goal 的 loadPermissionModesConfig 等 per-turn 双读靠它省掉；测试可以注入时钟。"
}

ael.State(ref.component("lib_contracts"), "settings_files") {
    form = "store"
    persistence = "disk"
    access = "shared_write"
    concurrency = "atomic"
    consistency = "tmp + rename 原子替换，读者永远看到完整文件"
    title = "设置文件"
    statement = "agent 目录下的 JSON 设置由用户所有，core 只在明确操作时原子写入。"
    description = "读遇到缺失或畸形输入返回 fallback，只有 onInvalid 回调会报错。"
    preserves = [ref.invariant("user_data_stays_readable")]
}

ael.State(ref.component("lib_platform"), "diag_log") {
    form = "log"
    persistence = "disk"
    access = "shared_write"
    concurrency = "append_only"
    title = "诊断日志"
    statement = "logs/pi-claude-code-core.log 是 core 唯一的诊断落盘，按行追加。"
}

ael.Config(ref.component("lib_platform"), "agent_dir") {
    set_at = "boot"
    values = ["<home>/.pi/agent", "<任意路径>"]
    default = "<home>/.pi/agent"
    title = "agent 目录"
    statement = "--agent-dir 或 PI_CODING_AGENT_DIR 指定 agent 目录；core 写的每一个路径都经 coreAgentDir 解析，目录搬家时 core 跟着走。"
}

ael.Config(ref.component("ui"), "tui_present") {
    set_at = "boot"
    values = ["true", "false"]
    default = "false"
    title = "是否装了 pi-claude-code-tui"
    statement = "启动时探测 pi-claude-code-tui 是否在场，决定面板与通知走 TUI 还是 fallback。"
}

# ---------- 流程 ----------

ael.Flow("bus_publish_snapshot") {
    mode = "pipeline"
    trigger = ref.component("bus").operation("publish")
    title = "一次总线发布"
    statement = "模块在事件处理器里调 publish：补丁合并进当前快照、revision 加一、deepFreeze 后替换 globalThis，再派生 legacy 键、通知监听器，全程同步没有 await。"
    steps = [
        "publish 自己完成合并、冻结与替换：读者拿到的永远是一份完整的冻结快照，两个 legacy 键与快照同代。"
        ael.Step(ref.component("bus").operation("derive_legacy_keys")) {
            action = "deriveLegacy 在同一同步批次里重算 __piPermissionModes 与 __pmWorkingStats。"
        }
        ael.Step(ref.component("bus").operation("notify_listeners")) {
            action = "逐个调用 onChange 监听器（TUI 的通知适配、面板）；监听器只是读者，不是事件系统。"
            on_error = ref.component("lib_platform").operation("append_diag")
        }
    ]
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}

