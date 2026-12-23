import ael
import ael.impl
import ael.ref

ael.Component("ui") {
    visibility = "public"
    runtime = "同一个进程里的呈现适配层"
    title = "呈现适配层 ui"
    statement = "extensions/ui 是模块与 pi 终端及外部 TUI 之间的薄适配：通知入队、页脚行汇总、消息渲染器注册与缺省适配器都在这里收口。"
    description = "notify.ts 的 publishNotification 把通知写进 bus（上限 20 条），仅在 ccTuiLive() && !ccTuiNotificationsConsumer() && ctx.hasUI 时直调 ctx.ui.notify；footer-lines.ts 的 setFooterLine 按来源合并页脚行并 publish 到 bus；cc-panels.ts 的 registerCcPanels 无条件向 pi 注册 8 个 customType 消息渲染器；fallback.ts 的 createFallbackAdapter 订阅 bus 快照并在 !ccTuiLive() 时驱动 host.notify 与 setWorkingMessage（在场期间只推进通知游标）。"
    uses = [
        ael.Use(ref.component("bus")) { purpose = "通知、页脚行经总线发布，fallback 经 onChange 订阅" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI 与 pi-tui 行渲染组件" }
        ael.Use(ref.component("published_types")) { purpose = "总线快照的契约类型" }
    ]
    forbids = [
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
    consumes = [ref.interface("pi_extension_api")]
    consumes = [ref.interface("capability_bus_v2")]
    consumes = [ref.interface("cc_tui_presence")]
}

impl.Bind(ref.component("ui")) {
    owns = [impl.glob("extensions/ui/**")]
}

ael.Operation(ref.component("ui"), "notify") {
    title = "通知用户"
    statement = "notify 总是先把通知追加进 bus 的 notifications 尾队列（上限 20 条），仅在 ccTuiLive && !notificationsConsumer && ctx.hasUI 时再直调 ctx.ui.notify。"
    description = "不直接调 fallback.ts；外部 TUI 接管消费后只由队列交接，不重复弹窗。"
    calls = [ref.component("bus").operation("publish")]
    effects = { has = ["io"], forbids = [] }
}

ael.Operation(ref.component("ui"), "register_cc_panels") {
    title = "注册 cc 面板"
    statement = "registerCcPanels 无条件调用 pi.registerMessageRenderer 注册 CC_PANEL_SHAPERS 中的 8 个 customType 消息渲染器。"
    description = "不探测 pi-claude-code-tui、不读也不写 bus；单个 shape 抛错时返回 undefined 回退到 pi 原生渲染。customType 包含 pi-core-status、pi-review-agents、model-profile-list、permissions-list、modes-execute、plan-complete、pi-rules-list、pi-rules-activate。"
}

ael.Operation(ref.component("ui"), "render_fallback") {
    title = "缺省适配器"
    statement = "createFallbackAdapter 订阅 bus.onChange，在 !ccTuiLive() 时把通知队列与 workingStats 投递到宿主 UI；CCTUI 在场期间只推进通知游标。"
    description = "startup 时若快照尚未带 onChange 会先调一次 publish({}) 触发挂载。"
    calls = [ref.component("bus").operation("publish")]
}
