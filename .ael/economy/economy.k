import ael
import ael.impl
import ael.ref

# ---------- 父组件：economy ----------

ael.Component("economy") {
    title = "经济层 economy"
    statement = "extensions/economy 用 action-fusion 与 observation-pack 两件事减少上下文占用，两者在 lib/pi-compat.ts 的探针不通过时带警告降级。"
    description = "入口只做装配：按 core-economy.json 的开关把两个子模块接上，自己没有逻辑。"
    forbids = [
        ael.Forbid(ref.component("modes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("goal")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("compaction")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("review")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("bg_shell")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("small_modules")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("assembly")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("tooling")) { per = [ref.decision("modules_couple_through_the_bus")] }
    ]
}

ael.Component("economy_entry") {
    parent = ref.component("economy")
    visibility = "public"
    runtime = "pi 进程内的扩展工厂"
    title = "装配入口 economy_entry"
    uses = [
        ael.Use(ref.component("action_fusion")) { purpose = "import 依赖" }
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("observation_pack")) { purpose = "import 依赖" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
    ]
    statement = "economy/index.ts 读 core-economy.json，按 actionFusion 与 observationPack 两个开关装配子模块，开关缺省都为 true。"
    consumes = [ref.interface("settings_json")]
    consumes = [ref.interface("pi_extension_api")]
}

ael.Component("action_fusion") {
    parent = ref.component("economy")
    visibility = "internal"
    runtime = "同一个进程里对 edit 工具的包装"
    title = "变更 + then_run 融合 action_fusion"
    statement = "action_fusion 给 edit 工具加一个可选的 then_run 参数，让模型在一次调用里先改文件再跑验证命令，并用文件队列把同一目标的写串起来。"
    description = "index.ts 包装 pi 的内建 edit 并注入 then_run schema；then-run.ts 的 executeMutationThenRun 先断言目标文件没被改过再执行命令，缺省 600 秒超时；file-queue.ts 的 withFusedFileQueue 按文件路径把并发写排成一条尾链；tool-path.ts 解析工具路径；outcome.ts 与 renderers.ts 把结果解释并渲染成 succeeded / failed / skipped。"
    uses = [
        ael.Use(ref.component("bus")) { purpose = "状态经总线发布" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
        ael.Use(ref.component("typebox")) { purpose = "工具入参 schema" }
        ael.Use(ref.component("ui")) { purpose = "通知与弹窗的终端出口" }
    ]
    consumes = [ref.interface("pi_extension_api")]
}

ael.Component("observation_pack") {
    parent = ref.component("economy")
    visibility = "internal"
    runtime = "同一个进程里的 context 投影"
    title = "大结果投影 observation_pack"
    statement = "observation_pack 只改 context 投影层：超过 10 KiB 的纯文本工具结果从第三次出现起换成指针与 1 KiB 摘录，原文落盘供 obs_recall 读回。"
    description = "projection.ts 的 projectContext / resetProjectionState / pruneProjectionState 维护投影状态与哨兵连续计数；observation.ts 的 createObservation 决定是否打包并写对象文件；ledger.ts 记打包账；renderers.ts 渲染占位与召回结果；index.ts 注册 obs_recall 工具（最多 16 KiB、400 行）并在 session_start 重置。"
    uses = [
        ael.Use(ref.component("bus")) { purpose = "状态经总线发布" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
        ael.Use(ref.component("typebox")) { purpose = "工具入参 schema" }
        ael.Use(ref.component("ui")) { purpose = "通知与弹窗的终端出口" }
    ]
    consumes = [ref.interface("pi_extension_api")]
}

impl.Bind(ref.component("economy_entry")) {
    owns = [impl.glob("extensions/economy/index.ts", "装配入口")]
}

impl.Bind(ref.component("action_fusion")) {
    owns = [
        impl.glob("extensions/economy/action-fusion/index.ts", "edit 工具包装")
        impl.glob("extensions/economy/action-fusion/then-run.ts", "先改再跑")
        impl.glob("extensions/economy/action-fusion/file-queue.ts", "按文件的写队列")
        impl.glob("extensions/economy/action-fusion/tool-path.ts", "工具路径解析")
        impl.glob("extensions/economy/action-fusion/outcome.ts", "结果解释")
        impl.glob("extensions/economy/action-fusion/renderers.ts", "渲染")
    ]
}

impl.Bind(ref.component("observation_pack")) {
    owns = [
        impl.glob("extensions/economy/observation-pack/index.ts", "obs_recall 工具与事件")
        impl.glob("extensions/economy/observation-pack/projection.ts", "投影状态")
        impl.glob("extensions/economy/observation-pack/observation.ts", "打包判定与对象文件")
        impl.glob("extensions/economy/observation-pack/ledger.ts", "打包账")
        impl.glob("extensions/economy/observation-pack/renderers.ts", "占位与召回渲染")
    ]
}

# ---------- 配置 ----------

ael.Config(ref.component("economy_entry"), "action_fusion") {
    set_at = "boot"
    values = ["true", "false"]
    default = "true"
    title = "then_run 融合开关"
    statement = "core-economy.json 的 actionFusion 决定是否给 edit 工具加 then_run。"
}

ael.Config(ref.component("economy_entry"), "observation_pack") {
    set_at = "boot"
    values = ["true", "false"]
    default = "true"
    title = "大结果投影开关"
    statement = "core-economy.json 的 observationPack 决定是否启用 observation-pack。"
    description = "坏掉的 core-economy.json 被整体忽略并回默认值，同时记一条警告。"
}

# ---------- 操作 ----------

ael.Operation(ref.component("economy_entry"), "assemble") {
    title = "装配经济层"
    statement = "economyExtension 读 core-economy.json，开关为 true 才把对应子模块接到 ExtensionAPI 上。"
    calls = [ref.component("lib_contracts").operation("load_settings"), ref.component("action_fusion").operation("register_then_run"), ref.component("observation_pack").operation("register_recall_tool")]
    pre = ["core-economy.json 可读或缺失（缺失按默认）"]
    post = ["两个子模块各自完成探针，不可用的带警告降级"]
    errors = {
        "invalid_config": "core-economy.json 形状不对：整份忽略，默认值生效，记警告",
    }
    satisfies = [ref.requirement("context_is_spent_wisely")]
}

ael.Operation(ref.component("action_fusion"), "register_then_run") {
    title = "给 edit 加 then_run"
    statement = "action-fusion 的工厂先跑 pi-compat 探针，通过才包装 pi 的内建 edit 并注入 then_run 参数；不通过带警告返回 noop。"
    calls = [ref.component("lib_platform").operation("probe_pi_compat")]
    pre = ["action_fusion 开关为 true", "pi 的 edit 工具定义可取到"]
    post = ["edit 工具多一个可选的 then_run 字符串参数"]
    errors = {
        "probe_failed": "宿主导出形状不满足：diag 警告，edit 保持原样",
    }
    when = [ael.ConfigGate { config = ref.component("economy_entry").config("action_fusion"), any_of = ["true"] }]
    preserves = [ref.invariant("fail_open_projections")]
}

ael.Operation(ref.component("action_fusion"), "execute_mutation_then_run") {
    title = "先改再跑"
    statement = "executeMutationThenRun 先执行 edit，成功后在同一调用里跑 then_run 命令，失败则跳过命令并返回 skipped。"
    description = "assertUnchangedBeforeCommand 断言目标文件在改与跑之间没被别的调用改过；命令缺省 600 秒超时；结果带 then_run:succeeded / failed / skipped 标记。"
    calls = [ref.component("action_fusion").operation("fuse_file_queue"), ref.component("action_fusion").operation("interpret_outcome")]
    pre = ["edit 成功落盘", "then_run 命令非空"]
    post = ["edit 结果与命令的退出码、输出一起返回，标记为 succeeded、failed 或 skipped"]
    errors = {
        "edit_failed": "edit 失败：命令跳过，标记 skipped",
        "file_changed": "目标文件在改与跑之间被改：命令不跑并说明",
        "command_timeout": "命令超过 then_run 的超时：标记 failed",
    }
    effects = { has = ["io", "blocking"], forbids = [] }
    writes = [ref.component("action_fusion").state("file_queue")]
    satisfies = [ref.requirement("tool_results_stay_reachable")]
}

ael.Operation(ref.component("action_fusion"), "fuse_file_queue") {
    title = "按文件排队写"
    statement = "withFusedFileQueue 把同一个文件路径上的并发写排成一条 Promise 尾链，前一次写完才开始下一次。"
    description = "队列为空时删掉尾链，不留常驻状态。"
    writes = [ref.component("action_fusion").state("file_queue")]
}

ael.Operation(ref.component("action_fusion"), "interpret_outcome") {
    title = "解释融合结果"
    statement = "interpretThenRunResult 把 edit 与命令的结果合成一个结构化结果，renderers 把它渲染成工具行。"
    calls = [ref.component("ui").operation("notify")]
}

ael.Operation(ref.component("observation_pack"), "project_context") {
    title = "投影上下文"
    statement = "observation-pack 在 context 事件里把过大的工具结果换成指针，只改投影层；没有持久会话目录、探针不通过或投影失败都只记警告并原样放行。"
    calls = [
        ref.component("observation_pack").operation("create_observation"), ref.component("observation_pack").operation("prune_projection"), ref.component("lib_platform").operation("probe_pi_compat"),
    ]
    pre = ["observation_pack 开关为 true", "会话有持久目录"]
    post = ["发给模型的 context 里，超阈值的结果自第三次起是指针与摘录；历史条目不变"]
    errors = {
        "no_session_dir": "没有持久会话目录：diag 警告，投影关闭",
        "projection_failed": "投影抛错：该条消息原样放行，记警告",
    }
    when = [ael.ConfigGate { config = ref.component("economy_entry").config("observation_pack"), any_of = ["true"] }]
    writes = [ref.component("observation_pack").state("projection")]
    preserves = [ref.invariant("observation_pack_never_edits_history"), ref.invariant("fail_open_projections")]
    satisfies = [ref.requirement("context_is_spent_wisely")]
}

ael.Operation(ref.component("observation_pack"), "create_observation") {
    title = "打包一次观察"
    statement = "createObservation 对超过 10 KiB 的纯文本结果算 hash、估 token，把原文写进会话目录下的对象文件并记进打包账。"
    description = "同一观察前 FULL_SENDS 次仍全量发送，之后才替换；占位里带 1 KiB 摘录与 obs_recall 指引。"
    calls = [ref.component("observation_pack").operation("record_packed")]
    pre = ["结果是纯文本且超过 THRESHOLD_BYTES"]
    post = ["对象文件落盘，投影状态记下这个观察已全量发送的次数"]
    effects = { has = ["io"], forbids = [] }
    writes = [ref.component("observation_pack").state("projection"), ref.component("observation_pack").state("packed_observations")]
    preserves = [ref.invariant("observation_pack_never_edits_history")]
}

ael.Operation(ref.component("observation_pack"), "record_packed") {
    title = "记打包账"
    statement = "createLedger 记每个被替换的观察：id、原大小、替换后的占位大小，供统计与召回核对。"
    calls = [ref.component("bus").operation("publish")]
    writes = [ref.component("observation_pack").state("packed_observations")]
}

ael.Operation(ref.component("observation_pack"), "register_recall_tool") {
    title = "注册 obs_recall"
    statement = "obs_recall 工具按观察 id 读回原文，最多 16 KiB、400 行，超出给头部与尾部并说明截断。"
    calls = [ref.component("lib_platform").operation("probe_pi_compat")]
    pre = ["observation_pack 开关为 true"]
    post = ["obs_recall 工具可用，并有自定义渲染" ]
    errors = {
        "unknown_id": "观察 id 不存在：返回 no matches",
    }
    reads = [ref.component("observation_pack").state("packed_observations")]
    when = [ael.ConfigGate { config = ref.component("economy_entry").config("observation_pack"), any_of = ["true"] }]
    satisfies = [ref.requirement("tool_results_stay_reachable")]
}

ael.Operation(ref.component("observation_pack"), "prune_projection") {
    title = "重置与修剪投影"
    statement = "resetProjectionState 在 session_start 清空投影状态，pruneProjectionState 丢掉已不在当前分支里的观察，防止投影状态无界增长。"
    description = "SENTINEL_STREAK_LIMIT 限制同一观察连续以占位出现的次数。"
    writes = [ref.component("observation_pack").state("projection")]
}

# ---------- 状态 ----------

ael.State(ref.component("action_fusion"), "file_queue") {
    form = "pool"
    persistence = "memory"
    access = "owner_only"
    concurrency = "mutex"
    consistency = "同一文件路径的写严格串行，队列空了就删"
    title = "按文件的写队列"
    statement = "queueTails 以文件路径为键保存最后一条写的 Promise，新的写接在它后面。"
}

ael.State(ref.component("observation_pack"), "projection") {
    form = "cache"
    persistence = "memory"
    access = "owner_only"
    derived_from = ref.component("observation_pack").state("session_entries")
    invalidation = "session_start 整体重置；不在当前分支里的观察被 prune；哨兵连续出现超限即重置"
    title = "投影状态"
    statement = "投影状态记每个观察 id 已全量发送的次数与当前分支里的活跃观察，决定这一次发原文还是发占位。"
    description = "它只影响发给模型的 context 投影，会话条目本身不动。"
    preserves = [ref.invariant("observation_pack_never_edits_history")]
}

ael.State(ref.component("observation_pack"), "packed_observations") {
    form = "store"
    persistence = "disk"
    access = "shared_read"
    concurrency = "append_only"
    consistency = "对象文件只增不改；打包账与对象文件一一对应"
    title = "打包的观察"
    statement = "被替换的大结果原文写进会话目录下的 observation-pack/<sessionId>/objects/，obs_recall 按 id 读回。"
}

ael.State(ref.component("observation_pack"), "session_entries") {
    form = "log"
    persistence = "disk"
    access = "shared_read"
    concurrency = "append_only"
    title = "会话条目"
    statement = "会话条目是 pi 写的转录，observation-pack 只读它做投影，从不改写。"
    description = "列在这里是为了说明投影的来源；它的真正拥有者是 pi 宿主。"
    preserves = [ref.invariant("observation_pack_never_edits_history")]
}

# ---------- 流程 ----------

ael.Flow("observation_pack_context_projection") {
    mode = "pipeline"
    trigger = ref.component("observation_pack").operation("project_context")
    title = "大结果的投影与召回"
    statement = "context 事件到来时，超过 10 KiB 的纯文本结果从第三次起被换成指针与摘录，原文落盘，模型需要时用 obs_recall 读回；任何失败都原样放行。"
    steps = [
        ael.Step(ref.component("lib_platform").operation("probe_pi_compat")) {
            action = "启动时探测宿主能力，不通过就带警告返回 noop，整个流程不启用。"
        }
        ael.Step(ref.component("observation_pack").operation("project_context")) {
            action = "遍历要发给模型的消息，只看工具结果，不改任何条目。"
            on_error = ref.component("observation_pack").operation("prune_projection")
        }
        ael.Step(ref.component("observation_pack").operation("create_observation")) {
            action = "超过阈值的纯文本结果：算 hash、写对象文件、记打包账；前两次仍发原文。"
        }
        ael.Step(ref.component("observation_pack").operation("record_packed")) {
            action = "打包统计经总线发布。"
        }
        ael.Step(ref.component("observation_pack").operation("prune_projection")) {
            action = "丢掉不在当前分支里的观察，控制投影状态的大小。"
        }
        "被替换的结果在模型需要时经 obs_recall 读回，最多 16 KiB、400 行。"
    ]
    satisfies = [ref.requirement("context_is_spent_wisely"), ref.requirement("tool_results_stay_reachable")]
    preserves = [ref.invariant("observation_pack_never_edits_history"), ref.invariant("fail_open_projections")]
}

ael.Flow("action_fusion_then_run") {
    mode = "pipeline"
    trigger = ref.component("action_fusion").operation("execute_mutation_then_run")
    title = "一次 edit 带一条验证命令"
    statement = "模型在一次 edit 调用里附上 then_run：edit 先落盘，断言文件未变后在同一调用里跑命令，结果一起返回。"
    steps = [
        ael.Step(ref.component("action_fusion").operation("register_then_run")) {
            action = "探针通过后给 edit 注入 then_run 参数。"
        }
        ael.Step(ref.component("action_fusion").operation("fuse_file_queue")) {
            action = "同一文件的写排成尾链，避免并发 edit 互相覆盖。"
        }
        ael.Step(ref.component("action_fusion").operation("execute_mutation_then_run")) {
            action = "edit 失败则 skipped；成功则断言文件未变后跑命令，缺省 600 秒超时。"
            on_error = ref.component("action_fusion").operation("interpret_outcome")
        }
        ael.Step(ref.component("action_fusion").operation("interpret_outcome")) {
            action = "合成结构化结果并渲染成 succeeded / failed / skipped。"
        }
    ]
    satisfies = [ref.requirement("context_is_spent_wisely")]
}
