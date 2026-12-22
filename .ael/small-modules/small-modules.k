import ael
import ael.impl
import ael.ref

# ---------- 父组件：小模块 ----------

ael.Component("small_modules") {
    title = "小模块 small_modules"
    statement = "small_modules 收四个各自独立、只依赖地基层的小工厂：思考档位 effort、规则注入 rules、记忆索引 notes，以及自修改边界 protected-writes。"
    description = "四个都被装配入口直接加载；protected-writes 例外地 import 了 modes 裁决门的路径事实函数，所以这一层不禁 modes。"
    forbids = [
        ael.Forbid(ref.component("goal")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("compaction")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("review")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("bg_shell")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("economy")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("assembly")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("tooling")) { per = [ref.decision("modules_couple_through_the_bus")] }
    ]
}

ael.Component("effort") {
    parent = ref.component("small_modules")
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
    consumes = [ref.interface("pi_extension_api")]
}

ael.Component("rules") {
    parent = ref.component("small_modules")
    visibility = "public"
    runtime = "pi 进程内的扩展工厂"
    title = "规则注入 rules"
    statement = "extensions/rules 扫描项目里的规则文件（含 frontmatter 与 include），激活命中的规则并把文本按预算注入 system prompt。"
    description = "paths.ts 与 scan.ts 找规则文件并解析 frontmatter；activation.ts 的 createRuleActivation 决定哪些生效；render.ts 的 collectRules / expandIncludes / renderRules 展开引用并渲染；glob.ts 把 glob 转成正则。"
    uses = [
        ael.Use(ref.component("bus")) { purpose = "状态经总线发布" }
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
    ]
    consumes = [ref.interface("pi_extension_api")]
}

ael.Component("notes") {
    parent = ref.component("small_modules")
    visibility = "public"
    runtime = "pi 进程内的扩展工厂"
    title = "记忆索引 notes"
    statement = "extensions/notes 把笔记目录的索引注入 system prompt，并提供 session_recall 工具检索历史会话。"
    description = "notes-dir.ts 的 scanNotesDirCached 按目录 mtime 缓存扫描；index-block.ts 的 buildIndexBlock 按 MEMORY_INDEX_MAX 截断；session-recall.ts 扫会话文件；recall-renderers.ts 渲染召回的工具行。"
    uses = [
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
        ael.Use(ref.component("typebox")) { purpose = "工具入参 schema" }
        ael.Use(ref.component("ui")) { purpose = "通知与弹窗的终端出口" }
    ]
    consumes = [ref.interface("settings_json")]
    consumes = [ref.interface("pi_extension_api")]
}

ael.Component("protected_writes") {
    parent = ref.component("small_modules")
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

impl.Bind(ref.component("rules")) {
    owns = [
        impl.glob("extensions/rules/index.ts", "扩展工厂与命令")
        impl.glob("extensions/rules/paths.ts", "规则文件位置")
        impl.glob("extensions/rules/scan.ts", "frontmatter 与 include")
        impl.glob("extensions/rules/activation.ts", "激活")
        impl.glob("extensions/rules/render.ts", "渲染")
        impl.glob("extensions/rules/glob.ts", "glob 匹配")
    ]
}

impl.Bind(ref.component("notes")) {
    owns = [
        impl.glob("extensions/notes/index.ts", "扩展工厂与 session_recall")
        impl.glob("extensions/notes/index-block.ts", "索引块")
        impl.glob("extensions/notes/notes-dir.ts", "笔记目录扫描")
        impl.glob("extensions/notes/session-recall.ts", "会话检索")
        impl.glob("extensions/notes/recall-renderers.ts", "召回渲染")
    ]
}

impl.Bind(ref.component("protected_writes")) {
    owns = [impl.glob("extensions/modes/protected-writes.ts", "[C4] 自修改边界")]
}

# ---------- 配置 ----------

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

ael.Config(ref.component("notes"), "index_enabled") {
    set_at = "boot"
    values = ["true", "false"]
    default = "true"
    title = "笔记索引开关"
    statement = "core-economy.json 的 notesIndex.enabled 决定是否扫描并注入笔记索引；vaultDir 与 dir 指定目录，不填按 <vault>/<LocalHostName>-<project> 解析。"
}

# ---------- 操作 ----------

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

ael.Operation(ref.component("rules"), "scan_project_rules") {
    title = "扫描项目规则"
    statement = "rules 扫描项目里的规则文件，解析 frontmatter 与 include 引用，激活命中的规则。"
    description = "glob 匹配按当前 cwd 的相对路径；include 可以指向其他规则文件，expandIncludes 递归展开。"
    calls = [ref.component("rules").operation("render_rules"), ref.component("bus").operation("publish")]
    post = ["一份有序的生效规则列表"]
    errors = {
        "bad_frontmatter": "frontmatter 不是合法 YAML：该文件跳过并告警",
        "include_missing": "include 指向的文件不存在：跳过并告警",
    }
    writes = [ref.component("rules").state("activation")]
    preserves = [ref.invariant("context_budgets_hold")]
}

ael.Operation(ref.component("rules"), "render_rules") {
    title = "渲染规则块"
    statement = "renderRules 把生效规则渲染成注入块，超过 RULES_MAX 40 000 字符时截断并说明。"
    calls = [ref.component("lib_contracts").operation("load_settings")]
    post = ["一段不超过 RULES_MAX 的规则文本"]
    preserves = [ref.invariant("context_budgets_hold"), ref.invariant("system_prompt_is_session_static")]
}

ael.Operation(ref.component("notes"), "inject_index") {
    title = "注入 notes 索引"
    statement = "把笔记目录的索引拼进 system prompt，超出 MEMORY_INDEX_MAX 25 000 字符就截断；出错只记日志。"
    calls = [ref.component("notes").operation("scan_notes_dir"), ref.component("lib_contracts").operation("load_settings")]
    pre = ["index_enabled 为 true"]
    post = ["system prompt 里有一段笔记索引，或者什么都没有"]
    errors = {
        "dir_missing": "笔记目录不存在：不注入，不报错",
        "scan_failed": "扫描抛错：记日志，不阻塞 turn",
    }
    when = [ael.ConfigGate { config = ref.component("notes").config("index_enabled"), any_of = ["true"] }]
    preserves = [ref.invariant("context_budgets_hold"), ref.invariant("fail_open_projections"), ref.invariant("system_prompt_is_session_static")]
}

ael.Operation(ref.component("notes"), "scan_notes_dir") {
    title = "扫描笔记目录"
    statement = "scanNotesDirCached 按目录 mtime 缓存扫描结果，热路径上重复扫描坍缩成 stat。"
    reads = [ref.component("notes").state("index_cache")]
    writes = [ref.component("notes").state("index_cache")]
}

ael.Operation(ref.component("notes"), "session_recall") {
    title = "检索历史会话"
    statement = "session_recall 工具在会话目录里按关键词扫描历史会话，返回命中片段、扫过的文件数与跳过的行数。"
    description = "没有命中时说明扫了多少文件；结果由 recall-renderers 渲染成工具行。"
    pre = ["index_enabled 为 true"]
    post = ["命中列表或 no matches 的说明"]
    errors = {
        "no_sessions": "会话目录为空：no sessions found",
    }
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

# ---------- 状态 ----------

ael.State(ref.component("rules"), "activation") {
    form = "store"
    persistence = "memory"
    access = "shared_read"
    concurrency = "single_owner"
    title = "规则激活"
    statement = "createRuleActivation 记本会话里哪些规则被激活或关闭，/rules activate 改变它，渲染时按它过滤。"
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

ael.State(ref.component("notes"), "index_cache") {
    form = "cache"
    persistence = "memory"
    access = "owner_only"
    derived_from = ref.component("notes").state("notes_dir")
    invalidation = "目录 mtime 一变就重扫"
    title = "笔记目录缓存"
    statement = "scanNotesDirCached 以目录 mtime 为键缓存扫描结果。"
}

ael.State(ref.component("notes"), "notes_dir") {
    form = "store"
    persistence = "disk"
    access = "shared_read"
    concurrency = "single_owner"
    title = "笔记目录"
    statement = "笔记目录由用户维护：vaultDir / dir 显式指定，或按 <vault>/<LocalHostName>-<project> 解析。"
    description = "core 只读它；写笔记是用户与 agent 的事，不在 core 里。"
    preserves = [ref.invariant("user_data_stays_readable")]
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

# ---------- 流程 ----------

ael.Flow("rules_and_notes_prompt_injection") {
    mode = "pipeline"
    trigger = ref.component("rules").operation("scan_project_rules")
    title = "规则与笔记索引的注入"
    statement = "会话开始时先扫项目规则、渲染规则块，再扫笔记目录、渲染索引块，两者都作为会话级静态配置注入 system prompt 并按预算截断；任何一步出错都只是不注入，不阻塞 turn。"
    steps = [
        ael.Step(ref.component("rules").operation("scan_project_rules")) {
            action = "找项目规则文件，解析 frontmatter 与 include，激活命中的规则。"
            on_error = ref.component("notes").operation("inject_index")
        }
        ael.Step(ref.component("rules").operation("render_rules")) {
            action = "把生效规则渲染成不超过 RULES_MAX 40 000 字符的规则块。"
        }
        ael.Step(ref.component("notes").operation("scan_notes_dir")) {
            action = "按目录 mtime 缓存扫描，列出每条笔记的标题与路径。"
            on_error = ref.component("notes").operation("inject_index")
        }
        ael.Step(ref.component("notes").operation("inject_index")) {
            action = "buildIndexBlock 渲染索引，超过 25 000 字符截断，放进 system prompt 的会话级静态配置。"
        }
        ael.Step(ref.component("notes").operation("session_recall")) {
            action = "模型需要细节时用 session_recall 检索历史会话，索引只负责指路。"
        }
    ]
    preserves = [ref.invariant("context_budgets_hold"), ref.invariant("fail_open_projections"), ref.invariant("system_prompt_is_session_static")]
}

ael.Flow("protected_write_guard") {
    mode = "pipeline"
    trigger = ref.component("protected_writes").operation("take_baseline")
    title = "自修改边界的守卫"
    statement = "会话开始记基线，每次 write / edit 过 matchProtectedPath，回合结束比对基线并在守卫外被改时警告。"
    steps = [
        ael.Step(ref.component("protected_writes").operation("take_baseline")) {
            action = "对 protectedPathFiles 列出的文件逐个算 sha256。"
        }
        ael.Step(ref.component("protected_writes").operation("guard_protected_write")) {
            action = "write / edit 的目标命中受保护路径就 block。"
        }
        ael.Step(ref.component("protected_writes").operation("audit_after_turn")) {
            action = "agent_end 重新算 sha256，与基线不同的向用户发警告。"
        }
    ]
    preserves = [ref.invariant("permission_gate_is_never_skipped"), ref.invariant("user_data_stays_readable")]
}
