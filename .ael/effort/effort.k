import ael
import ael.impl
import ael.ref

ael.Component("effort") {
    visibility = "public"
    runtime = "pi 进程内的扩展工厂"
    title = "思考档位 effort"
    statement = "extensions/effort 让用户挑选、循环切换并应用思考档位，fast mode 把档位压到最低；真正调用 pi.setThinkingLevel 的只有 lib/effort-owner.ts。"
    description = "effort.ts 解析 /effort 与 /fast 命令并把档位夹到模型支持的档位；effort-picker.ts 是 pi-tui 的档位选择器；ui/index.ts 同步选择器与当前值；fastMode 写在 pi 的 settings.json 里。"
    uses = [
        ael.Use(ref.component("bus")) { purpose = "状态经总线发布" }
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
        ael.Use(ref.component("ui")) { purpose = "通知与弹窗的终端出口" }
    ]
    forbids = [
        ael.Forbid(ref.component("modes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("goal")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("compaction")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("review")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("bg_shell")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("economy")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("rules")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("notes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("protected_writes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("assembly")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("tooling")) { per = [ref.decision("modules_couple_through_the_bus")] }
    ]
    consumes = [ref.interface("pi_extension_api")]
}

impl.Bind(ref.component("effort")) {
    owns = [
        impl.glob("extensions/effort/index.ts", "扩展工厂与命令")
        impl.glob("extensions/effort/effort.ts", "档位解析与 fast mode")
        impl.glob("extensions/effort/effort-picker.ts", "档位选择器")
        impl.glob("extensions/effort/ui/**", "选择器表面")
    ]
}

ael.Config(ref.component("effort"), "fast_mode") {
    set_at = "dynamic"
    values = ["true", "false"]
    default = "false"
    title = "fast mode"
    statement = "pi 的 settings.json 里 effort.fastMode 为 true 时，effort 把档位压到模型支持的最低档，直到用户关掉。"
    description = "/fast on|off 切换；每次从设置文件重读，不在内存里缓存。"
}

ael.Config(ref.component("effort"), "env_pin") {
    set_at = "boot"
    values = ["unset", "<模型支持的思考档位>"]
    default = "unset"
    title = "环境变量钉死的档位"
    statement = "PI_CORE_EFFORT 钉死思考档位时忽略会话选择、模式 profile 与模型默认值，并在总线上提示用户。"
}

ael.Operation(ref.component("effort"), "apply_thinking_level") {
    title = "应用思考档位"
    statement = "effort-owner 按 env 钉死值、会话显式选择、模式 profile、模型默认值的顺序定出档位，再夹到模型支持的档位。"
    description = "这是 extensions 里唯一调用 pi.setThinkingLevel 的地方；P1-EF-07 源码扫描守着这一点。"
    calls = [ref.component("lib_contracts").operation("resolve_effort_owner"), ref.component("bus").operation("publish"), ref.component("ui").operation("notify")]
    pre = ["模型已选定，getAvailableThinkingLevels 可取" ]
    post = ["pi 的思考档位与解析结果一致，总线快照同步"]
    errors = {
        "env_pinned": "PI_CORE_EFFORT 钉死时忽略一切其他来源，并提示用户",
        "unsupported_level": "档位不在模型支持范围内：夹到最近的档位",
    }
    effects = { has = ["io"], forbids = [] }
}

ael.Operation(ref.component("effort"), "pick_level") {
    title = "挑选档位"
    statement = "/effort 弹出档位选择器，用户选后立即应用；/fast 切换 fast mode。"
    description = "cycleLevel 与 cycleLevelWithOff 是快捷键的循环顺序；decideCycleShortcut 决定快捷键是否生效。"
    calls = [ref.component("effort").operation("apply_thinking_level"), ref.component("effort").operation("write_fast_mode")]
    effects = { has = ["blocking"], forbids = [] }
}

ael.Operation(ref.component("effort"), "write_fast_mode") {
    title = "写 fast mode"
    statement = "writeFastMode 经 lib/settings 原子地把 fastMode 写进 pi 的 settings.json。"
    calls = [ref.component("lib_contracts").operation("load_settings")]
    effects = { has = ["io"], forbids = [] }
    preserves = [ref.invariant("user_data_stays_readable")]
}
