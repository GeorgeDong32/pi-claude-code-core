import ael
import ael.impl
import ael.ref

ael.Component("rules") {
    visibility = "public"
    runtime = "pi 进程内的扩展工厂"
    title = "规则注入 rules"
    statement = "extensions/rules 扫描项目里的规则文件（含 frontmatter 与 include），激活命中的规则并把文本按预算注入 system prompt。"
    description = "index.ts 扫描全局/项目规则目录并挂载事件与只读 /rules 命令；paths.ts 从工具入参提取目标路径；scan.ts 解析 frontmatter 与 include；activation.ts 的 createRuleActivation 做 tool_call steer 去重与回合预算；render.ts 的 collectRules / expandIncludes / renderRules 展开引用并渲染；glob.ts 把 glob 转成正则。"
    uses = [
        ael.Use(ref.component("bus")) { purpose = "状态经总线发布" }
        ael.Use(ref.component("lib_contracts")) { purpose = "JSON 设置、上下文预算、effort 归属与 MCP 形态" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent 目录、诊断、pi-compat 与会话分支" }
        ael.Use(ref.component("lib_utils")) { purpose = "overlay、截断判别与用量报告" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
    ]
    forbids = [
        ael.Forbid(ref.component("modes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("goal")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("compaction")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("review")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("bg_shell")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("economy")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("effort")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("notes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("protected_writes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("assembly")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("tooling")) { per = [ref.decision("modules_couple_through_the_bus")] }
    ]
    consumes = [ref.interface("pi_extension_api")]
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

ael.Operation(ref.component("rules"), "scan_project_rules") {
    title = "扫描项目规则"
    statement = "rules 按顶层 *.md 扫描全局、.claude/rules 与 .pi/rules（含可选 extraDirs），解析 frontmatter 与 include，并在 session_start 发布一次 contextBudget。"
    description = "只扫 <coreAgentDir()>/rules、<cwd>/.claude/rules、<cwd>/.pi/rules 的顶层 *.md（不递归、不回溯父目录）；compat 与 project 受 projectTrusted 门控；before_agent_start 按 mtimeMs+size 指纹缓存调用 render_rules，把结果追加到 systemPrompt；tool_call（read/edit/write）才用 paths.ts 提取目标路径并调用 activation 对命中的 glob 规则发 steer。"
    calls = [ref.component("rules").operation("render_rules"), ref.component("bus").operation("publish")]
    post = ["session_start 发布一次 contextBudget；before_agent_start 追加 ## Rules 块；首次命中 glob 规则时经 steer 注入"]
    errors = {
        "bad_frontmatter": "frontmatter 畸形或文件不可读：静默计入 invalidCount 并在末尾写 <!-- rules: skipped N invalid -->，不调 diag 或 ui.notify",
        "include_missing": "include 指向的文件不存在或超深度上限 5：静默跳过，不告警",
    }
    writes = [ref.component("rules").state("activation")]
    preserves = [ref.invariant("context_budgets_hold")]
}

ael.Operation(ref.component("rules"), "render_rules") {
    title = "渲染规则块"
    statement = "renderRules 把常驻规则渲染为正文、条件规则与超阈值规则渲染为按需索引行，并按 RULES_MAX 40 000 字符降级或裁剪。"
    description = "不读 settings 文件；单条规则超过 inlineThresholdChars（默认 4 000）退化为索引行，正文超过总预算的规则直接跳过；总输出超 RULES_MAX 时先将最大内联块降级为索引行，仍超限时移除或截断。"
    post = ["一段不超过 RULES_MAX 的规则文本（## Rules）"]
    preserves = [ref.invariant("context_budgets_hold"), ref.invariant("system_prompt_is_session_static")]
}

ael.State(ref.component("rules"), "activation") {
    form = "store"
    persistence = "memory"
    access = "shared_read"
    concurrency = "single_owner"
    title = "规则激活"
    statement = "createRuleActivation 仅记录 tool_call 已 steer 注入的 glob 规则集合与当前回合已用预算（DYNAMIC_STEER_MAX 8 000），不参与 before_agent_start 渲染过滤。"
    description = "session_start 清空已激活集合与回合预算，turn_start 重置回合预算；/rules 命令纯只读，无 activate 子命令。"
    preserves = [ref.invariant("system_prompt_is_session_static")]
}
