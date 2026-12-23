import ael
import ael.impl
import ael.ref

# ---------- 父组件：bg-shell ----------

ael.Component("bg_shell") {
    satisfies = [ref.requirement("background_shell_without_polling"), ref.requirement("native_windows_parity")]
    title = "后台 Shell 任务 bg-shell"
    statement = "extensions/bg-shell 让 bash 命令在后台运行，完成后把结果作为一条消息送回模型，模型不必轮询。"
    description = "五个子模块：核心（bash / TaskOutput / TaskStop / TaskList 工具、任务表与轮询器、前台等待）、启动（日志句柄、跨平台端口、win32 runner）、日志（读写、轮转、清理、脱敏）、结束（进程组与 taskkill）、通知（完成消息与 stall 看门狗）。"
    implements = [ref.interface("pi_extension_api"), ref.interface("bg_shell_log_protocol")]
    forbids = [
        ael.Forbid(ref.component("modes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("goal")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("compaction")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("review")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("economy")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("effort")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("rules")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("notes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("protected_writes")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("assembly")) { per = [ref.decision("modules_couple_through_the_bus")] }
        ael.Forbid(ref.component("tooling")) { per = [ref.decision("modules_couple_through_the_bus")] }
    ]
}

ael.Component("bg_shell_core") {
    parent = ref.component("bg_shell")
    visibility = "public"
    runtime = "pi 进程内的扩展工厂"
    title = "任务核心 bg_shell_core"
    statement = "核心注册 bash（带 background、waitFor、timeout）、TaskOutput、TaskStop、TaskList 四个工具，维护任务表与轮询器，并负责前台等待与自动转后台。"
    description = "index.ts 是工厂与工具注册；bg.ts 接管 bash 工具并在 tool_result 上回报；registry.ts 是任务表（Task 的 pid、日志游标、notified、ready）与两秒一次的轮询器；foreground.ts 的 runForeground 处理前台执行，超过 PROMOTE_MS 120 秒自动转后台并提示 ctrl+shift+b；output.ts 按游标增量读日志；status-entry.ts 追加 cc-core-bg-shell-task 显示条目。"
    uses = [
        ael.Use(ref.component("bg_shell_kill")) { purpose = "import 依赖" }
        ael.Use(ref.component("bg_shell_launch")) { purpose = "import 依赖" }
        ael.Use(ref.component("bg_shell_logs")) { purpose = "import 依赖" }
        ael.Use(ref.component("bg_shell_notify")) { purpose = "import 依赖" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "ExtensionAPI、事件、pi-tui 与模型能力" }
        ael.Use(ref.component("typebox")) { purpose = "工具入参 schema" }
        ael.Use(ref.component("ui")) { purpose = "通知与弹窗的终端出口" }
    ]
    consumes = [ref.interface("pi_extension_api")]
}

ael.Component("bg_shell_launch") {
    parent = ref.component("bg_shell")
    visibility = "internal"
    runtime = "起子进程"
    title = "启动 bg-shell_launch"
    statement = "启动先以独占方式建日志文件再起子进程：POSIX 直接 spawn 并设进程组，原生 Windows 经 win32 runner 用 argv、stdin 或 env 传输命令。"
    description = "launch.ts 的 launch / launchRunner 管日志句柄（0600，失败先关句柄再删日志）与 CC_CORE_BG_SPEC；port.ts 的 createPort(platform) 是跨平台进程端口（groupAlive、signalGroup、killTree）；pipefail.ts 决定哪些命令需要加 pipefail；win32-runner.mjs 写 EXIT / GONE 标记并在孤儿时 taskkill 整棵树。"
    uses = [
        ael.Use(ref.component("bg_shell_logs")) { purpose = "日志路径与句柄", via = [ref.interface("bg_shell_log_protocol")] }
        ael.Use(ref.component("lib_platform")) { purpose = "agent-dir、fs-retry、win32-process" }
        ael.Use(ref.component("node_runtime")) { purpose = "child_process、fs、path、url" }
        ael.Use(ref.component("pi_host")) { purpose = "版本与 shell 配置" }
    ]
    implements = [ref.interface("bg_shell_log_protocol")]
}

ael.Component("bg_shell_logs") {
    parent = ref.component("bg_shell")
    visibility = "internal"
    runtime = "同一个进程里的文件读写"
    title = "日志 bg-shell_logs"
    statement = "日志子模块负责任务日志的创建、增量读取、gzip、按大小与天数清理，以及调试日志的轮转与终端转义序列脱敏。"
    description = "logs.ts 的目录权限 0700、owner.pid 标记、单个日志 100 MiB 上限与 7 天清理；logview.ts 以 64 KiB 块读末尾 16 行；debug.ts 的 cc-core bg-shell 调试日志 5 MiB 轮转、保留 5 代；sanitize.ts 剥掉 ANSI 转义。"
    uses = [
        ael.Use(ref.component("bg_shell_core")) { purpose = "任务表与日志路径" }
        ael.Use(ref.component("bg_shell_launch")) { purpose = "进程端口判存活" }
        ael.Use(ref.component("bg_shell_notify")) { purpose = "stall 判断读末尾" }
        ael.Use(ref.component("lib_platform")) { purpose = "agent-dir 与诊断" }
        ael.Use(ref.component("node_runtime")) { purpose = "fs、stream/promises、zlib" }
    ]
    implements = [ref.interface("bg_shell_log_protocol")]
}

ael.Component("bg_shell_kill") {
    parent = ref.component("bg_shell")
    visibility = "internal"
    runtime = "同一个进程里的异步函数"
    title = "结束 bg_shell_kill"
    statement = "结束子模块按平台结束进程树：POSIX 先 SIGTERM 等 3 秒再 SIGKILL 等 1 秒，原生 Windows 一律 taskkill /T /F。"
    description = "kill.ts 的 killGroup 返回 gone、stopped 或 stuck；killGroupNow 跳过宽限；killShellTasks 在会话结束时清理全部任务。"
    uses = [
        ael.Use(ref.component("bg_shell_launch")) { purpose = "import 依赖" }
    ]
}

ael.Component("bg_shell_notify") {
    parent = ref.component("bg_shell")
    visibility = "internal"
    runtime = "同一个进程里的纯函数与发送"
    title = "通知 bg_shell_notify"
    statement = "通知子模块把到期的完成合成一条 steer 消息，45 秒无输出增长且末行像提示时发一次 stall 提醒，并在发送成功后追加状态行。"
    description = "notify.ts 的 sendCompletion / sendCompletions / sendStall 都用 deliverAs steer 与 triggerTurn；taskLine 与 completionText 是冻结的消息文本；looksLikePrompt 识别交互提示。"
    uses = [
        ael.Use(ref.component("bg_shell_core")) { purpose = "import 依赖" }
        ael.Use(ref.component("bg_shell_logs")) { purpose = "import 依赖" }
    ]
}

impl.Bind(ref.component("bg_shell_core")) {
    owns = [
        impl.glob("extensions/bg-shell/index.ts", "扩展工厂与工具注册")
        impl.glob("extensions/bg-shell/bg.ts", "接管 bash 工具")
        impl.glob("extensions/bg-shell/registry.ts", "任务表与轮询器")
        impl.glob("extensions/bg-shell/foreground.ts", "前台执行与自动转后台")
        impl.glob("extensions/bg-shell/output.ts", "增量读日志")
        impl.glob("extensions/bg-shell/status-entry.ts", "显示条目")
    ]
}

impl.Bind(ref.component("bg_shell_launch")) {
    owns = [
        impl.glob("extensions/bg-shell/launch.ts", "启动与日志句柄")
        impl.glob("extensions/bg-shell/port.ts", "跨平台进程端口")
        impl.glob("extensions/bg-shell/pipefail.ts", "pipefail 判定")
        impl.glob("extensions/bg-shell/win32-runner.mjs", "原生 Windows runner")
    ]
}

impl.Bind(ref.component("bg_shell_logs")) {
    owns = [
        impl.glob("extensions/bg-shell/logs.ts", "任务日志")
        impl.glob("extensions/bg-shell/logview.ts", "读末尾")
        impl.glob("extensions/bg-shell/debug.ts", "调试日志")
        impl.glob("extensions/bg-shell/sanitize.ts", "ANSI 脱敏")
    ]
}

impl.Bind(ref.component("bg_shell_kill")) {
    owns = [impl.glob("extensions/bg-shell/kill.ts", "结束进程树")]
}

impl.Bind(ref.component("bg_shell_notify")) {
    owns = [impl.glob("extensions/bg-shell/notify.ts", "完成消息与 stall 看门狗")]
}

# ---------- 操作 ----------

ael.Operation(ref.component("bg_shell_core"), "start_task") {
    interface = ref.interface("pi_extension_api")
    title = "启动后台任务"
    statement = "bash 带 background 时先打开日志文件再起子进程，任务登记进 registry 并由轮询器盯着；不带 background 时在前台跑，超过 120 秒自动转后台。"
    description = "超时 timeout 缺省 30 秒、最长 600 秒；转后台后给模型一行提示去 TaskOutput 读；tool_result 上把任务 id 与状态回报。"
    pre = ["命令非空，cwd 存在且可进入"]
    post = ["返回任务 id（后台）或最终输出（前台）；注册表里有一条 running 的任务"]
    errors = {
        "spawn_failed": "子进程起不来：先关日志句柄再删日志，把原始错误抛回模型",
        "cwd_invalid": "工作目录不存在或不是目录：不起任务",
    }
    writes = [ref.component("bg_shell_core").state("task")]
    satisfies = [ref.requirement("background_shell_without_polling"), ref.requirement("native_windows_parity")]
    preserves = [ref.invariant("completion_wakes_one_run")]
    calls = [
        ref.component("bg_shell_launch").operation("launch_task"), ref.component("bg_shell_core").operation("poll"), ref.component("bg_shell_core").operation("wait_for_task"),
    ]

}

ael.Operation(ref.component("bg_shell_launch"), "launch_task") {
    interface = ref.interface("bg_shell_log_protocol")
    title = "起子进程"
    statement = "launch 先以独占方式创建日志文件（0600），再按平台起子进程并把 stdout 与 stderr 指到同一个句柄。"
    description = "POSIX 直接 spawn sh 并放进新进程组；原生 Windows 起 win32 runner，命令经 CC_CORE_BG_SPEC 以 argv、stdin 或 env 之一传输，runner 写 EXIT 与 GONE 标记并在孤儿时 taskkill。"
    calls = [ref.component("bg_shell_logs").operation("open_log")]
    pre = ["日志目录已建好，权限 0700"]
    post = ["子进程 pid 与日志句柄交回调用方"]
    errors = {
        "log_open_failed": "日志文件已存在或无权限：不起进程",
        "spawn_failed": "spawn 抛错：closeFd 后 rmSync 日志，原错误上抛",
    }
    effects = { has = ["io"], forbids = [] }
    satisfies = [ref.requirement("native_windows_parity")]
}

ael.Operation(ref.component("bg_shell_launch"), "discard_open_log") {
    title = "丢弃没用的日志文件"
    statement = "launchRunner 起子进程失败时先 closeFd 关掉日志句柄，再删掉刚建的空日志，把原始错误抛回模型。"
    pre = ["日志文件已创建，子进程没起来"]
    post = ["句柄已关，空日志已删"]
    effects = { has = ["io"], forbids = [] }
}

ael.Operation(ref.component("bg_shell_core"), "wait_for_task") {
    title = "等待任务结束"
    statement = "TaskOutput 带 block 时 awaitTaskEnd 每 250 ms 看一次任务是否结束，直到结束、超时或被取消。"
    description = "前台执行也走这里：超过 120 秒转后台，转之前先给 ctrl+shift+b 提示。"
    calls = [ref.component("bg_shell_core").operation("read_output"), ref.component("bg_shell_core").operation("poll")]
    pre = ["任务存在"]
    post = ["任务终态，或超时后仍为 running 的说明"]
    errors = {
        "timeout": "超过 timeout 仍 running：返回当前输出并说明仍在跑",
        "aborted": "调用被取消：抛出 aborted",
    }
    effects = { has = ["blocking"], forbids = [] }
    reads = [ref.component("bg_shell_core").state("task")]
}

ael.Operation(ref.component("bg_shell_core"), "poll") {
    title = "轮询任务"
    statement = "轮询器每两秒看一次进程是否退出、日志是否停止增长，把到期的完成合批发消息；没有待发项时停止轮询。"
    description = "refresh 经进程端口判存活并读日志标记；轮询器只在有 running 或待发任务时活着。"
    calls = [
        ref.component("bg_shell_logs").operation("read_tail"), ref.component("bg_shell_notify").operation("report_completion"), ref.component("bg_shell_notify").operation("stall_watchdog"),
    ]
    writes = [ref.component("bg_shell_core").state("task")]
}

ael.Operation(ref.component("bg_shell_core"), "read_output") {
    title = "读取任务输出"
    statement = "TaskOutput 按游标增量读日志，读到终态就认领这条完成消息。"
    description = "output.ts 从上次游标读到末尾，超过上限只给尾部并说明截断；status-entry 的状态行与之配对。"
    calls = [ref.component("bg_shell_logs").operation("read_tail"), ref.component("bg_shell_notify").operation("claim_completion")]
    pre = ["任务存在"]
    post = ["新输出的文本与当前状态"]
    reads = [ref.component("bg_shell_core").state("task")]
}

ael.Operation(ref.component("bg_shell_core"), "list_tasks") {
    title = "列出任务"
    statement = "TaskList 先列运行中的，再按启动时间列已结束的；x 参数询问后结束任务并再列一次。"
    reads = [ref.component("bg_shell_core").state("task")]
}

ael.Operation(ref.component("bg_shell_core"), "append_status_entry") {
    title = "追加状态行"
    statement = "appendStatusEntry 追加一条 display-only 的 cc-core-bg-shell-task 会话条目，TUI 把它渲染成伪工具行。"
    description = "条目不进模型上下文；已追加过的任务不再追加，用户 kill 写真实终态。"
    calls = [ref.component("ui").operation("notify")]
    effects = { has = ["io"], forbids = [] }
    preserves = [ref.invariant("system_prompt_is_session_static")]
}

ael.Operation(ref.component("bg_shell_core"), "stop_task") {
    title = "停止任务"
    statement = "registry.ts 的 killTask 是 TaskStop 的处理器：结束整个进程树，等一秒确认日志标记，再写 killed 状态行并归档日志；超时与会话结束也走这里。"
    description = "结束进程树交给 bg_shell_kill；三种结局 gone、stopped、stuck 写进状态行；deadline 到了也走这里。"
    pre = ["任务处于 running 且 pid 大于 1"]
    post = ["任务改为 killed，状态行写 killed by user 或 timed out"]
    errors = {
        "stuck": "SIGKILL 后进程组仍存活：记 stuck 并停止等待",
        "already_ended": "任务已结束：不写 killed，只补真实终态",
    }
    effects = { has = ["io"], forbids = [] }
    writes = [ref.component("bg_shell_core").state("task")]
    satisfies = [ref.requirement("native_windows_parity")]
    calls = [ref.component("bg_shell_kill").operation("kill_group"), ref.component("bg_shell_core").operation("append_status_entry"), ref.component("bg_shell_logs").operation("gzip_and_cleanup")]
}

ael.Operation(ref.component("bg_shell_core"), "kill_all_tasks") {
    title = "会话结束时清理任务"
    statement = "killShellTasks 在会话 shutdown 时结束所有仍在跑的任务并写 killed 状态，后台进程不比会话活得久。"
    description = "session_shutdown 的 reload 除外；startTask 失败路径的 finally 也会调它。"
    calls = [ref.component("bg_shell_core").operation("stop_task")]
    effects = { has = ["io"], forbids = [] }
}

ael.Operation(ref.component("bg_shell_kill"), "kill_group") {
    title = "结束进程树"
    statement = "killGroup 对进程组先 SIGTERM 等 3 秒（CC_CORE_BG_GRACE_MS 可调）再 SIGKILL 等 1 秒，killGroupNow 跳过宽限；原生 Windows 一律 taskkill /T /F。"
    description = "每 100 ms 看一次进程组是否还在；返回 gone、stopped 或 stuck，pid 不大于 1 的拒绝发信号。"
    pre = ["pid 是大于 1 的整数"]
    post = ["gone、stopped 或 stuck 三种结局之一"]
    errors = {
        "stuck": "SIGKILL 后进程组仍存活：记 stuck 并停止等待",
    }
    effects = { has = ["io"], forbids = [] }
    satisfies = [ref.requirement("native_windows_parity")]
}

ael.Operation(ref.component("bg_shell_notify"), "report_completion") {
    title = "投递完成消息"
    statement = "任务退出后发一条 cc-core-bg-shell 消息，只带退出码、时长和读输出的指针；同一 tick 的多个完成合成一条。"
    description = "以 steer 投递：模型正忙时在下一次模型请求前注入，空闲时直接开一轮。发送成功才追加状态行，发送抛错留在 ready 等下一 tick。"
    calls = [ref.component("bg_shell_core").operation("append_status_entry")]
    pre = ["任务已到终态且尚未 notified", "轮询器正处在 tick 末尾或 poll 外的 kill 路径" ]
    post = ["一条 cc-core-bg-shell custom 消息进入会话，deliverAs 为 steer、triggerTurn 为真"]
    errors = {
        "send_failed": "sendCustomMessage 抛错：留在 ready，下一个 tick 重试",
    }
    effects = { has = ["io"], forbids = [] }
    writes = [ref.component("bg_shell_notify").state("completion_notice")]
    preserves = [ref.invariant("completion_wakes_one_run"), ref.invariant("system_prompt_is_session_static")]
    satisfies = [ref.requirement("background_shell_without_polling")]
}

ael.Operation(ref.component("bg_shell_notify"), "claim_completion") {
    title = "认领完成消息"
    statement = "claimCompletion 在模型先用 TaskOutput 读到终态时清掉待发消息并追加状态行，模型已经知道的事不再发。"
    calls = [ref.component("bg_shell_core").operation("append_status_entry")]
    pre = ["任务已到终态"]
    post = ["notified 为真，没有消息发出"]
    writes = [ref.component("bg_shell_notify").state("completion_notice")]
}

ael.Operation(ref.component("bg_shell_notify"), "stall_watchdog") {
    title = "stall 看门狗"
    statement = "运行中的任务 45 秒没有输出增长且末行像交互提示时，发一次 stall 提醒，不置 notified，不追加状态行。"
    description = "输出增长会重置 45 秒计时；提醒以 steer 投递，任务在 flush 前结束则丢弃提醒只发完成消息。"
    calls = [ref.component("bg_shell_logs").operation("read_tail")]
    pre = ["任务 running，日志 45 秒未增长"]
    post = ["至多一条提醒，带末尾输出与 TaskStop / TaskOutput 指引"]
    effects = { has = ["io"], forbids = [] }
    preserves = [ref.invariant("completion_wakes_one_run")]
}

ael.Operation(ref.component("bg_shell_logs"), "open_log") {
    interface = ref.interface("bg_shell_log_protocol")
    title = "创建任务日志"
    statement = "openLog 在 agent 目录的 cc-core/logs/bg-shell/<sessionId>/ 下以独占方式创建 bg-<n>.log，目录 0700，并写入 owner.pid 标记。"
    effects = { has = ["io"], forbids = [] }
    errors = {
        "exists": "同名日志已存在：EEXIST 上抛",
    }
    writes = [ref.component("bg_shell_logs").state("task_log")]
}

ael.Operation(ref.component("bg_shell_logs"), "read_tail") {
    title = "读日志末尾"
    statement = "logview 以 64 KiB 为块从文件末尾倒数 16 行，sanitize 剥掉 ANSI 转义后返回。"
    calls = [ref.component("bg_shell_logs").operation("sanitize_terminal")]
    reads = [ref.component("bg_shell_logs").state("task_log")]
}

ael.Operation(ref.component("bg_shell_logs"), "gzip_and_cleanup") {
    title = "归档与清理"
    statement = "任务结束后 gzip 日志；cleanupOldLogs 删掉 7 天前的日志，单个日志超过 100 MiB 截断；调试日志超过 5 MiB 轮转、保留 5 代。"
    description = "gzipIfGone 在进程组消失后异步压缩；rotateDebugLog 在 session_start 时执行。"
    effects = { has = ["io"], forbids = [] }
}

ael.Operation(ref.component("bg_shell_logs"), "sanitize_terminal") {
    title = "剥掉终端转义"
    statement = "sanitize 剥掉 OSC 与 CSI 序列，让日志 tail 能安全地进模型上下文与终端部件。"
}

# ---------- 状态 ----------

ael.State(ref.component("bg_shell_core"), "task") {
    form = "store"
    persistence = "disk"
    access = "shared_write"
    concurrency = "single_owner"
    consistency = "轮询器是唯一写者，TaskOutput 只读"
    phases = ["running", "exited", "exit-unknown", "killed"]
    transitions = [
        ael.Transition {
            from = "running"
            to = "exited"
            via = [ref.component("bg_shell_core").operation("poll")]
            condition = "日志里出现退出标记，或进程组已不存活"
        }
        ael.Transition {
            from = "running"
            to = "killed"
            via = [ref.component("bg_shell_core").operation("stop_task"), ref.component("bg_shell_core").operation("kill_all_tasks")]
            condition = "用户 TaskStop、超过 timeout 或会话结束；进程树结束后再等一秒确认"
        }
        ael.Transition {
            from = "running"
            to = "exit-unknown"
            via = [ref.component("bg_shell_core").operation("poll")]
            condition = "进程消失但没有退出标记"
        }
    ]
    title = "后台任务"
    statement = "registry 里的任务表记录每个后台命令的 pid、日志游标与终态，日志落在 agent 目录下。"
    description = "状态由轮询器推进；launching 集合挡住在子进程起好之前就到达的查询；任务 id 从会话分支里出现过的最大 id 续号。"
    preserves = [ref.invariant("user_data_stays_readable")]
}

ael.State(ref.component("bg_shell_notify"), "completion_notice") {
    form = "ir"
    persistence = "memory"
    access = "owner_only"
    concurrency = "single_owner"
    consistency = "每个任务最多一条消息、一行状态"
    phases = ["ready", "notified", "claimed"]
    transitions = [
        ael.Transition {
            from = "ready"
            to = "notified"
            via = [ref.component("bg_shell_notify").operation("report_completion")]
            condition = "poll tick 末尾合批发送成功；发送抛错则留在 ready"
        }
        ael.Transition {
            from = "ready"
            to = "claimed"
            via = [ref.component("bg_shell_notify").operation("claim_completion")]
            condition = "模型先用 TaskOutput 读到终态，这条完成消息作废"
        }
    ]
    title = "完成消息"
    statement = "任务退出后完成消息先置 ready 等 tick 末尾发出，模型若已自己读到结果则不再发。"
    description = "会话结束时丢弃全部待发的完成消息；stall 提醒走同一套 ready 与 tick 机制。"
    preserves = [ref.invariant("completion_wakes_one_run")]
}

ael.State(ref.component("bg_shell_logs"), "task_log") {
    form = "log"
    persistence = "disk"
    access = "shared_read"
    concurrency = "append_only"
    consistency = "子进程追加写，读者按游标增量读；结束后 gzip"
    title = "任务日志"
    statement = "每个任务一个日志文件，子进程把 stdout 与 stderr 都写进去，退出时写 __CC_BG_EXIT__ 标记。"
    description = "原生 Windows 由 runner 写 EXIT 与 GONE 标记；目录 0700，文件 0600；保留策略见 bg_log_retention 约束。"
}

# ---------- 流程 ----------

ael.Flow("bg_shell_task_launch") {
    mode = "pipeline"
    trigger = ref.component("bg_shell_core").operation("start_task")
    title = "后台命令的启动"
    statement = "bash 带 background 时，startTask 先独占创建日志文件再起子进程，登记进任务表并交给轮询器；之后的退出检测与通知是另一条执行，见 bg_shell_completion_to_steer。"
    steps = [
        ael.Step(ref.component("bg_shell_launch").operation("launch_task")) {
            action = "先独占创建 bg-<n>.log（目录 0700、文件 0600，写 owner.pid 标记），再 POSIX 直接 spawn 并设进程组；原生 Windows 经 win32 runner 用 argv、stdin 或 env 传输命令。"
            on_error = ref.component("bg_shell_launch").operation("discard_open_log")
        }
        ael.Step(ref.component("bg_shell_core").operation("poll")) {
            action = "轮询器开始盯着进程存活与日志标记；没有 running 或待发任务时它不转。"
        }
        "不带 background 时走前台等待：超过 120 秒自动转后台并提示 ctrl+shift+b，超时上限 600 秒。"
    ]
    satisfies = [ref.requirement("background_shell_without_polling"), ref.requirement("native_windows_parity")]
    preserves = [ref.invariant("completion_wakes_one_run")]
}

ael.Flow("bg_shell_completion_to_steer") {
    mode = "pipeline"
    trigger = ref.component("bg_shell_core").operation("poll")
    title = "后台命令退出后回到模型"
    statement = "轮询器的每一次 tick 看进程与日志：还在跑但 45 秒没输出增长且末行像提示，就发一次 stall 提醒；退出了就把完成消息合成一条 steer 注入当前 run，模型不必轮询。"
    steps = [
        ael.Step(ref.component("bg_shell_notify").operation("stall_watchdog")) {
            action = "读日志末尾，像交互提示就发一次提醒，不置 notified、不追加状态行。"
        }
        ael.Step(ref.component("bg_shell_notify").operation("report_completion")) {
            action = "tick 末尾把到期的完成合成一条 cc-core-bg-shell 消息，deliverAs 为 steer、triggerTurn 为真；发送成功才追加状态行并 gzip 日志。"
            on_error = ref.component("lib_platform").operation("append_diag")
        }
        "模型正忙时消息在下一次模型请求前注入，同一个 run 里就能读到；空闲时开一轮。模型若抢先用 TaskOutput 读到终态，claimCompletion 认领这条完成消息，它就不再发。"
    ]
    satisfies = [ref.requirement("background_shell_without_polling")]
    preserves = [ref.invariant("completion_wakes_one_run")]
}

ael.Flow("task_stop_cleanup") {
    mode = "recovery"
    trigger = ref.component("bg_shell_core").operation("stop_task")
    title = "停止后台任务"
    statement = "用户或模型用 TaskStop 结束任务（超时与会话结束也走这里）：结束整棵进程树，写 killed 状态行，再把日志 gzip 归档。"
    watches = [ref.component("bg_shell_core").state("task")]
    recovers = [ref.component("bg_shell_core").state("task")]
    steps = [
        ael.Step(ref.component("bg_shell_kill").operation("kill_group")) {
            action = "POSIX 先 SIGTERM 等 3 秒再 SIGKILL 等 1 秒，原生 Windows 用 taskkill /T /F；结局 gone、stopped 或 stuck。"
        }
        ael.Step(ref.component("bg_shell_core").operation("append_status_entry")) {
            action = "写 killed 状态行：killed by user 或 timed out；stuck 也如实记录。"
        }
        ael.Step(ref.component("bg_shell_logs").operation("gzip_and_cleanup")) {
            action = "任务结束后 gzip 日志，过期日志按 7 天清理。"
        }
    ]
    satisfies = [ref.requirement("native_windows_parity")]
    preserves = [ref.invariant("completion_wakes_one_run")]
}
