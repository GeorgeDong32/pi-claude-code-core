import ael
import ael.impl
import ael.ref

# ---------- 父组件：compaction ----------

ael.Component("compaction") {
    satisfies = [ref.requirement("compaction_ledger_survives_summary"), ref.requirement("smart_compaction_without_blocking")]
    title = "Smart Compaction compaction"
    statement = "extensions/compaction 在 turn 边界预先算好一次上下文压缩，等阈值到了直接应用，并让一份 ledger 随摘要保留。"
    description = "三个子模块：控制器（阶段机、裁决、预计算、提议、对账、指标）、ledger（goal / flow / 后台任务 / 文件活动的 directive 渲染与自检）、signals（识别长任务会话与 rex-flow 会话以调权重）。ledger 读 goal 的记录与事件，这是被明示允许的跨模块边。"
    implements = [ref.interface("pi_extension_api")]
    forbids = [
        ael.Forbid(ref.component("modes")) { per = [ref.decision("modules_couple_through_the_bus")] }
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

ael.Component("compaction_controller") {
    parent = ref.component("compaction")
    visibility = "public"
    runtime = "pi 进程内的扩展工厂，在 turn 边界工作"
    title = "控制器 compaction_controller"
    statement = "控制器用一台阶段机决定何时预计算摘要、何时提议压缩以及每种结局如何记账，失败一律回退到宿主的原生压缩。"
    description = "index.ts 监听 session_start、session_tree、turn_end、agent_before_settle、session_before_compact、session_compact、session_compact_failed；state.ts 的 SessionRuntime 保存阶段机与候选快照；policy.ts 的 evaluate 是纯函数裁决；preparation.ts 与 cutpoint.ts 估算 token 与切点；summarizer.ts 经 pi-ai/compat 调摘要模型；validate.ts 是 V1–V10 的前置校验；apply.ts 带对账 nonce 发出 draft；fallback.ts 决定回退动作；metrics.ts 写 cc-core-compaction-metrics 条目；settings.ts 与 host-settings.ts 读 pi 的 settings.json 与默认值。"
    uses = [
        ael.Use(ref.component("compaction_ledger")) { purpose = "import 依赖" }
        ael.Use(ref.component("compaction_signals")) { purpose = "import 依赖" }
        ael.Use(ref.component("compaction_summarizer")) { purpose = "预计算时调摘要模型折叠窗口" }
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
    ]
    consumes = [ref.interface("settings_json")]
    consumes = [ref.interface("pi_extension_api")]
}

ael.Component("compaction_ledger") {
    parent = ref.component("compaction")
    visibility = "internal"
    runtime = "同一个进程里的纯函数"
    title = "ledger compaction_ledger"
    statement = "ledger 把 goal 与 flow 的 directive、后台任务状态与文件活动渲染成一份带叙述头的台账，随摘要保留，超限按级降级。"
    description = "assemble.ts 的 assembleLedger 产出 ledger 并给出 degradation 统计，selfCheckFailure 报告缺了什么；directives.ts 的 renderDirectives 区分 standing 与 flow-dispatch 两类 directive 并夹到上限；goal.ts 经 goal_compaction 的摘要取目标状态；rex-flow.ts 的 observeSession / buildFlowLedger 从会话识别 rex-flow 的派单与哨兵；bg.ts 写后台任务段；files.ts 与 verification.ts 扫文件活动。"
    uses = [
        ael.Use(ref.component("compaction_controller")) { purpose = "import 依赖" }
        ael.Use(ref.component("goal_core")) { purpose = "生命周期动词、记录与焦点" }
        ael.Use(ref.component("goal_storage")) { purpose = "goal ledger" }
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
    ]
}

ael.Component("compaction_signals") {
    parent = ref.component("compaction")
    visibility = "public"
    runtime = "同一个进程里的纯函数"
    title = "会话信号 compaction_signals"
    statement = "signals 识别长任务会话与 rex-flow 会话，给裁决提供 bestBoundarySignal 与权重，让压缩落在回合边界而不是工具调用中间。"
    description = "generic.ts 是通用信号与 safeSignalWeight；long-task.ts 与 rex-flow.ts 按会话条目识别形态。scripts 的回放脚本直接 import 这里的函数。"
    uses = [
        ael.Use(ref.component("compaction_controller")) { purpose = "import 依赖" }
    ]
    uses = [ael.Use(ref.component("compaction_controller")) { purpose = "信号与裁决的类型" }]
}

ael.Component("compaction_summarizer") {
    parent = ref.component("compaction")
    visibility = "internal"
    runtime = "同一个进程里的摘要模型调用"
    title = "摘要器 compaction_summarizer"
    statement = "摘要器调一次摘要模型把窗口折叠成摘要，并读宿主的压缩设置（保留 recent、预留 token、摘要模型）。"
    description = "summarizer.ts 的 runSummarizer 包起 streamFn，collapseSubCalls 先折叠子调用；resolveSummaryModel 在配置的模型不可用时回退；host-settings.ts 的 hostSettingsManager 带缓存地读 pi 的设置。"
    uses = [
        ael.Use(ref.component("compaction_controller")) { purpose = "import 依赖" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
    ]
}

impl.Bind(ref.component("compaction_controller")) {
    owns = [
        impl.glob("extensions/compaction/index.ts", "扩展工厂与事件接线")
        impl.glob("extensions/compaction/state.ts", "SessionRuntime 阶段机")
        impl.glob("extensions/compaction/policy.ts", "纯函数裁决")
        impl.glob("extensions/compaction/types.ts", "阶段、事件与指标类型")
        impl.glob("extensions/compaction/settings.ts", "默认设置与合并")
        impl.glob("extensions/compaction/preparation.ts", "会话投影与准备")
        impl.glob("extensions/compaction/cutpoint.ts", "token 估算与切点")
        impl.glob("extensions/compaction/validate.ts", "V1–V10 前置校验")
        impl.glob("extensions/compaction/apply.ts", "带对账 nonce 的 draft")
        impl.glob("extensions/compaction/fallback.ts", "回退动作")
        impl.glob("extensions/compaction/metrics.ts", "指标条目")
    ]
}

impl.Bind(ref.component("compaction_summarizer")) {
    owns = [
        impl.glob("extensions/compaction/summarizer.ts", "摘要模型调用")
        impl.glob("extensions/compaction/host-settings.ts", "宿主压缩设置")
    ]
}

impl.Bind(ref.component("compaction_ledger")) {
    owns = [impl.glob("extensions/compaction/ledger/**", "ledger 渲染、自检与各来源的 directive")]
}

impl.Bind(ref.component("compaction_signals")) {
    owns = [impl.glob("extensions/compaction/signals/**", "会话形态信号")]
}

# ---------- 配置 ----------

ael.Config(ref.component("compaction_controller"), "mode") {
    set_at = "boot"
    values = ["off", "shadow", "on"]
    default = "on"
    title = "压缩控制器模式"
    statement = "mode 为 off 时不预计算也不提议，shadow 时只预计算与记账、不提议，on 时全开。"
    description = "来自 pi 的 settings.json 或 compaction 自己的设置文件；默认 on。"
}

ael.Config(ref.component("compaction_controller"), "summary_model") {
    set_at = "boot"
    title = "摘要模型"
    statement = "summaryModel 指定预计算用的摘要模型，为空时不走预计算，只记指标并等宿主原生压缩。"
    description = "summaryThinking 与 summaryMaxTokens 控制摘要调用的思考与长度。"
}

# ---------- 操作：控制器 ----------

ael.Operation(ref.component("compaction_controller"), "on_boundary") {
    interface = ref.interface("pi_extension_api")
    title = "turn 边界裁决"
    statement = "每个 turn_end 与 agent_before_settle 边界 SessionRuntime 调一次纯函数 evaluate，决定开始预计算、提议压缩、继续等还是放弃。"
    description = "裁决输入是当前阶段、上下文比例 P、可行性窗口与冷却计数；输出是阶段迁移与一个动作：none、start-computing、propose 或 mark-infeasible。"
    pre = ["会话有持久目录，否则整个控制器不启用"]
    post = ["阶段机处在 idle、computing、ready、proposed、refused 或 infeasible-window 之一"]
    errors = {
        "infeasible": "剩余窗口放不下一次压缩：记 infeasible-window 并 mark-infeasible",
    }
    reads = [ref.component("compaction_controller").state("controller")]
    writes = [ref.component("compaction_controller").state("controller")]
    when = [ael.ConfigGate { config = ref.component("compaction_controller").config("mode"), any_of = ["shadow", "on"] }]
    preserves = [ref.invariant("context_budgets_hold")]
    satisfies = [ref.requirement("smart_compaction_without_blocking")]
    calls = [ref.component("compaction_signals").operation("observe_signals"), ref.component("compaction_controller").operation("precompute")]

}

ael.Operation(ref.component("compaction_controller"), "precompute") {
    title = "预计算压缩"
    statement = "裁决通过就用摘要模型算一份候选压缩，算完进入 ready 等阈值到来。"
    description = "summarizer 经 pi-ai/compat 调用摘要模型；compute-ok 时核对快照 generation 仍是当前这一代；失败按 fallbackDeadlineMs 内重试，耗尽记 refused 并进入冷却。"
    pre = ["mode 为 shadow 或 on，summaryModel 非空", "阶段为 idle 且冷却与间隔计数都已归零"]
    post = ["候选摘要与 ledger 就绪（ready），或 refused 并写 fallback-start / fallback-end 指标"]
    errors = {
        "compute_failed": "摘要模型失败或超时：重试耗尽后记 refused，回退到宿主原生压缩",
        "stale_generation": "算完时会话已换代：丢弃这份候选",
    }
    effects = { has = ["blocking"], forbids = [] }
    writes = [ref.component("compaction_controller").state("controller"), ref.component("compaction_controller").state("proposal")]
    when = [ael.ConfigGate { config = ref.component("compaction_controller").config("mode"), any_of = ["shadow", "on"] }]
    preserves = [ref.invariant("compaction_never_blocks_turn"), ref.invariant("context_budgets_hold")]
    calls = [ref.component("compaction_summarizer").operation("summarize_window"), ref.component("compaction_ledger").operation("render_ledger"), ref.component("compaction_controller").operation("validate_proposal"), ref.component("compaction_controller").operation("write_metrics")]

}

ael.Operation(ref.component("compaction_controller"), "propose") {
    title = "提议压缩"
    statement = "上下文到了 applyRatio 且处于应用点时，带上 V1–V10 校验通过的 draft 与对账 nonce 提议一次压缩。"
    description = "apply.ts 的 draft 里带 nonce；pi 的 entry_appended 对扩展不可见，所以应用后只能靠 nonce 扫描确认压缩是否真的发生。V10 是避让不丢弃：窗口不够时宁可等下一个边界。"
    calls = [ref.component("compaction_ledger").operation("render_ledger"), ref.component("compaction_controller").operation("validate_proposal")]
    pre = ["阶段为 ready", "isApplyPoint 为真"]
    post = ["阶段为 proposed，等待宿主提交或 reconcile-committed"]
    errors = {
        "validation_failed": "V1–V10 任一不满足：不提议，记 discarded 并带原因",
    }
    effects = { has = ["io"], forbids = [] }
    writes = [ref.component("compaction_controller").state("controller"), ref.component("compaction_controller").state("proposal")]
    when = [ael.ConfigGate { config = ref.component("compaction_controller").config("mode"), any_of = ["on"] }]
    preserves = [ref.invariant("compaction_ledger_survives_apply")]
}

ael.Operation(ref.component("compaction_controller"), "reconcile") {
    title = "对账提议的结局"
    statement = "提议之后核对压缩是否真的提交：提交了记 applied，被别的路径抢先记 served，被丢弃记 discarded，三者都回到 idle。"
    description = "reconcile-committed 时写 reconcile 指标并通知前后状态；reconcile-lost 带原因回 idle；session_before_compact 与 session_compact 事件驱动这段。"
    calls = [ref.component("compaction_controller").operation("write_metrics")]
    pre = ["阶段为 proposed"]
    post = ["阶段回到 idle，lastOutcome 记下 applied、served 或 discarded"]
    errors = {
        "reconcile_lost": "宿主以别的方式压缩了或会话换代：记 discarded 并带原因",
    }
    writes = [ref.component("compaction_controller").state("controller")]
    preserves = [ref.invariant("compaction_ledger_survives_apply")]
}

ael.Operation(ref.component("compaction_controller"), "validate_proposal") {
    title = "V1–V10 前置校验"
    statement = "validate.ts 在提议前检查候选摘要的叙述长度、前缀保留、切点合法与窗口可行，任一不过就不提议。"
    description = "minNarrativeChars 与 minPrefixChars 是阈值；V10 避让不丢弃。"
    post = ["通过或带编号的失败原因"]
    errors = {
        "v_check_failed": "第 n 项校验不过：提议作废，原因进指标",
    }
    calls = [ref.component("compaction_controller").operation("cut_fallback")]
}

ael.Operation(ref.component("compaction_controller"), "refuse_candidate") {
    title = "候选作废"
    statement = "预计算或校验失败时把候选记为 refused 并写明原因，进入 refused 冷却；回合照常继续，下一次到比例再算。"
    calls = [ref.component("compaction_controller").operation("write_metrics")]
    writes = [ref.component("compaction_controller").state("proposal"), ref.component("compaction_controller").state("controller")]
    preserves = [ref.invariant("compaction_never_blocks_turn")]
}

ael.Operation(ref.component("compaction_controller"), "cut_fallback") {
    title = "回退到原生压缩"
    statement = "候选不满足校验或摘要模型失败时，fallback.ts 决定回退动作：让宿主走原生压缩，并记 fallback-start / fallback-end 指标。"
    description = "回退不是错误路径而是常态之一；smart compaction 只在能做得更好时接管。"
    calls = [ref.component("compaction_controller").operation("write_metrics")]
    preserves = [ref.invariant("compaction_never_blocks_turn")]
}

ael.Operation(ref.component("compaction_controller"), "write_metrics") {
    title = "写压缩指标"
    statement = "每个周期终态写一条 cc-core-compaction-metrics 条目：applied、served、discarded、refused、fellthrough 或 infeasible，带比例、耗时与 ledger 自检细节。"
    description = "自 2026-12-09 起这是唯一的压缩日志；拒绝与降级行带 missing、missingTotal、ledgerChars 与 degradationLevel。scripts/compaction-metrics.mjs 汇总这些条目。"
    effects = { has = ["io"], forbids = [] }
    writes = [ref.component("compaction_controller").state("metrics")]
    preserves = [ref.invariant("ledger_self_check_only_rendered")]
}

ael.Operation(ref.component("compaction_controller"), "reset_on_session_tree") {
    title = "会话分支切换时重置"
    statement = "session_tree 事件意味着会话换代：丢弃候选、清掉 proposalId，阶段回到 idle，指标按新分支重新累计。"
    writes = [ref.component("compaction_controller").state("controller"), ref.component("compaction_controller").state("proposal")]
}

# ---------- 操作：ledger ----------

ael.Operation(ref.component("compaction_ledger"), "render_ledger") {
    title = "渲染 ledger"
    statement = "assembleLedger 把 goal 与 flow 的 directive、后台任务段、文件活动与开放事项合进一份 <cc-core-ledger v=\"1\"> 块，随摘要一起保留。"
    description = "renderDirectives 区分 standing 与 flow-dispatch 两类 directive；超过 COMPACTION_LEDGER_MAX 时按六级降级阶梯折叠、只留指针；ledger 与 narration 一起受 keepSlackTokens 约束。"
    calls = [
        ref.component("goal_core").operation("build_compaction_summary"), ref.component("compaction_ledger").operation("build_flow_ledger"),
        ref.component("compaction_ledger").operation("bg_section"), ref.component("compaction_ledger").operation("self_check"),
    ]
    pre = ["压缩设置与当前会话投影可用"]
    post = ["ledger 行与 degradation 统计：tierADegraded、directivesCollapsed、directivesPointerOnly、openOverflow"]
    errors = {
        "cap_overflow": "超过 12 000 字符：按阶梯降级而不是拒绝",
    }
    preserves = [ref.invariant("context_budgets_hold"), ref.invariant("compaction_ledger_survives_apply")]
}

ael.Operation(ref.component("compaction_ledger"), "self_check") {
    title = "自检 ledger"
    statement = "selfCheckFailure 只核对已渲染的 directive 是否都还在 ledger 块里，缺了就报 missing 与 degradationLevel。"
    description = "LED-08：cap overflow 的结果是降级而不是拒绝；行数上限截断后 kept 之外的 directive 不计入自检。"
    calls = [ref.component("compaction_controller").operation("write_metrics")]
    post = ["ok，或 missing（最多 20 条）、missingTotal、ledgerChars 与 degradationLevel"]
    preserves = [ref.invariant("ledger_self_check_only_rendered")]
}

ael.Operation(ref.component("compaction_ledger"), "build_flow_ledger") {
    title = "识别 rex-flow 的派单与哨兵"
    statement = "observeSession 与 buildFlowLedger 从会话消息里识别 rex-flow 的派单头、FLOW-REPORT 哨兵与 previousLedgerRunIds，把它们渲染成 flow-dispatch 类 directive。"
    description = "directives.ts 的 isFlowDispatch 按文本形状判断；flow 类 directive 单独计数，不挤占 standing 的位置。"
}

ael.Operation(ref.component("compaction_ledger"), "bg_section") {
    title = "后台任务段"
    statement = "bg.ts 的 bgSection 把仍在运行或刚结束的后台任务写进 ledger，让压缩后的模型知道有哪些任务可以 TaskOutput。"
}

ael.Operation(ref.component("compaction_ledger"), "scan_file_activity") {
    title = "扫文件活动"
    statement = "verification.ts 的 scanVerification 与 scanFileActivity 找出最近的验证证据与被改动的文件，files.ts 把它们渲染成一行。"
    calls = [ref.component("lib_contracts").operation("load_settings")]
}

# ---------- 操作：signals ----------

ael.Operation(ref.component("compaction_signals"), "observe_signals") {
    title = "观察会话信号"
    statement = "每个边界由 signals 算出最佳切点信号与权重：长任务会话倾向在工具调用之间切，rex-flow 会话倾向在派单之间切。"
    description = "bestBoundarySignal 是纯函数；safeSignalWeight 在权重非法时回默认值。"
    writes = [ref.component("compaction_signals").state("session_shape")]
}

ael.Operation(ref.component("compaction_summarizer"), "summarize_window") {
    title = "折叠窗口"
    statement = "runSummarizer 用摘要模型把窗口折叠成摘要，collapseSubCalls 先把子代理调用折叠成一行，streamFn 包装保证流式输出被完整收集。"
    description = "摘要模型由 resolve_summary_model 决定；调用失败或输出为空时抛错，由控制器回退到宿主原生压缩。"
    calls = [ref.component("compaction_summarizer").operation("resolve_summary_model")]
    pre = ["窗口里的消息已经按 cutpoint 切好", "摘要模型可用"]
    post = ["一份带 usage 的摘要文本"]
    errors = {
        "empty_summary": "摘要输出为空：抛错，控制器回退",
        "model_failed": "摘要模型调用失败：抛错并写 fallback 指标",
    }
    effects = { has = ["io", "blocking", "allocates"], forbids = [] }
    preserves = [ref.invariant("compaction_never_blocks_turn")]
}

ael.Operation(ref.component("compaction_summarizer"), "resolve_summary_model") {
    title = "决定摘要模型"
    statement = "resolveSummaryModel 在配置的模型不可用时按顺序回退：配置值、宿主设置的摘要模型、当前模型。"
    calls = [ref.component("compaction_summarizer").operation("read_host_settings")]
    description = "优先级是 compaction 配置里的 summary_model、宿主设置的摘要模型、当前模型。"
    post = ["一个 registry 里存在的模型 id"]
}

ael.Operation(ref.component("compaction_summarizer"), "read_host_settings") {
    title = "读宿主压缩设置"
    statement = "hostSettingsManager 带缓存地读 pi 的 compaction 设置：reserveTokens、keepRecentTokens 与摘要模型，设置文件一变缓存失效。"
    effects = { has = ["io"], forbids = [] }
    preserves = [ref.invariant("user_data_stays_readable")]
}

# ---------- 状态 ----------

ael.State(ref.component("compaction_controller"), "controller") {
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
            via = [ref.component("compaction_controller").operation("on_boundary")]
            condition = "边界时上下文已到 precomputeRatio，冷却与间隔计数归零，窗口可行"
        }
        ael.Transition {
            from = "computing"
            to = "ready"
            via = [ref.component("compaction_controller").operation("precompute")]
            condition = "摘要模型算完且 generation 仍是当前这一代"
        }
        ael.Transition {
            from = "computing"
            to = "refused"
            via = [ref.component("compaction_controller").operation("precompute")]
            condition = "重试耗尽仍算不出，记 refused 并进入冷却"
        }
        ael.Transition {
            from = "refused"
            to = "idle"
            via = [ref.component("compaction_controller").operation("on_boundary")]
            condition = "冷却轮数用尽后的下一个边界"
        }
        ael.Transition {
            from = "ready"
            to = "proposed"
            via = [ref.component("compaction_controller").operation("propose")]
            condition = "边界时上下文已到 applyRatio 且处于应用点"
        }
        ael.Transition {
            from = "proposed"
            to = "idle"
            via = [ref.component("compaction_controller").operation("reconcile")]
            condition = "压缩已提交记 applied，被抢先记 served，被打断记 discarded"
        }
        ael.Transition {
            from = "idle"
            to = "infeasible-window"
            via = [ref.component("compaction_controller").operation("on_boundary")]
            condition = "到了预计算比例，但剩余窗口放不下一次压缩，记一次 infeasible"
        }
        ael.Transition {
            from = "infeasible-window"
            to = "idle"
            via = [ref.component("compaction_controller").operation("on_boundary")]
            condition = "某个边界重新评估时窗口变得可行，同一次评估可以直接进入 computing"
        }
    ]
    title = "compaction 阶段机"
    statement = "SessionRuntime 用一台阶段机决定何时预计算、何时提议压缩以及每种结局如何记账。"
    description = "每轮结局记进 metrics：applied、served、discarded、refused、fellthrough 或 infeasible；ledger 自检失败也落在这里。"
    preserves = [ref.invariant("compaction_never_blocks_turn")]
}

ael.State(ref.component("compaction_controller"), "proposal") {
    form = "store"
    persistence = "disk"
    access = "owner_only"
    concurrency = "single_owner"
    consistency = "draft 落盘时重生成，带 proposalId 与对账 nonce"
    title = "候选压缩"
    statement = "候选摘要在 ready 阶段只存在于内存快照，提议时以 draft 形式落到会话并带 nonce，供 reconcile 扫描确认。"
    description = "pi 的 entry_appended 对扩展不可见，所以确认靠 nonce 扫描而不是事件。"
}

ael.State(ref.component("compaction_controller"), "metrics") {
    form = "log"
    persistence = "disk"
    access = "shared_read"
    concurrency = "append_only"
    title = "压缩指标"
    statement = "cc-core-compaction-metrics 是会话里只追加的指标条目，scripts 与回测从这里统计拒绝率与降级分布。"
    description = "旧的 cc-core-compaction 遥测已退役。"
}

ael.State(ref.component("compaction_ledger"), "ledger") {
    form = "ir"
    persistence = "memory"
    access = "shared_read"
    derived_from = ref.component("goal_storage").state("goal_ledger")
    invalidation = "每次压缩落盘时重生成；carried directive 从上一份 ledger 块解析"
    title = "ledger 中间表示"
    statement = "ledger 是压缩前从 goal 事件、flow 派单、后台任务与文件活动算出的中间表示，随摘要一起进入压缩后的上下文。"
    description = "parseCarriedDirectives 从上一份 ledger 块里取回仍有效的 directive；compressedRegionOf 判断某段是否已被压缩。"
    preserves = [ref.invariant("context_budgets_hold"), ref.invariant("compaction_ledger_survives_apply")]
}

ael.State(ref.component("compaction_signals"), "session_shape") {
    form = "model"
    persistence = "memory"
    access = "shared_read"
    concurrency = "single_owner"
    title = "会话形态"
    statement = "signals 按会话条目判断这是长任务会话还是 rex-flow 会话，并给出当前边界的信号权重。"
}

# ---------- 流程 ----------

ael.Flow("turn_boundary_compaction") {
    mode = "reconcile"
    trigger = ref.component("compaction_controller").operation("on_boundary")
    title = "回合边界的压缩预计算"
    statement = "每次 turn_end 或 agent_before_settle，onBoundary 看上下文占用比例：到预计算比例就提前算好一份候选，到提议比例且候选就绪就等宿主下一次压缩时提议；预计算失败只是候选作废，不影响回合。"
    watches = [ref.component("compaction_controller").state("controller"), ref.component("compaction_controller").state("metrics")]
    steps = [
        ael.Step(ref.component("compaction_signals").operation("observe_signals")) {
            action = "识别长任务会话与 rex-flow 会话，选出 bestBoundarySignal 与权重。"
        }
        ael.Step(ref.component("compaction_controller").operation("precompute")) {
            action = "到预计算比例时算好一份候选并存为 ready；摘要、ledger 与校验的内部步骤见 precompute_candidate。"
            on_error = ref.component("compaction_controller").operation("refuse_candidate")
        }
        "候选就绪后，宿主在下一次压缩前的 session_before_compact 里拿到提议，那是另一条执行，见 proposal_apply_or_fallback。"
    ]
    satisfies = [ref.requirement("smart_compaction_without_blocking")]
    preserves = [ref.invariant("compaction_never_blocks_turn")]
}

ael.Flow("precompute_candidate") {
    mode = "pipeline"
    trigger = ref.component("compaction_controller").operation("precompute")
    title = "预算一份压缩候选"
    statement = "precompute 在 turn 边界把候选算好：摘要器折叠窗口，ledger 渲染并自检，控制器跑校验；任何一步失败都只是这份候选作废。"
    steps = [
        ael.Step(ref.component("compaction_summarizer").operation("summarize_window")) {
            action = "先折叠子代理调用，再用摘要模型把切好的窗口折叠成摘要。"
        }
        ael.Step(ref.component("compaction_ledger").operation("render_ledger")) {
            action = "渲染 ledger 并自检：目标状态、flow 派单、后台任务、文件活动；超限按级降级。"
        }
        ael.Step(ref.component("compaction_controller").operation("validate_proposal")) {
            action = "跑 V1–V10 校验，通过的候选存为 ready 并记指标。"
        }
    ]
    preserves = [ref.invariant("compaction_ledger_survives_apply"), ref.invariant("ledger_self_check_only_rendered")]
}

ael.Flow("proposal_apply_or_fallback") {
    mode = "recovery"
    trigger = ref.component("compaction_controller").operation("propose")
    title = "提议压缩：应用或回退"
    statement = "宿主准备压缩时（session_before_compact）控制器提交就绪的候选：再校验一次，不通过就让宿主走原生压缩并记 fallback；通过则宿主应用，随后 session_compact 时 reconcile 记 applied 并落指标。"
    watches = [ref.component("compaction_controller").state("proposal")]
    recovers = [ref.component("compaction_controller").state("proposal")]
    steps = [
        ael.Step(ref.component("compaction_ledger").operation("render_ledger")) {
            action = "被打断的压缩从上一份 ledger 块接续，重新渲染并自检。"
        }
        ael.Step(ref.component("compaction_controller").operation("validate_proposal")) {
            action = "提交前再跑一遍校验。"
            on_error = ref.component("compaction_controller").operation("cut_fallback")
        }
        "宿主应用后 session_compact 触发 reconcile：标记 applied、写指标、阶段回到 idle；session_compact_failed 则走 cut_fallback 让原生压缩接管。"
    ]
    satisfies = [ref.requirement("smart_compaction_without_blocking"), ref.requirement("compaction_ledger_survives_summary")]
    preserves = [ref.invariant("compaction_never_blocks_turn"), ref.invariant("compaction_ledger_survives_apply")]
}

