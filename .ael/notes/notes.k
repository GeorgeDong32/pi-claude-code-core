import ael
import ael.impl
import ael.ref

ael.Component("notes") {
    visibility = "public"
    runtime = "pi 进程内的扩展工厂"
    title = "记忆索引 notes"
    statement = "extensions/notes 把笔记目录的索引注入 system prompt，并提供 session_recall 工具检索历史会话。"
    description = "notes-dir.ts 的 scanNotesDirCached 按文件 name:mtimeMs:size 指纹缓存扫描（FIFO 上限 4 目录）；index-block.ts 的 buildIndexBlock 按 MEMORY_INDEX_MAX（25 000 字节）截断并渲染 pinned 区块；session-recall.ts 扫会话文件（不受 notesIndex.enabled 门控）；recall-renderers.ts 渲染召回的工具行。"
    uses = [
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
        ael.Use(ref.component("typebox")) { purpose = "工具入参 schema" }
        ael.Use(ref.component("ui")) { purpose = "通知与弹窗的终端出口" }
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
        ael.Forbid(ref.component("protected_writes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("assembly")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("tooling")) { per = [ref.decision("modules_couple_through_the_bus")] }
    ]
    consumes = [ref.interface("settings_json")]
    consumes = [ref.interface("pi_extension_api")]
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

ael.Config(ref.component("notes"), "index_enabled") {
    set_at = "dynamic"
    values = ["true", "false"]
    default = "true"
    title = "笔记索引开关"
    statement = "core-economy.json 的 notesIndex.enabled 决定是否扫描并注入笔记索引；vaultDir 与 dir 指定目录，未设 dir 时按 <vault>/<LocalHostName>-<project> 解析。"
    description = "loadCoreEconomy 每次未命中缓存时经 readJson 重读；既已渲染的索引块会缓存到 session_start 或 compaction 次数变化。"
}

ael.Operation(ref.component("notes"), "inject_index") {
    title = "注入 notes 索引"
    statement = "把笔记目录的索引（含 pinned: true 正文）拼进 system prompt，超出 MEMORY_INDEX_MAX 25 000 字节就截断；出错只在 hasUI 时告警一次，不阻塞 turn。"
    description = "pinned 区块上限 5 文件、总计 2 000 字节、单体 ≤ 1 200 字符；index.ts 按 (dirs, compactions) 缓存渲染结果，避免会话中写笔记破坏 KV cache。"
    calls = [ref.component("notes").operation("scan_notes_dir"), ref.component("lib_contracts").operation("load_settings"), ref.component("ui").operation("notify")]
    pre = ["index_enabled 为 true"]
    post = ["system prompt 末尾追加一段笔记索引（# Project notes），或者什么都没有"]
    errors = {
        "dir_missing": "笔记目录不存在：不注入，不报错",
        "scan_failed": "扫描或渲染抛错：hasUI 时调 uiNotify 告警一次（不调 diag），不阻塞 turn",
    }
    when = [ael.ConfigGate { config = ref.component("notes").config("index_enabled"), any_of = ["true"] }]
    preserves = [ref.invariant("context_budgets_hold"), ref.invariant("fail_open_projections"), ref.invariant("system_prompt_is_session_static")]
}

ael.Operation(ref.component("notes"), "scan_notes_dir") {
    title = "扫描笔记目录"
    statement = "scanNotesDirCached 按目录内各文件的 name:mtimeMs:size 指纹缓存扫描结果（FIFO 最多 4 目录）。"
    reads = [ref.component("notes").state("index_cache")]
    writes = [ref.component("notes").state("index_cache")]
}

ael.Operation(ref.component("notes"), "session_recall") {
    title = "检索历史会话"
    statement = "session_recall 工具（codemode）在会话目录里按关键词 AND 匹配扫描历史会话，返回命中片段、扫过的文件数与跳过的行数。"
    description = "无条件注册，不受 notesIndex.enabled 影响；上限 200 文件、单文件 1 MiB、总计 8 MiB；没有命中时说明扫了多少文件；结果由 recall-renderers 渲染成工具行。"
    post = ["命中列表或 no matches 的说明"]
    errors = {
        "no_sessions": "会话目录为空：no sessions found",
    }
}

ael.State(ref.component("notes"), "index_cache") {
    form = "cache"
    persistence = "memory"
    access = "owner_only"
    derived_from = ref.component("notes").state("notes_dir")
    invalidation = "notes-dir.ts 按文件 name:mtimeMs:size 指纹失效（FIFO 上限 4 目录）；index.ts 渲染块仅在 session_start、dirs 或 compaction 次数变化时重建"
    title = "笔记目录缓存"
    statement = "两层缓存：目录扫描按文件指纹缓存，已渲染的索引块按 (dirs, compactions) 缓存以保住 KV cache。"
}

ael.State(ref.component("notes"), "notes_dir") {
    form = "store"
    persistence = "disk"
    access = "shared_read"
    concurrency = "single_owner"
    title = "笔记目录"
    statement = "笔记目录由用户维护：dir 显式指定，否则按 <vault>/<machine>-<project> 解析（本机优先，其它机器按名排后）。"
    description = "core 只读它；写笔记是用户与 agent 的事，不在 core 里。"
    preserves = [ref.invariant("user_data_stays_readable")]
}
