import ael
import ael.impl
import ael.ref

ael.Component("tooling") {
    runtime = "开发者手动或门禁触发的离线脚本（.mjs / .sh），运行时不被 import"
    title = "门禁与离线脚本 scripts/"
    statement = "scripts 收纳四类非运行时脚本：门禁与 lint、compaction 离线回放与指标、会话审计与微基准、部署副本同步。"
    description = "四个门禁脚本（check、run-tests、lint-comments、lint-console）零运行时 import，直接用 node 跑 JS 入口以兼容原生 Windows。compaction-{metrics,replay,replay-core,replay-economics}.mjs 读 compaction_controller 与 compaction_signals。仅 tool-usage-audit.mjs import extensions/index.ts（assembly）与 test/contracts/fake-host.ts。cache-backtest.mjs 与 perf-bench.mjs 分别做前缀缓存回测与热路径微基准；sync-deploy-copies.sh 同步本机与 Air 部署副本。运行时代码从不 import 脚本。"
    uses = [
        ael.Use(ref.component("assembly")) { purpose = "仅 tool-usage-audit.mjs import extensions/index.ts 统计声明工具面" }
        ael.Use(ref.component("compaction_controller")) { purpose = "compaction 回放与指标脚本读控制器与策略函数", parts = [ref.component("compaction_controller").operation("write_metrics")] }
        ael.Use(ref.component("compaction_signals")) { purpose = "compaction-replay-core.mjs 读取边界信号函数" }
        ael.Use(ref.component("node_runtime")) { purpose = "进程、文件、路径与压缩" }
        ael.Use(ref.component("pi_host")) { purpose = "compaction 回放使用 estimateTokens" }
    ]
}

impl.Bind(ref.component("tooling")) {
    owns = [impl.glob("scripts/**", "门禁与离线脚本")]
}

ael.Operation(ref.component("tooling"), "run_gates") {
    title = "跑三道门禁"
    statement = "check 跑 lint 与两遍 tsc，run-tests 按框架跑单元测试，contracts 跑跨包契约套件，三者都要退出码 0。"
    description = "scripts/run-tests.mjs 用 process.execPath 跑 typescript、vitest、tsx 的 JS 入口，node:test 的 preload 以 file URL 传入，并清除 PI_SUBAGENT_* 等子代理 env；pid 1 的用例在 win32 上跳过。"
    effects = { has = ["io", "blocking"], forbids = [] }
    post = ["三道门禁的退出码都是 0"]
    errors = {
        "gate_failed": "任一失败：非零退出码，输出不截断",
    }
    satisfies = [ref.requirement("native_windows_parity")]
}

ael.Operation(ref.component("tooling"), "lint_sources") {
    title = "lint 注释与 console"
    statement = "lint-comments 拒绝横幅、日期、说教标记与注释掉的代码，lint-console 拒绝 extensions/ 与 lib/ 里的 console.*。"
    description = "两条 lint 把仓库的约定变成确定性守卫，而不是靠提示词。"
    effects = { has = ["io"], forbids = [] }
}

ael.Operation(ref.component("tooling"), "replay_compaction") {
    title = "回放压缩"
    statement = "compaction-replay 系列脚本用真实的会话日志回放 compaction 的裁决，统计拒绝率、降级分布与经济性。"
    description = "回放 import 控制器、policy、settings 与 signals 的纯函数，不起 pi；compaction-metrics.mjs 汇总会话里的 compaction 指标。"
    calls = [ref.component("compaction_controller").operation("on_boundary"), ref.component("compaction_signals").operation("observe_signals")]
    effects = { has = ["io"], forbids = [] }
}

ael.Operation(ref.component("tooling"), "audit_tool_usage") {
    title = "审计工具使用率"
    statement = "tool-usage-audit.mjs 汇总历史会话的工具调用与参数命中率，并加载 assembly 计算声明工具面的 schema 成本。"
    description = "scripts/ 中唯一 import extensions/index.ts（及 test/contracts/fake-host.ts）的脚本；另复用 compaction-replay-economics.mjs 的语料去重。"
    calls = [ref.component("assembly").operation("assemble")]
    effects = { has = ["io"], forbids = [] }
}
