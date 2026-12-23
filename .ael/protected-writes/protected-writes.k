import ael
import ael.impl
import ael.ref

ael.Component("protected_writes") {
    visibility = "public"
    runtime = "pi 进程内的扩展工厂，拦截 write / edit"
    title = "自修改边界 protected_writes"
    statement = "protected-writes 是 [C4] 自修改边界：write 与 edit 工具永远碰不到 pi 自己的受保护文件，会话开始时先记下这些文件的 sha256 基线。"
    description = "session_start 取基线；tool_call 时用 modes 的 matchProtectedPath 判定目标，命中就拦截并给 protectedPathBlockReason；agent_end 时比对基线，受保护文件在工具守卫之外被改了就警告。"
    uses = [
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("modes_bash_path")) { purpose = "matchProtectedPath 与受保护文件清单" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("ui")) { purpose = "通知与弹窗的终端出口" }
    ]
    forbids = [
        ael.Forbid(ref.component("goal")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("compaction")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("review")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("bg_shell")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("economy")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("effort")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("rules")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("notes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("assembly")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("tooling")) { per = [ref.decision("modules_couple_through_the_bus")] }
    ]
    consumes = [ref.interface("pi_extension_api")]
}

impl.Bind(ref.component("protected_writes")) {
    owns = [impl.glob("extensions/modes/protected-writes.ts", "[C4] 自修改边界")]
}

ael.Operation(ref.component("protected_writes"), "take_baseline") {
    title = "记下受保护文件基线"
    statement = "session_start 时对受保护文件逐个算 sha256 基线，供 agent_end 比对。"
    effects = { has = ["io"], forbids = [] }
    writes = [ref.component("protected_writes").state("baseline")]
}

ael.Operation(ref.component("protected_writes"), "guard_protected_write") {
    title = "拦截对受保护文件的写"
    statement = "tool_call 时用 matchProtectedPath 判定 write / edit 的目标，命中就拦截并给 protectedPathBlockReason。"
    description = "覆盖 agent 目录下的设置、权限文件与 pi 自己的配置；bash 路径类写由 modes 的路径检查负责。"
    pre = ["基线已取"]
    post = ["命中则 block，未命中放行"]
    errors = {
        "protected_path": "目标是受保护文件：block，原因点名文件",
    }
    calls = [ref.component("ui").operation("notify")]
    preserves = [ref.invariant("permission_gate_is_never_skipped")]
}

ael.Operation(ref.component("protected_writes"), "audit_after_turn") {
    title = "回合后比对基线"
    statement = "agent_end 时重新算受保护文件的 sha256，与基线不同的视为在工具守卫之外被改，向用户发警告。"
    calls = [ref.component("ui").operation("notify")]
    reads = [ref.component("protected_writes").state("baseline")]
    effects = { has = ["io"], forbids = [] }
}

ael.State(ref.component("protected_writes"), "baseline") {
    form = "cache"
    persistence = "memory"
    access = "owner_only"
    derived_from = ref.component("protected_writes").state("protected_files")
    invalidation = "每个会话开始时重取；agent_end 比对后不再更新"
    title = "受保护文件基线"
    statement = "基线是受保护文件到 sha256 的映射，文件读不到记 null。"
}

ael.State(ref.component("protected_writes"), "protected_files") {
    form = "store"
    persistence = "disk"
    access = "shared_read"
    concurrency = "single_owner"
    title = "受保护文件"
    statement = "protectedPathFiles 列出 agent 目录下 pi 自己的设置与配置文件，这些文件只能由用户手工改。"
    preserves = [ref.invariant("user_data_stays_readable")]
}

ael.Flow("protected_write_guard") {
    mode = "pipeline"
    trigger = ref.component("protected_writes").operation("take_baseline")
    title = "自修改边界的守卫"
    statement = "同一个守卫在三个事件上各做一件事：session_start 记下受保护文件的 sha256 基线，每次 write / edit 过 matchProtectedPath，agent_end 比对基线并在守卫外被改时警告。"
    steps = [
        ael.Step(ref.component("protected_writes").operation("guard_protected_write")) {
            action = "write / edit 的目标命中受保护路径就 block，原因点名文件。"
        }
        ael.Step(ref.component("protected_writes").operation("audit_after_turn")) {
            action = "重新算 sha256，与基线不同的向用户发警告。"
        }
    ]
    preserves = [ref.invariant("permission_gate_is_never_skipped"), ref.invariant("user_data_stays_readable")]
}
