import ael
import ael.impl
import ael.ref

ael.Component("bus") {
    visibility = "public"
    runtime = "同一个进程里的 globalThis 快照"
    title = "能力总线 bus"
    statement = "extensions/bus.ts 把各模块的状态合成一份冻结的纯数据快照，挂在 globalThis.__piClaudeCodeCore 上给其他扩展读。"
    description = "createCoreBus 初始快照为 version 1、revision 0 且尚未挂载 globalThis；首次 publish 时升为 version 2、挂上 __piClaudeCodeCore 与 __piClaudeCodeCoreCmd，并在同一同步批次里派生 legacy 键 __piPermissionModes 与 __pmWorkingStats（后者仅在 ccTuiLive && workingStats !== null 时写）。快照无业务函数（仅 v2 以数据携带的 onChange），无定时器与轮询。"
    uses = [
        ael.Use(ref.component("lib_platform")) { purpose = "diag 日志与错误文本" }
        ael.Use(ref.component("node_runtime")) { purpose = "randomUUID 标识每个 bus 实例" }
        ael.Use(ref.component("published_types")) { purpose = "CoreSnapshot / CoreCommand 的契约类型，并向外再导出" }
    ]
    forbids = [
        ael.Forbid(ref.component("ui")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("modes")) { per = [ref.decision("modules_couple_through_the_bus")] }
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
    implements = [ref.interface("capability_bus_v2")]
    consumes = [ref.interface("cc_tui_presence")]
}

impl.Bind(ref.component("bus")) {
    owns = [impl.glob("extensions/bus.ts")]
}

ael.Operation(ref.component("bus"), "init") {
    title = "初始化总线"
    statement = "initCoreBus 创建单例 bus 与初始冻结快照（version 1、revision 0），是装配入口调用的第一个工厂。"
    description = "init 阶段不写 globalThis；第一次 publish 才把快照与命令入口挂到 __piClaudeCodeCore 和 __piClaudeCodeCoreCmd。"
    post = ["sharedBus 已初始化，snapshot() 返回 version 1、revision 0 的冻结快照"]
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}

ael.Operation(ref.component("bus"), "publish") {
    interface = ref.interface("capability_bus_v2")
    title = "发布快照"
    statement = "publish 把补丁合进当前快照，升为 version 2 并递增 revision，deepFreeze 后挂到 globalThis 并派生 legacy 键。"
    description = "只能在 pi 事件处理器里同步调用，中间不能有 await；同步写入 __piClaudeCodeCore 与 __piClaudeCodeCoreCmd。监听器抛错只记警告。"
    effects = { has = ["io"], forbids = [] }
    pre = ["调用方在 pi 事件处理器内，且当前没有 await 悬在中间"]
    post = ["globalThis.__piClaudeCodeCore 指向新的冻结快照（version 2），revision 比之前大一", "两个 legacy 键与快照来自同一次 publish"]
    errors = {
        "listener_failed": "某个 onChange 监听器抛错：记 diag 警告，发布本身仍然成功",
    }
    writes = [ref.component("bus").state("snapshot")]
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
    calls = [ref.component("bus").operation("derive_legacy_keys"), ref.component("bus").operation("notify_listeners")]
}

ael.Operation(ref.component("bus"), "derive_legacy_keys") {
    title = "派生 legacy 键"
    statement = "deriveLegacy 从当前快照派生 v1 留下的 __piPermissionModes 与 __pmWorkingStats，每次 publish 在同一同步批次里调用。"
    description = "__piPermissionModes 每次必写；__pmWorkingStats 仅在 ccTuiLive && workingStats !== null 时写。"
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
    statement = "其他扩展经 __piClaudeCodeCoreCmd 发来的命令由总线按 cmd.kind 分发给已注册的处理器，并返回 CoreCommandResult。"
    description = "命令是数据，不是函数引用；未注册返回 { ok: false, reason: \"unknown-command\" }，处理器抛错捕获并返回 { ok: false, reason }。"
    reads = [ref.component("bus").state("snapshot")]
}

ael.State(ref.component("bus"), "snapshot") {
    form = "store"
    persistence = "memory"
    access = "shared_read"
    concurrency = "immutable"
    consistency = "每次 publish 整份替换，读者拿到的永远是一份完整快照"
    title = "总线快照"
    statement = "current 是冻结的 CoreSnapshot（初始 version 1、revision 0；首次 publish 起为 version 2 并挂到 globalThis.__piClaudeCodeCore）。"
    description = "deepFreeze 递归冻结；onChange 是用数据携带的订阅注册函数，instance 标识 /reload 后的新旧 bus。"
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

ael.Flow("bus_publish_snapshot") {
    mode = "pipeline"
    trigger = ref.component("bus").operation("publish")
    title = "一次总线发布"
    statement = "模块在事件处理器里调 publish：补丁合并进当前快照、升为 version 2 且 revision 加一、deepFreeze 后写 globalThis，再派生 legacy 键、通知监听器，全程同步没有 await。"
    steps = [
        "publish 自己完成合并、冻结与 globalThis 挂载（__piClaudeCodeCore 与 __piClaudeCodeCoreCmd）：读者拿到的永远是一份完整快照。"
        ael.Step(ref.component("bus").operation("derive_legacy_keys")) {
            action = "deriveLegacy 在同一同步批次里重算 __piPermissionModes，并在 ccTuiLive && workingStats !== null 时写 __pmWorkingStats。"
        }
        ael.Step(ref.component("bus").operation("notify_listeners")) {
            action = "逐个调用 onChange 监听器（fallback 适配器、TUI 读者）；监听器只是读者，不是事件系统。"
            on_error = ref.component("lib_platform").operation("append_diag")
        }
    ]
    preserves = [ref.invariant("bus_snapshot_is_pure_data")]
}
