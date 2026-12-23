import ael
import ael.impl
import ael.ref

# ---------- 父组件：review ----------

ael.Component("review") {
    satisfies = [ref.requirement("review_fans_out_and_gates")]
    title = "扇出代码评审 review"
    statement = "extensions/review 把一次评审从取 diff、选评审者、扇出子代理到汇总报告走完，gate 的裁决决定结论，报告经 report 工具交回会话。"
    description = "五个子模块：核心（命令、准备、配置、PR 解析、目标工作区）、评审者与预算、门禁、报告与渲染、子进程启动。扇出靠 pi-subagents 的 workflow 工具跑一段工作流脚本，没有它就降级并提示。"
    implements = [ref.interface("pi_extension_api")]
    forbids = [
        ael.Forbid(ref.component("modes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("goal")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("compaction")) { per = [ref.decision("modules_couple_through_the_bus")] }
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

ael.Component("review_core") {
    parent = ref.component("review")
    visibility = "public"
    runtime = "pi 进程内的扩展工厂，评审时另起子代理"
    title = "评审核心 review_core"
    statement = "review_core 注册 /review、/review-config、/review-agents 命令与 report 工具，准备一次评审所需的 diff、manifest、目标工作区与评审者路由。"
    description = "index.ts 是工厂与命令，也在 agent_end 后用 review directive 把结论交回模型；src/review-run.ts 的 prepareRun 取 diff、写 manifest、按变更画像选评审者；cli-args.ts 与 pr-ref.ts 解析参数与 PR 引用；target-workspace.ts 分配与清理评审者用的临时工作区；config.ts 读写独立的 pi-review.json；types.ts 是共享类型。"
    uses = [
        ael.Use(ref.component("bus")) { purpose = "状态经总线发布" }
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("review_agents")) { purpose = "import 依赖" }
        ael.Use(ref.component("review_gate")) { purpose = "import 依赖" }
        ael.Use(ref.component("review_report")) { purpose = "import 依赖" }
        ael.Use(ref.component("review_run_cmd")) { purpose = "import 依赖" }
        ael.Use(ref.component("ui")) { purpose = "通知与弹窗的终端出口" }
    ]
    consumes = [ref.interface("settings_json")]
    consumes = [ref.interface("pi_extension_api")]
}

ael.Component("review_agents") {
    parent = ref.component("review")
    visibility = "internal"
    runtime = "同一个进程里的常量与纯函数"
    title = "评审者 review_agents"
    statement = "review_agents 定义随包发布的评审者（bugbot、RuleSheriff、History Context、Security Review、Code Comments、Conventions）及其 token 预算与模型继承规则。"
    description = "lean-agents.ts：LEAN_GATE_AGENT 是门禁代理，LEAN_BUDGETS 与 toolBudgetForReviewer 给每个评审者定预算，withThinkingSuffix 处理模型别名，FALSE_POSITIVE_GUIDANCE 是给评审者的误报提示。"
}

ael.Component("review_gate") {
    parent = ref.component("review")
    visibility = "internal"
    runtime = "同一个进程里的纯函数"
    title = "门禁 review_gate"
    statement = "review_gate 把各评审者的问题按置信度与阈值合成一个 approve 或 block 的裁决，并产出处置清单。"
    description = "gate-enforce.ts 的 computeVerdict 按 verdictPolicy 与 threshold 算裁决，enforceGateOutput 强制输出形状，buildDispositions 给每条问题一个处置；directive.ts 的 buildReviewDirective 把结论压成不超过 2 000 字符的 review directive；workflow-script.ts 生成给 pi-subagents 跑的工作流脚本。"
    uses = [
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("review_agents")) { purpose = "import 依赖" }
        ael.Use(ref.component("review_core")) { purpose = "import 依赖" }
    ]
}

ael.Component("review_report") {
    parent = ref.component("review")
    visibility = "internal"
    runtime = "同一个进程里的文件与渲染"
    title = "报告与渲染 review_report"
    statement = "review_report 负责运行目录（manifest、diff、产出）、把评审者输出整理成报告，并在终端渲染报告卡片。"
    description = "review-report.ts 的 runDirFor / ensureRunDir / writeManifest / writeDiff 管运行目录，pruneStaleRuns 清过期工作区；report.ts 的 coerceReviewerOutput、computeTotals、reportVerdict、buildReportFromWorkflow 汇总；report-tool.ts 的 runReportTool 是 report 工具的实现，issueFingerprint 去重；tui-renderer.ts 的 reportCard 与 registerPiReviewRenderer 渲染；tool-wrapper.ts 的 buildReportReply 把报告包成工具回复。"
    uses = [
        ael.Use(ref.component("bus")) { purpose = "状态经总线发布" }
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
        ael.Use(ref.component("review_core")) { purpose = "import 依赖" }
        ael.Use(ref.component("review_gate")) { purpose = "import 依赖" }
        ael.Use(ref.component("review_run_cmd")) { purpose = "import 依赖" }
        ael.Use(ref.component("typebox")) { purpose = "工具入参 schema" }
    ]
    consumes = [ref.interface("pi_extension_api")]
}

ael.Component("review_run_cmd") {
    parent = ref.component("review")
    visibility = "internal"
    runtime = "起子进程"
    title = "子进程启动 review_run_cmd"
    uses = [
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
    ]
    statement = "run-cmd.ts 跨平台地起评审者子进程：POSIX 用进程组，原生 Windows 用 taskkill /T /F 结束进程树。"
}

impl.Bind(ref.component("review_core")) {
    owns = [
        impl.glob("extensions/review/index.ts", "扩展工厂与命令")
        impl.glob("extensions/review/src/review-run.ts", "准备一次评审")
        impl.glob("extensions/review/src/config.ts", "pi-review.json")
        impl.glob("extensions/review/src/types.ts", "共享类型")
        impl.glob("extensions/review/src/cli-args.ts", "参数解析")
        impl.glob("extensions/review/src/pr-ref.ts", "PR 引用解析")
        impl.glob("extensions/review/src/target-workspace.ts", "目标工作区")
    ]
}

impl.Bind(ref.component("review_agents")) {
    owns = [impl.glob("extensions/review/src/lean-agents.ts", "评审者与预算")]
}

impl.Bind(ref.component("review_gate")) {
    owns = [
        impl.glob("extensions/review/src/gate-enforce.ts", "门禁裁决")
        impl.glob("extensions/review/src/directive.ts", "review directive")
        impl.glob("extensions/review/src/workflow-script.ts", "pi-subagents 工作流脚本")
    ]
}

impl.Bind(ref.component("review_report")) {
    owns = [
        impl.glob("extensions/review/src/review-report.ts", "运行目录与 manifest")
        impl.glob("extensions/review/src/report.ts", "汇总报告")
        impl.glob("extensions/review/src/report-tool.ts", "report 工具")
        impl.glob("extensions/review/src/tui-renderer.ts", "终端报告卡片")
        impl.glob("extensions/review/src/tool-wrapper.ts", "报告回复")
    ]
}

impl.Bind(ref.component("review_run_cmd")) {
    owns = [impl.glob("extensions/review/src/run-cmd.ts", "子进程启动")]
}

# ---------- 配置 ----------

ael.Config(ref.component("review_core"), "gate_enabled") {
    set_at = "boot"
    values = ["true", "false"]
    default = "true"
    title = "门禁开关"
    statement = "pi-review.json 的 gate.enabled 决定评审是否跑门禁代理并执行裁决。"
    description = "关掉后报告里明示没有门禁。"
}

ael.Config(ref.component("review_core"), "verdict_policy") {
    set_at = "boot"
    values = ["strict", "legacy"]
    default = "strict"
    title = "裁决策略"
    statement = "gate.verdictPolicy 决定阈值如何作用于问题：strict 按严重度硬算，legacy 保留旧的宽松算法。"
}

ael.Config(ref.component("review_core"), "routing_mode") {
    set_at = "boot"
    values = ["adaptive", "all"]
    default = "adaptive"
    title = "评审者路由"
    statement = "routing.mode 为 adaptive 时按变更画像跳过无关的评审者，为 all 时全部跑。"
}

ael.Config(ref.component("review_core"), "gate_threshold") {
    set_at = "boot"
    default = "8"
    title = "门禁阈值"
    statement = "gate.threshold 是问题进入裁决的置信度门槛，默认 8，配置时被夹到合法范围。"
}

# ---------- 操作 ----------

ael.Operation(ref.component("review_core"), "prepare_review_run") {
    interface = ref.interface("pi_extension_api")
    title = "准备一次评审"
    statement = "/review 或 /review <pr> 触发 prepareRun：取本地或 PR 的 diff，写下 manifest，按变更画像决定评审者与可跳过的检查，并准备目标工作区。"
    description = "acquireLocalDiff 走 jj / git 的只读命令，acquirePrDiff 经 gh 取 PR diff；detectDefaultBranch 与 safeRev 把引用解析成安全的提交号；reviewersForRouting 与 adaptiveSkips 给出名单。"
    calls = [
        ref.component("review_report").operation("open_run_dir"), ref.component("review_gate").operation("build_workflow_script"),
        ref.component("review_run_cmd").operation("run_reviewer_cmd"), ref.component("bus").operation("publish"),
    ]
    pre = ["当前目录是一个仓库，或参数是一个可解析的 PR 引用", "pi-subagents 的 workflow 工具在场，否则只给降级提示"]
    post = ["运行目录里有 manifest 与 diff，评审状态经总线发布为 running"]
    errors = {
        "no_diff": "取不到 diff（空仓库、脏工作区被拒、gh 不可用）：不启动评审并说明原因",
        "subagent_tool_missing": "没有 pi-subagents：给出降级提示，不扇出",
    }
    writes = [ref.component("review_core").state("run_manifest")]
    preserves = [ref.invariant("user_data_stays_readable")]
    satisfies = [ref.requirement("review_fans_out_and_gates")]
}

ael.Operation(ref.component("review_core"), "allocate_target_workspace") {
    title = "准备目标工作区"
    statement = "allocateWorkspaceRoot 与 prepareWorkspace 为评审者建一个临时工作区，把待审 diff 的基线放进去，评审结束后 removeWorkspaceRoot 清掉。"
    description = "评审者在工作区里读文件而不是在当前仓库里乱翻；过期工作区由 pruneStaleRuns 按 WORKSPACE_TTL_MS 回收。"
    calls = [ref.component("review_report").operation("prune_runs")]
    effects = { has = ["io"], forbids = [] }
    errors = {
        "workspace_failed": "工作区建不起来：本次评审不扇出",
    }
}

ael.Operation(ref.component("review_gate"), "build_workflow_script") {
    title = "生成工作流脚本"
    statement = "buildWorkflowScript 生成给 pi-subagents 跑的脚本：每个评审者是一个声明了 cwd 与 outputSchema 的子代理，模型 inherit 时不展开成具体 id。"
    description = "chatProgress 只能是 auto、off 或 live-card，否则被 schema 校验拒绝；FALSE_POSITIVE_GUIDANCE 随脚本下发给评审者。"
    post = ["一段可直接交给 workflow 工具的脚本"]
}

ael.Operation(ref.component("review_run_cmd"), "run_reviewer_cmd") {
    title = "运行评审者子进程"
    statement = "run-cmd.ts 起评审者 CLI 子进程并收集退出码与输出；超时或取消时结束整棵进程树。"
    description = "POSIX 用进程组信号，原生 Windows 用 taskkill /T /F；瞬时文件系统错误按 fs-retry 重试。"
    pre = ["评审者命令行与 cwd 已确定"]
    post = ["拿到退出码与结构化输出，或一个明确的失败"]
    errors = {
        "spawn_failed": "起不来子进程：该评审者记为失败并带原因",
        "killed": "被用户取消或超时：记为 killed，报告里标明",
    }
    effects = { has = ["io", "blocking"], forbids = [] }
    satisfies = [ref.requirement("native_windows_parity")]
}

ael.Operation(ref.component("review_gate"), "enforce_gate") {
    title = "执行门禁裁决"
    statement = "computeVerdict 按阈值与裁决策略把 gate 代理的问题算成 approve 或 block，enforceGateOutput 强制输出形状，buildDispositions 给每条问题一个处置。"
    description = "threshold 默认 8；confidenceOf 把评审者的置信度归一；dedupeIssues 去重同一问题。"
    pre = ["gate_enabled 为 true", "gate 代理的结构化输出已拿到"]
    post = ["verdict、issues、reason 与 dispositions 四件套"]
    errors = {
        "gate_output_invalid": "gate 输出形状不对：按 enforceGateOutput 的默认 approve 处理并记原因",
    }
    when = [ael.ConfigGate { config = ref.component("review_core").config("gate_enabled"), any_of = ["true"] }]
    preserves = [ref.invariant("review_gate_verdict_is_enforced")]
}

ael.Operation(ref.component("review_report"), "build_report") {
    title = "汇总报告"
    statement = "buildReportFromWorkflow 把各评审者的结构化输出、gate 裁决与处置清单合成一份报告，reportVerdict 给出总结论。"
    description = "coerceReviewerOutput 把不合规的评审者输出拉回形状，computeTotals 算总数，issueFingerprint 去重。"
    calls = [ref.component("review_gate").operation("enforce_gate"), ref.component("review_report").operation("render_report_card")]
    post = ["一份带 verdict、问题列表与处置的报告"]
    preserves = [ref.invariant("review_gate_verdict_is_enforced")]
}

ael.Operation(ref.component("review_report"), "run_report_tool") {
    title = "report 工具"
    statement = "runReportTool 是模型主动要报告时走的路：读运行目录里的 manifest 与产出，extractVerdictBlock 取结论，buildReportReply 包成工具回复。"
    description = "report 工具让模型在评审结束后把结论拉回会话，而不是靠终端渲染。"
    calls = [ref.component("review_report").operation("build_report")]
    reads = [ref.component("review_core").state("run_manifest")]
    errors = {
        "no_run": "没有进行中的评审：回复说明并退出",
    }
}

ael.Operation(ref.component("review_report"), "open_run_dir") {
    title = "打开运行目录"
    statement = "ensureRunDir 在 agent 目录下为一次评审建运行目录，writeManifest 与 writeDiff 把输入落盘，供 report 工具与回放读取。"
    effects = { has = ["io"], forbids = [] }
}

ael.Operation(ref.component("review_report"), "prune_runs") {
    title = "回收过期运行目录"
    statement = "pruneStaleRuns 与 pruneLegacyFlatArtifacts 清掉超过 WORKSPACE_TTL_MS 的运行目录与旧版平铺产物。"
    effects = { has = ["io"], forbids = [] }
}

ael.Operation(ref.component("review_report"), "render_report_card") {
    title = "渲染报告卡片"
    statement = "reportCard 与 registerPiReviewRenderer 把报告渲染成终端卡片；没有 pi-claude-code-tui 时用缺省渲染。"
}

ael.Operation(ref.component("review_core"), "emit_review_directive") {
    title = "把结论交回模型"
    statement = "评审结束后 buildReviewDirective 把结论压成不超过 2 000 字符的 custom 消息，模型在 agent_end 后据此继续。"
    description = "message_start 看到 review directive 就武装 liveRunArmed，agent_end 时把总线状态从 running 收回到 idle。"
    calls = [ref.component("bus").operation("publish")]
    post = ["一条 review directive custom 消息进入会话"]
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

# ---------- 状态 ----------

ael.State(ref.component("review_core"), "run_manifest") {
    form = "store"
    persistence = "disk"
    access = "shared_read"
    concurrency = "single_owner"
    consistency = "一次评审一个运行目录，manifest 先写后跑"
    phases = ["preparing", "running", "gated", "reported", "expired"]
    transitions = [
        ael.Transition {
            from = "preparing"
            to = "running"
            via = [ref.component("review_core").operation("prepare_review_run")]
            condition = "diff 与 manifest 落盘，工作流脚本交给 pi-subagents"
        }
        ael.Transition {
            from = "running"
            to = "gated"
            via = [ref.component("review_gate").operation("enforce_gate")]
            condition = "全部评审者返回结构化输出"
        }
        ael.Transition {
            from = "gated"
            to = "reported"
            via = [ref.component("review_report").operation("build_report"), ref.component("review_core").operation("emit_review_directive")]
            condition = "报告生成并交回模型"
        }
        ael.Transition {
            from = "running"
            to = "reported"
            via = [ref.component("review_report").operation("build_report")]
            condition = "gate 关闭：跳过 gated 直接出报告"
        }
        ael.Transition {
            from = "reported"
            to = "expired"
            via = [ref.component("review_report").operation("prune_runs")]
            condition = "超过 WORKSPACE_TTL_MS"
        }
    ]
    title = "评审运行"
    statement = "每次评审是一个运行目录加一条 manifest，状态从准备、运行、门禁、报告到过期回收。"
    description = "总线上的 review 状态随之在 running 与 idle 之间切换。"
    preserves = [ref.invariant("review_gate_verdict_is_enforced")]
}

# ---------- 流程 ----------

ael.Flow("review_fanout_and_gate") {
    mode = "pipeline"
    trigger = ref.component("review_core").operation("prepare_review_run")
    title = "一次评审的扇出"
    statement = "/review 取 diff、写 manifest、按变更画像选评审者，生成 pi-subagents 工作流脚本并跑评审者子进程；评审者跑完后模型用 report 工具汇总，那是另一条执行，见 review_report_and_gate。"
    steps = [
        ael.Step(ref.component("review_report").operation("open_run_dir")) {
            action = "建运行目录，写入 manifest 与 diff；旧的运行目录按保留数修剪。"
        }
        ael.Step(ref.component("review_gate").operation("build_workflow_script")) {
            action = "生成 pi-subagents 工作流脚本：每个评审者一个子代理，带 cwd、outputSchema 与预算。"
        }
        ael.Step(ref.component("review_run_cmd").operation("run_reviewer_cmd")) {
            action = "跑评审者子进程，收集结构化输出；失败或取消时结束进程树并记为该评审者失败。"
        }
        ael.Step(ref.component("bus").operation("publish")) {
            action = "评审状态 running 经总线发布给终端。"
        }
    ]
    satisfies = [ref.requirement("review_fans_out_and_gates")]
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

ael.Flow("review_report_and_gate") {
    mode = "pipeline"
    trigger = ref.component("review_report").operation("build_report")
    title = "评审报告与门禁"
    statement = "模型用 report 工具拉取报告时，runReportTool 先让 gate 代理的问题按阈值与裁决策略算成 approve 或 block，再合成报告并渲染卡片；gate 的裁决决定报告结论。"
    steps = [
        ael.Step(ref.component("review_gate").operation("enforce_gate")) {
            action = "gate 代理的问题按阈值与 verdictPolicy 算成 approve 或 block，并给每条问题处置。"
        }
        ael.Step(ref.component("review_report").operation("render_report_card")) {
            action = "终端渲染报告卡片；模型同时拿到结构化的 verdict、问题列表与处置。"
        }
    ]
    preserves = [ref.invariant("review_gate_verdict_is_enforced")]
}

