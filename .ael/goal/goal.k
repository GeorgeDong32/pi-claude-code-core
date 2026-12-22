import ael
import ael.impl
import ael.ref

# ---------- 父组件：goal ----------

ael.Component("goal") {
    satisfies = [ref.requirement("goal_mode_keeps_going")]
    title = "目标生命周期 goal"
    statement = "extensions/goal 让会话围绕一个目标持续推进：起草、激活、自动续跑、独立审计，直到完成、暂停或被中止。"
    description = "六个子模块：生命周期（goal_core）、命令与工具表面（goal_surface）、独立审计（goal_audit）、落盘与事件 ledger（goal_storage）、提示词（goal_prompts）、终端部件（goal_ui）。compaction 的 ledger 读这里的记录与事件，这是被明示允许的跨模块边。"
    implements = [ref.interface("pi_extension_api"), ref.interface("goal_ledger_format")]
    forbids = [
        ael.Forbid(ref.component("modes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("compaction")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("review")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("bg_shell")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("economy")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("small_modules")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("assembly")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("tooling")) { per = [ref.decision("modules_couple_through_the_bus")] }
    ]
}

ael.Component("goal_core") {
    parent = ref.component("goal")
    visibility = "public"
    runtime = "pi 进程内的扩展工厂"
    title = "生命周期 goal_core"
    statement = "goal_core 管目标的起草、激活、暂停、恢复、完成与中止，并在回合结束后自动续跑；斜杠命令与目标工具在 goal_surface。"
    description = "goal.ts 是工厂与事件接线；goal-lifecycle.ts 的 createGoalLifecycle 是全部动词的实现；goal-continuation.ts 的 createContinuationLoop 在会话空闲且没有待处理消息时派发下一条续跑消息，间隔 50 ms 探测；goal-pool.ts 处理多个目标时的焦点；goal-policy.ts 是完成、中止、暂停前的校验；goal-compaction.ts 给 compaction 提供摘要。"
    uses = [
        ael.Use(ref.component("bus")) { purpose = "状态经总线发布" }
        ael.Use(ref.component("goal_audit")) { purpose = "import 依赖" }
        ael.Use(ref.component("goal_prompts")) { purpose = "import 依赖" }
        ael.Use(ref.component("goal_storage")) { purpose = "import 依赖" }
        ael.Use(ref.component("goal_surface")) { purpose = "斜杠命令、目标工具与问卷" }
        ael.Use(ref.component("goal_ui")) { purpose = "import 依赖" }
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("ui")) { purpose = "通知与弹窗的终端出口" }
    ]
    consumes = [ref.interface("pi_extension_api")]
}

ael.Component("goal_surface") {
    parent = ref.component("goal")
    visibility = "public"
    runtime = "pi 进程内的扩展工厂"
    title = "命令与工具表面 goal_surface"
    statement = "goal_surface 是用户与模型触碰 goal 的表面：/goal 斜杠命令、propose_goal_draft 等目标工具、起草问卷、审计设置的展示命令，以及按回合与按目标的用量记账。"
    description = "goal-commands.ts 与 goal-tools.ts 只做参数解析与调用 goal_core 的生命周期动词；goal-questionnaire.ts 与 questionnaire-layout.ts 负责起草访谈；goal-settings.ts 展示并解释审计设置；goal-accounting.ts 与 goal-turn-usage.ts 把用量记到目标上。"
    uses = [
        ael.Use(ref.component("goal_audit")) { purpose = "完成审计" }
        ael.Use(ref.component("goal_core")) { purpose = "生命周期动词、记录与焦点" }
        ael.Use(ref.component("goal_prompts")) { purpose = "提示词" }
        ael.Use(ref.component("goal_storage")) { purpose = "goal ledger" }
        ael.Use(ref.component("goal_ui")) { purpose = "目标部件与工具行渲染" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
        ael.Use(ref.component("typebox")) { purpose = "工具入参 schema" }
        ael.Use(ref.component("ui")) { purpose = "通知与弹窗的终端出口" }
    ]
}


ael.Component("goal_audit") {
    parent = ref.component("goal")
    visibility = "internal"
    runtime = "同一个进程里的一次性子调用"
    title = "独立审计 goal_audit"
    statement = "goal_audit 用独立的提示词与资源加载复核代理声明的完成，只有审计通过目标才会被标记 complete。"
    description = "goal-auditor.ts 的 runGoalCompletionAuditor 读 .pi/goal-auditor.json（provider、model、thinkingLevel、auditTimeoutMs），解析阻塞项与裁决；goal-audit-flow.ts 的 createPendingAchievementSlot 是等待审计的槽。"
    uses = [
        ael.Use(ref.component("goal_core")) { purpose = "生命周期动词、记录与焦点" }
        ael.Use(ref.component("goal_storage")) { purpose = "goal ledger" }
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
    ]
}

ael.Component("goal_storage") {
    parent = ref.component("goal")
    visibility = "public"
    runtime = "同一个进程里的文件读写"
    title = "落盘与事件 ledger goal_storage"
    statement = "goal_storage 把目标记录写在 agent 目录的 goals/ 下，并把每次生命周期变化追加进 ledger，compaction 的 ledger 从这里重建状态。"
    description = "storage/goal-files.ts 按相对路径写记录；goal-ledger.ts 的 appendGoalEvent 是唯一写入口，readGoalLedger 经 lib/live-jsonl.ts 读活文件，reconstructGoalLedger 从事件重建记录。"
    uses = [
        ael.Use(ref.component("goal_core")) { purpose = "记录与事件的类型" }
        ael.Use(ref.component("lib_platform")) { purpose = "live-jsonl 与 agent 目录" }
        ael.Use(ref.component("node_runtime")) { purpose = "原子写与路径" }
    ]
    implements = [ref.interface("goal_ledger_format")]
}

ael.Component("goal_prompts") {
    parent = ref.component("goal")
    visibility = "internal"
    runtime = "同一个进程里的提示词常量"
    title = "提示词 goal_prompts"
    uses = [
        ael.Use(ref.component("goal_audit")) { purpose = "import 依赖" }
        ael.Use(ref.component("goal_core")) { purpose = "import 依赖" }
    ]
    statement = "prompts/goal-prompts.ts 集中放目标骨架、起草、暂停与审计的提示词文本，不依赖运行期状态。"
}

ael.Component("goal_ui") {
    parent = ref.component("goal")
    visibility = "internal"
    runtime = "同一个进程里的 pi-tui 部件"
    title = "目标部件 goal_ui"
    uses = [
        ael.Use(ref.component("goal_core")) { purpose = "import 依赖" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
    ]
    statement = "goal_ui 渲染目标焦点、进度与阻塞项的终端部件，并把用户的暂停、恢复、切换动作交回 goal_core。"
    consumes = [ref.interface("pi_extension_api")]
}

impl.Bind(ref.component("goal_core")) {
    owns = [
        impl.glob("extensions/goal/goal.ts", "扩展工厂")
        impl.glob("extensions/goal/goal-lifecycle.ts", "生命周期动词")
        impl.glob("extensions/goal/goal-continuation.ts", "自动续跑循环")
        impl.glob("extensions/goal/goal-core.ts", "状态标签与核心类型")
        impl.glob("extensions/goal/goal-record.ts", "记录与事件类型")
        impl.glob("extensions/goal/goal-draft.ts", "起草")
        impl.glob("extensions/goal/goal-policy.ts", "完成、中止、暂停的校验")
        impl.glob("extensions/goal/goal-pool.ts", "多目标的焦点")
        impl.glob("extensions/goal/goal-summary.ts", "摘要")
        impl.glob("extensions/goal/goal-compaction.ts", "给 compaction 的摘要")
    ]
}

impl.Bind(ref.component("goal_surface")) {
    owns = [
        impl.glob("extensions/goal/goal-commands.ts", "斜杠命令")
        impl.glob("extensions/goal/goal-tools.ts", "目标工具")
        impl.glob("extensions/goal/goal-tool-names.ts", "工具名常量")
        impl.glob("extensions/goal/goal-questionnaire.ts", "问卷")
        impl.glob("extensions/goal/questionnaire-layout.ts", "问卷布局")
        impl.glob("extensions/goal/goal-settings.ts", "审计设置的展示命令")
        impl.glob("extensions/goal/goal-accounting.ts", "用量记账")
        impl.glob("extensions/goal/goal-turn-usage.ts", "按回合用量")
    ]
}

impl.Bind(ref.component("goal_audit")) {
    owns = [
        impl.glob("extensions/goal/goal-auditor.ts", "独立审计")
        impl.glob("extensions/goal/goal-audit-flow.ts", "待确认槽")
    ]
}

impl.Bind(ref.component("goal_storage")) {
    owns = [
        impl.glob("extensions/goal/storage/**", "目标记录文件")
        impl.glob("extensions/goal/goal-ledger.ts", "事件 ledger")
    ]
}

impl.Bind(ref.component("goal_prompts")) {
    owns = [impl.glob("extensions/goal/prompts/**", "提示词")]
}

impl.Bind(ref.component("goal_ui")) {
    owns = [
        impl.glob("extensions/goal/ui.ts", "目标部件入口")
        impl.glob("extensions/goal/renderers.ts", "目标工具行的渲染")
        impl.glob("extensions/goal/widgets/**", "部件")
    ]
}

# ---------- 配置 ----------

ael.Config(ref.component("goal_audit"), "auditor_model") {
    set_at = "dynamic"
    title = "审计模型"
    statement = ".pi/goal-auditor.json 的 provider 与 model 指定审计用的模型，不填用默认。"
    description = "还有 thinkingLevel 与 auditTimeoutMs；/goal-auditor-settings 展示当前值。"
}

# ---------- 操作 ----------

ael.Operation(ref.component("goal_surface"), "create_goal") {
    title = "创建目标"
    statement = "createGoal 由 propose_goal_draft 工具或 /goal 命令发起，必要时先经 goal_questionnaire 向用户提问，再把记录写进 storage 并聚焦。"
    description = "goal-draft.ts 负责起草阶段的访谈；记录 id 由时间与随机部分拼成；创建后发 pi-goal-event 追加消息。"
    calls = [ref.component("goal_storage").operation("append_ledger_event"), ref.component("ui").operation("notify")]
    pre = ["没有同会话正在起草的另一份草稿"]
    post = ["一条 drafting 状态的记录落盘并成为会话焦点"]
    errors = {
        "draft_in_progress": "已有草稿在访谈：拒绝新建",
        "validation_failed": "目标文本不满足策略：返回具体原因",
    }
    writes = [ref.component("goal_core").state("goal_record"), ref.component("goal_core").state("focus")]
    preserves = [ref.invariant("system_prompt_is_session_static")]
    satisfies = [ref.requirement("goal_mode_keeps_going")]
}

ael.Operation(ref.component("goal_core"), "activate_goal") {
    title = "激活目标"
    statement = "update_goal 把起草完成的目标改成 active，之后每个回合结束都会自动续跑直到目标完成、暂停或被中止。"
    calls = [ref.component("goal_storage").operation("append_ledger_event"), ref.component("bus").operation("publish")]
    pre = ["记录存在且处于 drafting 或 paused"]
    post = ["[PI GOAL ACTIVE] 状态经 pi-goal-event 消息与总线发布"]
    errors = {
        "not_runnable": "记录已是 complete 或被中止：拒绝激活",
    }
    writes = [ref.component("goal_core").state("goal_record")]
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

ael.Operation(ref.component("goal_core"), "pause_goal") {
    title = "暂停目标"
    statement = "pause_goal 由用户或代理调用：代理只能在缺少决策、被阻塞或目标可能过时时暂停，并要附原因。"
    description = "validatePauseGoal 校验暂停理由；buildPausedByAgentGoal 生成代理暂停时的记录。"
    calls = [ref.component("goal_storage").operation("append_ledger_event"), ref.component("bus").operation("publish")]
    pre = ["目标处于 active"]
    post = ["记录改为 paused，续跑循环停止"]
    errors = {
        "invalid_pause_reason": "代理给出的理由不在允许范围内：拒绝",
    }
    writes = [ref.component("goal_core").state("goal_record")]
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

ael.Operation(ref.component("goal_core"), "resume_goal") {
    title = "恢复目标"
    statement = "resume_goal 把 paused 的目标改回 active 并重新武装续跑循环。"
    calls = [ref.component("goal_storage").operation("append_ledger_event"), ref.component("goal_core").operation("dispatch_continuation")]
    pre = ["目标处于 paused"]
    post = ["记录改为 active，下一轮续跑已排程"]
    writes = [ref.component("goal_core").state("goal_record")]
}

ael.Operation(ref.component("goal_core"), "complete") {
    title = "声明完成"
    statement = "update_goal 把目标标成 complete 之前先挂进待确认槽，由 goal_audit 跑独立审计，通过才落盘。"
    description = "validateGoalCompletion 校验证据；审计拒绝时目标停在原状态并收到拒绝理由。"
    calls = [ref.component("goal_audit").operation("run_completion_audit"), ref.component("goal_storage").operation("append_ledger_event"), ref.component("bus").operation("publish")]
    pre = ["目标处于 active"]
    post = ["审计通过则记录为 complete 并发出 [PI GOAL COMPLETE]；否则保持原状态并附拒绝理由"]
    errors = {
        "audit_rejected": "审计给出阻塞项：目标不变，阻塞项以 pi-goal-event 通告",
        "audit_unavailable": "审计模型不可用：目标停在待确认槽，不标 complete",
    }
    writes = [ref.component("goal_core").state("goal_record"), ref.component("goal_audit").state("pending_achievement")]
    preserves = [ref.invariant("goal_completion_is_audited")]
}

ael.Operation(ref.component("goal_core"), "abort_or_clear") {
    title = "中止或清空目标"
    statement = "abort_goal、/goal abort 与 /goal clear 把目标标为 aborted 并清掉焦点，记录不再参与续跑。"
    description = "validateGoalAbort 校验中止理由；ledger 里留下 goal_aborted 事件。"
    calls = [ref.component("goal_storage").operation("append_ledger_event"), ref.component("bus").operation("publish")]
    post = ["焦点清空，[PI GOAL ABORTED] 通告发出"]
    errors = {
        "invalid_abort_reason": "理由不满足策略：拒绝",
    }
    writes = [ref.component("goal_core").state("goal_record"), ref.component("goal_core").state("focus")]
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

ael.Operation(ref.component("goal_core"), "dispatch_continuation") {
    title = "自动续跑"
    statement = "createContinuationLoop 在会话空闲且没有待处理消息时发下一条续跑消息，否则每 50 ms 再探一次。"
    description = "agent_before_settle 时武装定时器；焦点目标不是 runnable 状态就不派发；POST_STOP_ALLOWED_TOOLS 之外的调用在停止后不再放行。"
    calls = [ref.component("bus").operation("publish")]
    pre = ["焦点目标处于 active", "会话空闲且 steering / followUp 队列为空"]
    post = ["一条续跑消息进入会话，或定时器留在 armed 等下一回合结束"]
    errors = {
        "no_runnable_goal": "焦点目标已暂停或完成：循环解除武装",
    }
    writes = [ref.component("goal_core").state("continuation")]
    preserves = [ref.invariant("system_prompt_is_session_static")]
    satisfies = [ref.requirement("goal_mode_keeps_going")]
}

ael.Operation(ref.component("goal_core"), "announce") {
    title = "宣告目标状态"
    statement = "目标在 active、paused、complete、aborted 之间变化时，发一条 pi-goal-event 追加消息并更新总线。"
    description = "状态只能以追加消息进入模型上下文，system prompt 里的目标骨架在会话内不变。"
    calls = [ref.component("bus").operation("publish")]
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

ael.Operation(ref.component("goal_core"), "build_compaction_summary") {
    title = "给 compaction 的目标摘要"
    statement = "buildCompactionSummary 把焦点目标与最近事件整理成 compaction 摘要能直接带的文本。"
    description = "compaction 的 ledger 子模块直接 import 这里的函数与 goal-core 的 statusLabel。"
    calls = [ref.component("goal_storage").operation("read_ledger")]
}

ael.Operation(ref.component("goal_audit"), "run_completion_audit") {
    title = "独立审计完成声明"
    statement = "runGoalCompletionAuditor 用独立的提示词、独立的资源加载与单独的模型复核目标是否真的完成，给出通过或阻塞项。"
    description = "createPendingAchievementSlot 让声明在审计期间有一个可追踪的槽；审计结果追加进 ledger，latestAuditorResultForGoal 供后续查询。"
    calls = [ref.component("goal_storage").operation("append_ledger_event")]
    pre = ["有一个待确认的完成声明", "审计模型可用或配置了默认值"]
    post = ["审计结果写进 ledger，槽被接受或拒绝"]
    errors = {
        "audit_timeout": "超过 auditTimeoutMs：按不可用处理，目标不标 complete",
        "blockers_found": "解析出阻塞项：拒绝并返回阻塞项列表",
    }
    effects = { has = ["blocking"], forbids = [] }
    writes = [ref.component("goal_audit").state("pending_achievement")]
    preserves = [ref.invariant("goal_completion_is_audited")]
}

ael.Operation(ref.component("goal_storage"), "append_ledger_event") {
    interface = ref.interface("goal_ledger_format")
    title = "追加 ledger 事件"
    statement = "appendGoalEvent 是 goal ledger 的唯一写入口，每条事件带 goal id、事件类型与时间戳，只追加不改。"
    description = "事件类型有 checkpoint、stale、drafting、active、paused、complete、aborted、resync。"
    pre = ["记录文件目录存在"]
    post = ["一条新事件出现在 ledger 末尾"]
    effects = { has = ["io"], forbids = [] }
    errors = {
        "write_failed": "追加失败：异常上抛，调用方决定是否重试",
    }
    writes = [ref.component("goal_storage").state("goal_ledger")]
    preserves = [ref.invariant("user_data_stays_readable")]
}

ael.Operation(ref.component("goal_storage"), "read_ledger") {
    interface = ref.interface("goal_ledger_format")
    title = "读 ledger"
    statement = "readGoalLedger 经 lib/live-jsonl.ts 读活文件，reconstructGoalLedger 在记录损坏时从事件重建。"
    description = "compaction 的 ledger 与 goal-auditor 都从这里取最新事件。"
    reads = [ref.component("goal_storage").state("goal_ledger"), ref.component("goal_core").state("goal_record")]
}

ael.Operation(ref.component("goal_surface"), "run_goal_command") {
    title = "运行 /goal 命令"
    statement = "/goal 的子命令由 goal-commands.ts 解析后调用 goal_core 的生命周期动词，把结果以通知或目标部件回给用户。"
    calls = [
        ref.component("goal_core").operation("activate_goal"), ref.component("goal_core").operation("pause_goal"), ref.component("goal_core").operation("resume_goal"), ref.component("goal_core").operation("abort_or_clear"),
        ref.component("goal_surface").operation("create_goal"),
    ]
    pre = ["子命令与参数可解析"]
    post = ["目标状态变化，或一条说明用法的通知"]
    errors = {
        "unknown_subcommand": "未知子命令：返回用法",
        "no_goal": "没有目标可操作：说明并返回",
    }
    effects = { has = ["io"], forbids = [] }
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

ael.Operation(ref.component("goal_surface"), "register_goal_tools") {
    title = "注册目标工具"
    statement = "goal-tools.ts 注册 propose_goal_draft 等目标工具，工具体只做参数解析并调用生命周期动词；工具集在会话内恒定。"
    calls = [ref.component("goal_core").operation("dispatch_continuation"), ref.component("goal_core").operation("complete")]
    post = ["目标工具可用，渲染由 goal_ui 的 renderers 负责"]
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

ael.Operation(ref.component("goal_surface"), "ask_questionnaire") {
    title = "起草访谈"
    statement = "起草目标时 goal-questionnaire.ts 向用户提问并据答案补全目标文本，布局由 questionnaire-layout.ts 负责。"
    calls = [ref.component("goal_ui").operation("render_goal_widgets")]
    pre = ["目标处于 drafting"]
    post = ["补全后的目标文本，或用户放弃"]
    effects = { has = ["blocking"], forbids = [] }
}

ael.Operation(ref.component("goal_surface"), "report_turn_usage") {
    title = "记用量"
    statement = "goal-turn-usage.ts 按回合累计用量，goal-accounting.ts 把它记到当前目标上，供完成审计与成本报告使用。"
    calls = [ref.component("goal_core").operation("announce")]
    reads = [ref.component("goal_core").state("goal_record")]
    writes = [ref.component("goal_surface").state("turn_usage")]
}

ael.Operation(ref.component("goal_ui"), "render_goal_widgets") {
    title = "渲染目标部件"
    statement = "ui.ts 是 goal 部件的入口，widgets/** 把目标状态渲染成终端里的目标卡片、问卷布局与状态行，renderers.ts 渲染目标工具的工具行。"
    post = ["终端里的一帧目标部件，或没有 TUI 时的纯文本"]
    effects = { has = ["io"], forbids = [] }
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

# ---------- 状态 ----------

ael.State(ref.component("goal_surface"), "turn_usage") {
    form = "store"
    persistence = "memory"
    access = "owner_only"
    concurrency = "single_owner"
    title = "按回合用量"
    statement = "每个回合的输入、输出与缓存用量按目标累计，目标完成后进入完成审计与成本报告。"
    description = "会话结束时随目标记录一起落盘，不改写既有记录。"
    preserves = [ref.invariant("user_data_stays_readable")]
}

ael.State(ref.component("goal_core"), "goal_record") {
    form = "store"
    persistence = "disk"
    access = "shared_write"
    concurrency = "mutex"
    consistency = "一次只写一条记录；状态变化先追加 ledger 事件再改记录"
    phases = ["drafting", "active", "paused", "complete"]
    transitions = [
        ael.Transition {
            from = "drafting"
            to = "active"
            via = [ref.component("goal_core").operation("activate_goal"), ref.component("goal_core").operation("resume_goal")]
            condition = "起草完成且通过 validateNoDraftingPhase"
        }
        ael.Transition {
            from = "active"
            to = "paused"
            via = [ref.component("goal_core").operation("pause_goal")]
            condition = "用户暂停，或代理因缺少决策、被阻塞而请求暂停"
        }
        ael.Transition {
            from = "paused"
            to = "active"
            via = [ref.component("goal_core").operation("resume_goal")]
            condition = "用户恢复"
        }
        ael.Transition {
            from = "active"
            to = "complete"
            via = [ref.component("goal_core").operation("complete")]
            condition = "代理声明完成且独立审计通过"
        }
        ael.Transition {
            from = "active"
            to = "active"
            via = [ref.component("goal_core").operation("abort_or_clear")]
            condition = "中止：记录被标为 aborted 并清掉焦点，aborted 是事件而不是状态"
        }
    ]
    title = "目标记录"
    statement = "GoalStatus 只有 drafting、active、paused、complete 四种；aborted 是 ledger 里的事件，中止后记录不再参与续跑。"
    description = "记录保存在 agent 目录的 goals/ 下，按相对路径定位；usage 字段随回合累计。"
    preserves = [ref.invariant("system_prompt_is_session_static"), ref.invariant("goal_completion_is_audited")]
}

ael.State(ref.component("goal_core"), "focus") {
    form = "store"
    persistence = "memory"
    access = "shared_write"
    concurrency = "single_owner"
    title = "会话焦点"
    statement = "每个会话只有一个焦点目标；goal-pool.ts 的 resolveSessionFocus 在多目标时按会话条目恢复焦点。"
    description = "焦点变化以 pi-goal-event 通告，其他未完成目标以摘要形式附在通告里。"
}

ael.State(ref.component("goal_core"), "continuation") {
    form = "model"
    persistence = "memory"
    access = "owner_only"
    concurrency = "single_owner"
    phases = ["disarmed", "armed", "dispatched"]
    transitions = [
        ael.Transition {
            from = "disarmed"
            to = "armed"
            via = [ref.component("goal_core").operation("dispatch_continuation")]
            condition = "回合结束且焦点目标处于 active"
        }
        ael.Transition {
            from = "armed"
            to = "dispatched"
            via = [ref.component("goal_core").operation("dispatch_continuation")]
            condition = "会话空闲且没有待处理消息"
        }
        ael.Transition {
            from = "armed"
            to = "disarmed"
            via = [ref.component("goal_core").operation("pause_goal"), ref.component("goal_core").operation("abort_or_clear"), ref.component("goal_core").operation("complete")]
            condition = "目标不再 runnable"
        }
    ]
    title = "续跑循环"
    statement = "续跑循环只有一个定时器，空闲即派发、忙碌即重探，目标不可运行时解除武装。"
}

ael.State(ref.component("goal_audit"), "pending_achievement") {
    form = "store"
    persistence = "memory"
    access = "shared_write"
    concurrency = "single_owner"
    phases = ["pending", "accepted", "rejected"]
    transitions = [
        ael.Transition {
            from = "pending"
            to = "accepted"
            via = [ref.component("goal_audit").operation("run_completion_audit")]
            condition = "审计没有阻塞项"
        }
        ael.Transition {
            from = "pending"
            to = "rejected"
            via = [ref.component("goal_audit").operation("run_completion_audit")]
            condition = "审计给出阻塞项或超时"
        }
    ]
    title = "待确认的完成声明"
    statement = "代理声明完成后，声明先挂在待确认槽里，审计结果决定它被接受还是打回。"
    preserves = [ref.invariant("goal_completion_is_audited")]
}

ael.State(ref.component("goal_storage"), "goal_ledger") {
    form = "log"
    persistence = "disk"
    access = "shared_read"
    concurrency = "append_only"
    consistency = "只追加；读取方按 goal id 与事件类型筛选，记录损坏时从事件重建"
    title = "goal ledger"
    statement = "goal ledger 是目标生命周期的事件日志，appendGoalEvent 是唯一写入口，compaction 的 ledger 与审计都读它。"
    description = "经 lib/live-jsonl.ts 以活文件方式读取；latestEventsForGoal 取某个目标的最新事件。"
    preserves = [ref.invariant("user_data_stays_readable")]
}

# ---------- 流程 ----------

ael.Flow("goal_complete_audit_flow") {
    mode = "pipeline"
    trigger = ref.component("goal_surface").operation("create_goal")
    title = "目标从起草到完成"
    statement = "目标经问卷起草、激活、自动续跑，代理声明完成时交独立审计，通过才落盘为 complete。"
    steps = [
        ael.Step(ref.component("goal_surface").operation("create_goal")) {
            action = "propose_goal_draft 或 /goal 发起，必要时先经 goal_questionnaire 向用户提问，记录以 drafting 落盘并聚焦。"
        }
        ael.Step(ref.component("goal_core").operation("activate_goal")) {
            action = "起草完成即激活，发出 [PI GOAL ACTIVE] 追加消息。"
        }
        ael.Step(ref.component("goal_core").operation("dispatch_continuation")) {
            action = "每个回合结束后，会话空闲且没有待处理消息就派发下一条续跑消息。"
        }
        ael.Step(ref.component("goal_core").operation("complete")) {
            action = "代理声明完成，先挂进待确认槽。"
        }
        ael.Step(ref.component("goal_audit").operation("run_completion_audit")) {
            action = "独立模型复核证据；通过则 complete，否则打回并附阻塞项。"
            on_error = ref.component("goal_core").operation("pause_goal")
        }
        ael.Step(ref.component("goal_storage").operation("append_ledger_event")) {
            action = "每一步都追加一条 ledger 事件，compaction 的 ledger 从这里重建。"
        }
    ]
    satisfies = [ref.requirement("goal_mode_keeps_going")]
    preserves = [ref.invariant("goal_completion_is_audited"), ref.invariant("system_prompt_is_session_static")]
}

ael.Flow("auto_continue_until_settled") {
    mode = "loop"
    trigger = ref.component("goal_core").operation("dispatch_continuation")
    watches = [ref.component("goal_core").state("continuation"), ref.component("goal_core").state("goal_record")]
    title = "回合结束后的自动续跑"
    statement = "每次 agent_before_settle 武装续跑定时器，探测到会话空闲且没有待处理消息就派发；目标不再 runnable 时解除武装。"
    steps = [
        ael.Step(ref.component("goal_core").operation("dispatch_continuation")) {
            action = "每 50 ms 探测一次 isIdle 与 hasPendingMessages，两者都满足才派发。"
        }
        ael.Step(ref.component("goal_core").operation("announce")) {
            action = "状态变化以 pi-goal-event 追加消息进入模型上下文，system prompt 不动。"
        }
    ]
    preserves = [ref.invariant("system_prompt_is_session_static")]
}
