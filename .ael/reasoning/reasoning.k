import ael
import ael.impl
import ael.ref

# ---------- 决策 ----------

ael.Decision("lib_never_imports_extensions") {
    title = "lib 不反向依赖 extensions"
    statement = "共享原语放在 lib，lib 永远不 import extensions，需要扩展类型的地方用结构化类型。"
    rationale = "lib 是所有模块的地基，一旦反向依赖某个模块，地基就会跟着那个模块一起变，依赖方向再也理不清。"
    description = "lib/rule-text.ts 刻意自包含，不 import 扩展的类型。"
    rejected_alternatives = {
        "let_lib_import_extension_types": "扩展类型一动 lib 就得跟着改，地基不再是地基。",
        "move_shared_helpers_into_modes": "goal、compaction、economy 都要用同样的路径与设置逻辑，放进 modes 会让它们反过来依赖权限模块。",
    }
    governs = [ref.component("lib"), ref.component("lib_contracts").operation("load_settings")]
}

ael.Decision("modules_couple_through_the_bus") {
    title = "模块之间只经总线耦合"
    statement = "十三个模块工厂各自独立装配，彼此不 import，跨模块的状态只通过能力总线的快照流动。"
    rationale = "pi 只给包一个入口，模块之间的编译期依赖一旦出现，装配顺序和测试隔离都会被拖住；总线是唯一被允许的横向通道。"
    description = "目前只有两条顶层跨模块 import 被明示允许：compaction 的 ledger 读 goal 的记录与事件、protected-writes 读 modes 的裁决事实（economy 入口装配两个子模块属于 economy 内部）。其余组合都在 forbids 里。"
    rejected_alternatives = {
        "let_modules_import_each_other": "模块间出现环后，任何一个模块的改动都要重跑全部模块的测试。",
        "event_emitter_between_modules": "总线纪律禁止事件系统；订阅用数据携带的 onChange，读方按 revision 判断新鲜度。",
    }
    governs = [ref.component("bus"), ref.component("ui"), ref.component("modes"), ref.component("goal"), ref.component("compaction"), ref.component("review"), ref.component("bg_shell"), ref.component("economy"), ref.component("effort"), ref.component("rules"), ref.component("notes"), ref.component("protected_writes"), ref.component("assembly")]
}

ael.Decision("completion_steer_not_hold") {
    title = "完成消息以 steer 注入当前 run"
    statement = "后台完成消息用 steer 在当前 run 的下一次模型请求前注入，不再压到 run 结束再用 followUp 唤醒。"
    rationale = "压到 settle 再唤醒，模型如果早已绕过这个任务，就为一句确认再跑一轮，多出一个 agent_end，靠 hook 驱动的 UI 会在几秒内出第二个完成消息。"
    description = "对照 CC 的 query.ts：它在收完 tool results 后就把 next 优先级的通知挂进当前轮，轮间 drain 只是空闲兜底。pi 的 steer 是同一个注入点，agent loop 在有 steering 消息时会继续转。"
    rejected_alternatives = {
        "hold_until_settle": "近 14 天 94 条完成消息里 42 条发生在忙碌期，旧规则全部多开一轮，29 条只是确认。",
        "deliver_as_followUp_immediately": "followUp 要等 run 里没有工具调用才投递，模型的最终回答先写完，再为通知多调一次。",
    }
    motivated_by = [ref.invariant("completion_wakes_one_run"), ref.assumption("pi_loop_consumes_steer_in_run")]
    governs = [ref.component("bg_shell_notify").operation("report_completion"), ref.component("bg_shell_notify").state("completion_notice")]
    assumes = [ref.assumption("pi_loop_consumes_steer_in_run")]
}

ael.Decision("ledger_degrades_not_refuses") {
    title = "ledger 超限降级而不是拒绝"
    statement = "ledger 超过行数或字符上限时按级降级，先折叠再只留指针；自检只核对已渲染的行。"
    rationale = "现场回测里拒绝全部来自 ledger 行数超限，而不是 directive 本身缺失；拒绝一次压缩的代价比少带几条 directive 大得多。"
    description = "DEVIATIONS 的 LED-08 由「超限即拒绝」改钉为「超限即降级」；拒绝行带上 missing、ledgerChars 与 degradationLevel 便于排查。"
    rejected_alternatives = {
        "refuse_when_cap_overflows": "两机 12 次拒绝全由行数上限触发，没有一次是前置条件真的不满足。",
    }
    governs = [ref.component("compaction_ledger").operation("render_ledger"), ref.component("compaction_ledger").operation("self_check")]
}

ael.Decision("mcp_shape_single_authority") {
    title = "MCP 形态判断只有一个权威"
    statement = "判断一次调用是不是 MCP 形态工具，只认 families/mcp/family.ts 的 canonicalizeMcpTool，纯核心在 lib/mcp-shape.ts。"
    rationale = "规则族、plan 门禁与声明计量都要问同一个问题；写第二份形态判断，两边迟早给出不同答案。"
    rejected_alternatives = {
        "second_shape_test_in_plan_gate": "plan 门禁自己判断形态，和规则族的判断会在边界用例上分叉。",
    }
    governs = [ref.component("rule_families"), ref.component("lib_contracts").operation("match_mcp_shape")]
}

ael.Decision("web_family_before_mcp_family") {
    title = "web 规则族排在 mcp 之前"
    statement = "内置规则族按 core-internal、web、mcp 的顺序注册，裁决器也按这个顺序询问，带 URL 的调用先命中域名规则。"
    rationale = "mcp 形态判断会把带 server 名的调用整体认领；web 排在后面，域名规则就永远轮不到。"
    rejected_alternatives = {
        "register_mcp_first": "一个带 URL 的 mcp 调用会先被 MCP 规则吃掉，web 的域名 deny 失效。",
    }
    governs = [ref.component("rule_family_seam").operation("register_builtin"), ref.component("modes_approval").operation("gate_tool_call")]
}

ael.Decision("gate_fails_closed") {
    title = "裁决门出错时拦截"
    statement = "tool_call 裁决器自身抛错时返回 block 并写明原因，而不是放行。"
    rationale = "权限门是唯一一道门，出错即放行等于在最不确定的时候给模型 Unlimited 的权限；拦截的代价只是一次可重试的失败。"
    description = "modes.md 的 BH-R7：畸形配置降级不崩溃，但 adjudicator check 抛错时以可读原因拒绝。循环熔断那一段例外，它出错时 fail-open 并记警告。"
    rejected_alternatives = {
        "fail_open_on_adjudicator_error": "一个坏掉的规则文件就能让所有工具调用免检。",
    }
    governs = [ref.component("modes_approval").operation("gate_tool_call"), ref.component("modes_loop_guard").operation("check_loop")]
    motivated_by = [ref.invariant("permission_gate_is_never_skipped")]
}

ael.Decision("thinking_level_single_owner") {
    title = "思考档位只有一个归属"
    statement = "只有 lib/effort-owner.ts 可以调用 pi.setThinkingLevel，优先级是 env 钉死值、会话显式选择、模式 profile、模型默认值。"
    rationale = "模式、用户选择和模型默认值都会想改思考档位，两个地方同时写会互相覆盖，用户看到的档位和实际生效的对不上。"
    description = "P1-EF-07 源码扫描守着 extensions/ 里没有第二处 setThinkingLevel。"
    rejected_alternatives = {
        "let_modes_set_thinking_level": "模式切换与用户选择互相覆盖，现场无法回答「当前档位是谁定的」。",
    }
    governs = [ref.component("effort").operation("apply_thinking_level")]
}

ael.Decision("goal_complete_requires_independent_audit") {
    title = "目标完成要过独立审计"
    statement = "代理声明目标完成时先挂进待确认槽，由独立的 goal-auditor 跑一遍审计，通过才把记录改成 complete。"
    rationale = "模型自己说完成不等于完成；审计用另一条提示词和独立的资源加载复核证据，能把「以为做完了」挡在 complete 之前。"
    description = "审计拒绝时目标停在原状态并收到拒绝理由，代理可以补做后再次声明。"
    rejected_alternatives = {
        "trust_agent_completion": "目标会在证据不足时被标记完成，auto-continue 也就跟着停下。",
        "audit_inside_the_main_loop": "审计要读独立的提示词和证据，放在主循环里会被同一份上下文带偏。",
    }
    governs = [ref.component("goal_audit").operation("run_completion_audit"), ref.component("goal_core").operation("complete")]
    assumes = [ref.assumption("auditor_is_isolated_subagent")]
}

ael.Decision("review_gate_verdict_is_enforced") {
    title = "评审门禁的裁决必须被执行"
    statement = "review 的 gate 评审者按阈值与裁决策略算出 approve 或 block，enforceGateOutput 的结果决定报告结论，不可绕过。"
    rationale = "扇出评审的价值在于多个评审者互相校验；如果门的裁决可以被报告阶段改写，门就只是装饰。"
    description = "verdictPolicy 有 strict 与 legacy 两种，threshold 默认 8；gate 关闭时不跑门，报告里明示。"
    rejected_alternatives = {
        "let_report_override_gate": "报告可以写 approve 而门说 block，读者无法判断该信谁。",
    }
    governs = [ref.component("review_gate").operation("enforce_gate"), ref.component("review_report").operation("build_report")]
}

ael.Decision("economy_gates_by_compat_probe") {
    title = "经济层按探针降级"
    statement = "action-fusion 与 observation-pack 启动时用 lib/pi-compat.ts 探测宿主能力，不满足就带警告降级，不阻塞会话。"
    rationale = "这两个模块依赖宿主的导出形状，宿主升级后形状一变就可能出错；让它们挡住整个会话，比少省一点 token 代价大得多。"
    rejected_alternatives = {
        "hard_fail_when_probe_fails": "pi 一升级会话就起不来，用户连 pi 都用不了。",
        "no_probe": "形状对不上时错误会在第一次工具调用时才冒出来，更难定位。",
    }
    governs = [ref.component("action_fusion"), ref.component("observation_pack"), ref.component("observation_pack").operation("project_context")]
    motivated_by = [ref.invariant("fail_open_projections")]
    assumes = [ref.assumption("probe_sees_host_exports")]
}

ael.Decision("observation_pack_projects_context_only") {
    title = "observation-pack 只投影 context"
    statement = "observation-pack 只改发给模型的 context 投影层，把超过 10 KiB 的纯文本工具结果换成指针与摘录，历史一条不改。"
    rationale = "改历史会破坏转录、压缩与恢复的正确性；只改投影，任何一次替换都可以由 session_recall 原样读回。"
    description = "THRESHOLD_BYTES 是 10 KiB，同一观察前两次仍全量发送，第三次起才替换；现场回测节省 19.1% 上下文，召回率 0.3%。"
    rejected_alternatives = {
        "rewrite_tool_results_in_place": "转录与压缩都会读到残缺的结果，恢复会话后模型看到的历史和当时不一致。",
        "lower_threshold_to_1k": "占位本身也占 token，小结果替换后反而更贵；10 KiB 正好在拐点上。",
    }
    governs = [ref.component("observation_pack").operation("project_context"), ref.component("observation_pack").state("projection")]
    motivated_by = [ref.invariant("observation_pack_never_edits_history")]
}

ael.Decision("windows_uses_taskkill_tree_kill") {
    title = "原生 Windows 用 taskkill 结束进程树"
    statement = "Windows 上没有进程组，后台任务与评审子进程一律用 taskkill /T /F 结束整棵进程树，不区分 SIGTERM 与 SIGKILL。"
    rationale = "控制台进程没有优雅终止可言，两种信号在 Windows 上是同一个调用；不成树地杀会留下孤儿占着日志句柄。"
    description = "taskkill 从 %SystemRoot%\\System32 取，避免被 PATH 劫持；删除日志文件前先关句柄，否则 EBUSY / EPERM。"
    rejected_alternatives = {
        "send_sigterm_then_sigkill": "Windows 控制台进程收不到 SIGTERM，两步等于一步还要多等。",
        "kill_by_pid_only": "cmd.exe 起的子进程会活下来，继续往日志里写。",
    }
    governs = [ref.component("bg_shell_core").operation("stop_task"), ref.component("bg_shell_kill").operation("kill_group"), ref.component("review_run_cmd").operation("run_reviewer_cmd"), ref.component("bg_shell_launch").operation("launch_task")]
    assumes = [ref.assumption("taskkill_is_available_on_windows")]
}

# ---------- 权衡 ----------

ael.Measure("ledger_chars") {
    unit = "chars"
    title = "ledger 字符数"
    statement = "一份压缩 ledger 渲染后的字符数，上限由 lib/context-budget.ts 的 COMPACTION_LEDGER_MAX 钉住。"
    scope = [ref.component("compaction_ledger")]
}

ael.Measure("rules_chars") {
    unit = "chars"
    title = "规则注入字符数"
    statement = "渲染后的规则块字符数，上限 RULES_MAX。"
    scope = [ref.component("rules")]
}

ael.Measure("notes_index_chars") {
    unit = "chars"
    title = "笔记索引字符数"
    statement = "注入 system prompt 的笔记索引字符数，上限 MEMORY_INDEX_MAX。"
    scope = [ref.component("notes")]
}

ael.Measure("steer_chars") {
    unit = "chars"
    title = "动态 steer 字符数"
    statement = "随回合注入的动态 steer 文本字符数，上限 DYNAMIC_STEER_MAX。"
    scope = [ref.component("modes_adjudicator"), ref.component("modes_permissions"), ref.component("modes_bash_path"), ref.component("modes_approval"), ref.component("goal_core")]
}

ael.Measure("bg_log_bytes") {
    unit = "bytes"
    title = "单个后台日志字节数"
    statement = "一个后台任务日志文件的大小，超过 5 MiB 轮转，最多保留 5 代。"
    scope = [ref.component("bg_shell_logs")]
}

ael.Measure("context_tokens_ratio") {
    unit = "ratio"
    title = "上下文占用比例"
    statement = "当前上下文 token 数除以模型窗口，compaction 用它判断预计算与提议的时机。"
    scope = [ref.component("compaction_controller")]
}

ael.Tradeoff("completion_steer_vs_hold") {
    title = "完成消息 steer 注入与压到 run 结束"
    statement = "后台完成消息以 steer 在当前 run 的下一次模型请求前注入，模型在同一轮里就把结果消化掉；代价是 busy 时少了合批的余地，所以同一 tick 的多个完成仍合成一条。"
    rationale = "pi 的 agent loop 在下一次模型请求前只消费一次 steering 队列，同 tick 合批是免费的；但为了合批而压到 settle 就会多开一轮。"
    via = [ref.component("bg_shell_notify").operation("report_completion"), ref.component("bg_shell_core").operation("poll")]
    sides = [
        ael.TradeoffSide { item = ref.invariant("completion_wakes_one_run"), direction = "improves", explanation = "tick 末尾统一 flush，忙碌与空闲同一条路，不会多开 run。" }
        ael.TradeoffSide { item = ref.requirement("background_shell_without_polling"), direction = "degrades", explanation = "一个 tick 内早退出的任务最多等两秒才被模型知道。", measures = [ref.measure("bg_log_bytes")] }
    ]
}

ael.Tradeoff("precompute_vs_token_spend") {
    title = "预计算压缩与 token 花费"
    statement = "在 0.6 比例就预计算摘要能省下应用时的等待，代价是每次预计算多一次摘要模型调用。"
    rationale = "预计算算出的候选有 45% 的目标后比例，等到 0.75 才提议；算早了可能被别的路径抢先而作废。"
    via = [ref.component("compaction_controller").operation("precompute"), ref.component("compaction_controller").config("mode")]
    sides = [
        ael.TradeoffSide { item = ref.requirement("compaction_ledger_survives_summary"), direction = "improves", explanation = "到应用点时候选已经在手，压缩不用阻塞回合。", measures = [ref.measure("context_tokens_ratio")] }
        ael.TradeoffSide { item = ref.requirement("context_is_spent_wisely"), direction = "degrades", explanation = "每次预计算都是一次完整的摘要模型调用，与经济层控制上下文占用的目标相反。" }
    ]
    assumes = [ref.assumption("summary_model_is_cheaper_than_the_main_model")]
}

ael.Tradeoff("classifier_spend_vs_fewer_prompts") {
    title = "classifier 花费与少弹窗"
    statement = "auto 档用 classifier 复核高风险命令要花一次模型调用，换来的是用户少被打断。"
    rationale = "tier-2 的白名单直接放行不花钱；只有 tier-3 才交 classifier，而且 classifier 失败或连续拒绝后退回弹窗。"
    via = [ref.component("modes_auto").operation("classify_tier3"), ref.component("modes_auto").state("denial_tracking")]
    sides = [
        ael.TradeoffSide { item = ref.requirement("cc_style_permission_modes"), direction = "improves", explanation = "auto 档能放行大多数低风险调用，用户只在真有风险时被问。" }
        ael.TradeoffSide { item = ref.requirement("context_is_spent_wisely"), direction = "degrades", explanation = "每次 tier-3 复核都是一次带转录的模型调用，比一次弹窗贵得多。" }
    ]
}

ael.Tradeoff("ledger_degrade_vs_refuse") {
    title = "ledger 超限降级与拒绝"
    statement = "ledger 超过行数或字符上限时按级降级（先折叠再只留指针）而不是拒绝整份压缩；代价是降级后的 directive 细节变少，模型接上时要多花一次读 ledger。"
    rationale = "12 000 字符的上限是压缩收益与指令保真的平衡点；超限走六级降级阶梯而不是拒绝。"
    via = [ref.component("compaction_ledger").operation("render_ledger"), ref.measure("ledger_chars")]
    sides = [
        ael.TradeoffSide { item = ref.requirement("compaction_ledger_survives_summary"), direction = "improves", explanation = "goal 与 flow 的 directive 都带状态与指针，压缩后能继续推进。" }
        ael.TradeoffSide { item = ref.invariant("context_budgets_hold"), direction = "degrades", explanation = "directive 多一行，留给摘要和对话的空间就少一行。", measures = [ref.measure("ledger_chars")] }
    ]
}

ael.Tradeoff("observation_savings_vs_recall") {
    title = "观察打包的节省与召回"
    statement = "observation-pack 把大结果换成指针能省上下文，代价是模型需要时得再花一次工具调用读回。"
    rationale = "现场回测节省 19.1% 上下文而召回率只有 0.3%，说明绝大多数大结果不会被再看。"
    via = [ref.component("observation_pack").operation("project_context"), ref.component("observation_pack").operation("register_recall_tool")]
    sides = [
        ael.TradeoffSide { item = ref.requirement("context_is_spent_wisely"), direction = "improves", explanation = "超过 10 KiB 的结果从第三次起不再全量发送。" }
        ael.TradeoffSide { item = ref.requirement("tool_results_stay_reachable"), direction = "degrades", explanation = "被替换的结果要经 session_recall 才能读回，多一次往返。" }
    ]
}

ael.Tradeoff("fused_queue_vs_command_isolation") {
    title = "then_run 合批与命令隔离"
    statement = "then_run 把多个文件变更与一条命令融合同一轮，减少往返；代价是命令失败时前面排队的变更已经落盘。"
    rationale = "action-fusion 在执行命令前断言目标文件没被别的调用改过，并用文件队列把同一目标的写合并；失败时返回结构化结果让模型自己决定是否重跑。"
    via = [ref.component("action_fusion").operation("execute_mutation_then_run"), ref.component("action_fusion").state("file_queue")]
    sides = [
        ael.TradeoffSide { item = ref.requirement("context_is_spent_wisely"), direction = "improves", explanation = "同一目标的三次编辑合成一次写，再跑一条命令。" }
        ael.TradeoffSide { item = ref.requirement("tool_results_stay_reachable"), direction = "degrades", explanation = "命令失败后没有自动回滚，已写入的变更留在工作区。" }
    ]
}

# ---------- 假设 ----------

ael.Assumption("pi_loop_consumes_steer_in_run") {
    title = "pi 在同一个 run 里消化 steer"
    statement = "pi 的 agent loop 在还有待处理的 steering 消息时会继续转，steer 进来的通知不会另起一个 run。"
    description = "pi 1.10.0 的 agent loop 内层条件是有工具调用或有待处理消息就继续；完成消息靠这一点只产生一个 agent_end。"
    if_broken = "完成消息又会在 run 结束后多开一轮，CodeIsland 这类 hook 驱动的 UI 重新出现双完成通知。"
}

ael.Assumption("subagent_env_is_host_produced") {
    title = "子代理环境变量由宿主产生"
    statement = "PI_SUBAGENT_* 环境变量由 pi-subagents 产生，core 只读不写。"
    description = "PERMISSION_MODES_INHERITED_MODE 只有和 PI_SUBAGENT_CHILD=1 同时出现才生效，单独出现会被忽略。"
    if_broken = "子会话会继承到不该继承的模式，或者在测试里误读继承值，让「忽略无效模式」这类用例误红。"
}

ael.Assumption("agent_dir_moves_with_host") {
    title = "agent 目录跟着宿主走"
    statement = "core 写的每一个路径都经 lib/agent-dir.ts 的 coreAgentDir，--agent-dir 或 PI_CODING_AGENT_DIR 搬家时 core 跟着走。"
    if_broken = "用户换一个 agent 目录启动 pi，core 仍写到 ~/.pi/agent，设置与日志散落在两处。"
}

ael.Assumption("forwarded_asks_arrive_as_files") {
    title = "子代理的权限请求以文件到达"
    statement = "pi-subagents 把子会话的权限请求写进 agent 目录下的转发目录，core 的转发响应器轮询这个目录并把裁决写回去。"
    description = "轮询间隔 250 ms，整体超时 600 s；父会话不在线时请求留在目录里直到超时。"
    if_broken = "子会话的权限请求得不到回应，要么卡到超时，要么退回子会话自己的裁决。"
}

ael.Assumption("summary_model_is_cheaper_than_the_main_model") {
    title = "摘要模型比主模型便宜"
    statement = "compaction 的摘要模型由用户单独配置，缺省为空时退回宿主的原生压缩。"
    description = "summaryModel 为空时不走预计算，只记录指标。"
    if_broken = "预计算的花费超过它省下的等待，compaction 的 mode 应该退回 shadow。"
}

ael.Assumption("settings_files_are_user_owned") {
    title = "设置文件归用户所有"
    statement = "agent 目录下的 JSON 设置由用户手工维护，core 只在用户明确操作时写入，读到坏文件一律回 fallback。"
    description = "writeJsonAtomic 只在 addPermissionRule、保存 fast mode、保存评审配置这几处被调用。"
    if_broken = "core 开始静默改写用户文件，用户的注释与键序丢失，设置不可审计。"
}

# ---------- 约束 ----------

ael.Constraint("context_budget_chars") {
    category = "resource"
    title = "上下文注入预算"
    statement = "规则、笔记索引、动态 steer 与 ledger 四类注入各有字符上限，生产方按常量钳制。"
    description = "lib/context-budget.ts：RULES_MAX 40 000、MEMORY_INDEX_MAX 25 000、DYNAMIC_STEER_MAX 8 000、COMPACTION_LEDGER_MAX 12 000。"
    scope = [ref.component("rules"), ref.component("notes"), ref.component("compaction_ledger"), ref.component("modes_adjudicator"), ref.component("modes_permissions"), ref.component("modes_bash_path"), ref.component("modes_approval"), ref.component("goal_core")]
}

ael.Constraint("bg_log_retention") {
    category = "resource"
    title = "后台日志保留"
    statement = "单个后台任务日志超过 5 MiB 轮转，debug 日志保留 5 代，完成后 gzip；任务日志单文件 100 MiB 上限、7 天清理。"
    description = "数字以 bg-shell/logs.ts 与 debug.ts 的常量为准；零 pin 试点不绑定 verifier，所以不写成量化 Bound。"
    scope = [ref.component("bg_shell_logs")]
}

ael.Constraint("bg_block_deadline") {
    category = "resource"
    title = "前台等待上限"
    statement = "bash 的 block 参数缺省 30 秒、最长 600 秒，超过 120 秒仍没结束的命令被转为后台任务。"
    description = "BLOCK_DEFAULT_SECONDS 30、BLOCK_MAX_SECONDS 600；前台超过 120 秒自动 promote 为后台任务并提示模型用 TaskOutput 读。"
    scope = [ref.component("bg_shell_core").operation("start_task"), ref.component("bg_shell_core").operation("wait_for_task")]
}

ael.Constraint("windows_has_no_process_groups") {
    category = "platform"
    title = "Windows 没有进程组"
    statement = "原生 Windows 上进程组、SIGTERM 与信号退出的语义都不存在，起进程、判存活与结束进程树都要走另一套实现。"
    description = "port.ts 按平台构造：POSIX 用进程组信号，win32 用正 pid 探测存活并用 taskkill /T /F 结束；win32 runner 以 argv、stdin、env 三种传输接收命令。"
    scope = [ref.component("bg_shell_launch"), ref.component("bg_shell_kill"), ref.component("review_run_cmd"), ref.component("tooling")]
}

ael.Constraint("pi_extension_api_is_versioned") {
    category = "compatibility"
    title = "pi 扩展接口随版本变"
    statement = "core 依赖的 pi 事件、消息投递与 UI 接口随 pi 版本变化，升级前必须跑 upgrade canary。"
    description = "devDependencies 钉住 pi 版本；economy 两个模块用 pi-compat 探针在运行期兜底。"
    scope = [ref.component("assembly"), ref.component("ui"), ref.component("economy"), ref.component("compaction_controller")]
}

# ---------- 不变量的验证缺口（零 pin：只记守着的套件，不绑定 verifier） ----------

impl.Bind(ref.invariant("bus_snapshot_is_pure_data")) {
    unverified = [impl.Gap { reason = "由 test/contracts/bus-cross-package.test.ts 与 GOAL-STAB-01 / CORE-STAB-01 契约守着；零 pin 试点不绑定 verifier。" }]
}

impl.Bind(ref.invariant("system_prompt_is_session_static")) {
    unverified = [impl.Gap { reason = "由 test/contracts/core-prompt-stability.host.test.ts 与 compaction-goal-lifecycle.test.ts 在真实 AgentSession 上守着；零 pin 试点不绑定 verifier。" }]
}

impl.Bind(ref.invariant("context_budgets_hold")) {
    unverified = [impl.Gap { reason = "由 test/lib/rules-render.test.ts、notes-index-injection.test.ts 与 extensions/compaction/tests/ledger.test.ts 的截断用例守着；零 pin 试点不绑定 verifier。" }]
}

impl.Bind(ref.invariant("observation_pack_never_edits_history")) {
    unverified = [impl.Gap { reason = "由 extensions/economy/observation-pack/tests/context-handler.test.ts 与 projection.test.ts 守着；零 pin 试点不绑定 verifier。" }]
}

impl.Bind(ref.invariant("fail_open_projections")) {
    unverified = [impl.Gap { reason = "由 extensions/economy/*/tests/compat-degrade.test.ts、observation-pack/tests/fail-open-dedup.test.ts 与 test/lib/notes-index-injection.test.ts 守着；零 pin 试点不绑定 verifier。" }]
}

impl.Bind(ref.invariant("completion_wakes_one_run")) {
    unverified = [impl.Gap { reason = "由 extensions/bg-shell/tests/steer-followup.test.ts 守着；零 pin 试点不绑定 verifier。" }]
}

impl.Bind(ref.invariant("user_data_stays_readable")) {
    unverified = [impl.Gap { reason = "由 test/contracts/disk-layout.test.ts（P0-CT-08/09）与 test/lib/settings.test.ts 守着；零 pin 试点不绑定 verifier。" }]
}

impl.Bind(ref.invariant("permission_gate_is_never_skipped")) {
    unverified = [impl.Gap { reason = "由 extensions/modes/*.test.ts 的裁决与路径检查用例、modes/families/p4-families.test.ts 与 tool-call-loop-guard 契约守着；零 pin 试点不绑定 verifier。" }]
}

impl.Bind(ref.invariant("web_family_before_mcp_order")) {
    unverified = [impl.Gap { reason = "由 extensions/modes/families/p4-families.test.ts 的注册顺序用例守着；零 pin 试点不绑定 verifier。" }]
}

impl.Bind(ref.invariant("goal_completion_is_audited")) {
    unverified = [impl.Gap { reason = "由 extensions/goal/tests/goal-auditor.test.ts、goal-audit-flow.test.ts 与 audit-g3.test.ts 守着；零 pin 试点不绑定 verifier。" }]
}

impl.Bind(ref.invariant("review_gate_verdict_is_enforced")) {
    unverified = [impl.Gap { reason = "由 extensions/review/tests/review-run.test.ts 的门禁用例守着；零 pin 试点不绑定 verifier。" }]
}

impl.Bind(ref.invariant("compaction_never_blocks_turn")) {
    unverified = [impl.Gap { reason = "由 test/contracts/compaction-recovery.test.ts、compaction-native.test.ts 与 extensions/compaction/tests/fallback.test.ts 守着；零 pin 试点不绑定 verifier。" }]
}

impl.Bind(ref.invariant("compaction_ledger_survives_apply")) {
    unverified = [impl.Gap { reason = "由 extensions/compaction/tests/ledger.test.ts 与 test/contracts/compaction-*.test.ts 守着；零 pin 试点不绑定 verifier。" }]
}

impl.Bind(ref.invariant("ledger_self_check_only_rendered")) {
    unverified = [impl.Gap { reason = "由 extensions/compaction/tests/ledger.test.ts 的 cap 与自检用例守着；零 pin 试点不绑定 verifier。" }]
}

ael.Tradeoff("fail_open_projection_vs_strict") {
    title = "投影失败放行与严格失败"
    statement = "notes 索引注入、observation-pack 投影与 action-fusion 融合出错时原样放行并记警告，而不是让整个 turn 失败。"
    rationale = "这些模块都是省上下文的增强，不是权限或数据完整性的一部分；为了它们拦住用户的回合不值得。"
    sides = [
        ael.TradeoffSide { item = ref.requirement("smart_compaction_without_blocking"), direction = "improves", explanation = "回合永远不被增强层的故障拖住。" }
        ael.TradeoffSide { item = ref.requirement("context_is_spent_wisely"), direction = "degrades", explanation = "静默降级意味着索引没注入、大结果没被替换时没人察觉，只能去日志里找。" }
    ]
    via = [ref.component("notes").operation("inject_index"), ref.component("observation_pack").operation("project_context")]
    assumes = [ref.assumption("settings_files_are_user_owned")]
}

ael.Tradeoff("fail_closed_gate_vs_fail_open") {
    title = "裁决门出错拦截与放行"
    statement = "tool_call 裁决器自身抛错时返回 block 并写明原因，而不是放行。"
    rationale = "裁决门是唯一一道权限门，它出错时放行等于把权限交给了一个坏掉的状态；拦住的代价只是用户看到一次可解释的失败。"
    sides = [
        ael.TradeoffSide { item = ref.requirement("cc_style_permission_modes"), direction = "improves", explanation = "宿主形状变化或规则解析出错时，最坏结果是没有放行而不是误放行。" }
        ael.TradeoffSide { item = ref.requirement("goal_mode_keeps_going"), direction = "degrades", explanation = "宿主升级后裁决器可能把合法调用也拦住，目标模式的自动续跑会被卡住，直到用户介入。" }
    ]
    via = [ref.component("modes_approval").operation("gate_tool_call")]
    assumes = [ref.assumption("probe_sees_host_exports")]
}

ael.Tradeoff("session_static_prompt_vs_dynamic") {
    title = "system prompt 会话内静态与动态状态"
    statement = "system prompt 只放会话级静态配置，模式切换、目标状态变化等一律走只追加的 pi-modes-event / pi-goal-event custom 消息。"
    rationale = "pi 的 system prompt 在会话内静态，改它会让契约测试、回放与压缩全部失真；custom 消息是 pi 认可的时变状态载体。"
    sides = [
        ael.TradeoffSide { item = ref.requirement("one_package_one_entry"), direction = "improves", explanation = "工具集与提示词在各模式下恒定，契约可以钉在真实 AgentSession 上。" }
        ael.TradeoffSide { item = ref.requirement("context_is_spent_wisely"), direction = "degrades", explanation = "每次模式或目标变化都要多一条消息，长会话里这些事件累积占用上下文。" }
    ]
    via = [ref.component("modes_approval").operation("set_mode"), ref.component("goal_core").operation("announce")]
    assumes = [ref.assumption("pi_loop_consumes_steer_in_run")]
}

ael.Tradeoff("economy_probe_degrade_vs_hard_fail") {
    title = "经济层探针降级与硬失败"
    statement = "action-fusion 与 observation-pack 启动时探测宿主能力，不满足就带警告降级为 noop，而不是让整个包加载失败。"
    rationale = "装配入口里一个工厂抛错会让后面的工厂都不再装配，经济层绝不能拖垮权限门、goal 这些核心模块。"
    sides = [
        ael.TradeoffSide { item = ref.requirement("one_package_one_entry"), direction = "improves", explanation = "pi 升级后包仍然加载，核心模块照常工作。" }
        ael.TradeoffSide { item = ref.requirement("context_is_spent_wisely"), direction = "degrades", explanation = "经济层的功能可能悄悄消失，直到有人看 diag 日志才发现。" }
    ]
    via = [ref.component("action_fusion").operation("register_then_run"), ref.component("observation_pack").operation("project_context")]
    assumes = [ref.assumption("probe_sees_host_exports")]
}

ael.Assumption("probe_sees_host_exports") {
    title = "探针能从宿主导出看到版本与函数形状"
    statement = "pi-compat 的探针假设宿主在扩展 API 上导出版本号与 core 用到的函数，形状不对就视为不兼容。"
    if_broken = "经济层的两个子模块会被错误地降级（探针误判不兼容）或错误地启用（探针漏判），后者会在 context 事件里抛错，由 fail-open 兜住。"
}

ael.Assumption("taskkill_is_available_on_windows") {
    title = "原生 Windows 自带 taskkill"
    statement = "结束进程树依赖 Windows 自带的 taskkill /T /F；它不存在时任务只能等超时。"
    if_broken = "Windows 上结束任务只能等进程自己超时退出，TaskStop 会报 stuck。"
}

ael.Assumption("auditor_is_isolated_subagent") {
    title = "goal-auditor 跑在独立子代理里"
    statement = "完成审计假设 goal-auditor 是看不到主代理上下文的独立子代理，否则审计没有独立性。"
    if_broken = "审计通过不再有独立性，目标可能在未被真正核对的情况下被标记 complete。"
}

ael.Constraint("frozen_session_surface") {
    category = "compatibility"
    title = "会话条目与磁盘布局冻结"
    statement = "session entry 类型（P0-CT-08）与 agent 目录下的磁盘布局（P0-CT-09）是冻结面，既有用户数据必须永远能被新版本原样读取。"
    scope = [ref.component("lib_platform"), ref.component("goal_storage"), ref.component("compaction_controller"), ref.component("bg_shell_logs"), ref.component("observation_pack")]
}

ael.Constraint("console_free_runtime") {
    category = "policy"
    title = "运行时代码不用 console"
    statement = "extensions/ 与 lib/ 里的运行时代码不得调用 console.*，诊断一律走 lib/diag.ts；pi 没有扩展日志器，console 会落到全屏编辑器上。"
    scope = [ref.component("lib"), ref.component("bus"), ref.component("ui"), ref.component("modes"), ref.component("goal"), ref.component("review"), ref.component("rules"), ref.component("protected_writes"), ref.component("notes"), ref.component("bg_shell"), ref.component("compaction"), ref.component("economy"), ref.component("effort")]
}

ael.Constraint("single_thinking_level_owner") {
    category = "policy"
    title = "思考档位只有一个归属"
    statement = "extensions/ 里只有 lib/effort-owner.ts 可以调用 pi.setThinkingLevel；P1-EF-07 的源码扫描在 check 里守着这一点。"
    scope = [ref.component("effort"), ref.component("modes_permissions"), ref.component("lib_contracts")]
}

ael.Constraint("native_windows_process_tree") {
    category = "platform"
    title = "原生 Windows 的路径与进程树一致"
    statement = "路径比较在 win32 下折叠大小写并兼容两种分隔符，带引号的反斜杠按字面量解析；进程树用 taskkill /T /F 结束；门禁脚本跑 JS 入口而不是 .cmd。"
    scope = [ref.component("modes_bash_path"), ref.component("bg_shell_launch"), ref.component("bg_shell_kill"), ref.component("review_run_cmd"), ref.component("lib_platform"), ref.component("tooling")]
}
