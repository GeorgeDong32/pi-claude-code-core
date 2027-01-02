# 总体架构

> 中文版。English: [../en/architecture.md](../en/architecture.md)

## 一个包,一条装配流水线

pi 对每个 manifest 条目只加载一个工厂。`extensions/index.ts` 默认导出装配
函数,按固定顺序对同一个 `ExtensionAPI` 实例依次调用各模块工厂:

```
bus → modes → effort → goal → review → rules → protected-writes → notes → 规则族(core-tools → web → mcp) → bg-shell → compaction → ui panels → loop → economy(action-fusion, observation-pack)
```

顺序在两处有讲究:

- **web-gov 先于 mcp-gov** —— 携带 URL 的工具调用必须先命中域名规则族
  (`webfetch(domain:host)`),未命中才落入 MCP 族的 `mcp_*` 前缀规则。2026-12-09 起
  三个规则族(`core-tools`、`web`、`mcp`)住在 `extensions/modes/families/`,由
  同一槽位 `families/index.ts#registerBuiltinRuleFamilies` 按此顺序注册,位置紧跟
  notes-index——它们作为独立模块时的宿主处理器注册顺序原样保留。
- **economy 模块最后** —— observation-pack 必须占据最终的 `context` 投影槽
  (在 modes 与 notes 处理器之后);action-fusion 的注册顺序虽与位置无关,
  也固定在此以保证确定性。

## 两个层次

```
lib/                  extensions/
共享原语               模块,一目录一模块
(禁止反向依赖)          (可 import lib/,反向禁止)
```

- `lib/` 存放跨模块原语:settings JSON、overlay 选择器、model-id 解析器、
  rule-text 助手、effort 所有权、上下文预算、economy 开关、pi 兼容性探针。
  按规则自包含——需要扩展形状数据的助手用结构化类型。
- `extensions/` 存放十五个模块。模块间通过两条许可的接缝通信:**直接
  import**(如 effort/modes 引 `lib/effort-owner.ts`;web-gov 复用
  `families/mcp/family.ts`)与**能力总线**(只读状态)。

## 能力总线

`extensions/bus.ts` 发布 `globalThis.__piClaudeCodeCore`:冻结的纯数据快照,
revision 单调递增,只在 pi 事件处理器内做整快照替换。legacy 键
(`__piPermissionModes`、`__pmWorkingStats`)在同一同步批次内派生,旧消费方
与新快照永不打架。消费方:CCTUI ≥1.5.0、pi-agent-panel,以及 core 自己的
UI 适配器。发布形状在 `types/`(JS + 手工维护的声明孪生,由
`test/lib/bus-types.test.ts` 守护形状一致)。

详见 [bus.md](bus.md)。

## 命令面(2027-01-02 收口)

顶层命令恰好八个:`/core`、`/mode`、`/effort`、`/fast`、`/loop`、`/tasks`、`/goal`、`/review`
(由 CMD-SURFACE-01,`test/lib/command-surface.test.ts` 钉死)。`/core` 以子命令承接被吸收的设置面
(`/core compact`、`permissions`、`profile`、`rules`、`exposure`、`mcp`、`goal-settings`),无参数时打开交互面板;
`/goal` 为 裸状态 / `<topic>` / `pause` / `resume` / `clear [note]`;`/review config|agents|show` 是审查流程的子命令。
各模块不再为这些调用 `pi.registerCommand`,而是注册进 `extensions/index.ts` 在模块工厂之前创建的 `CorePanelRegistry`。

## 模块地图

| 模块 | 来源 | 一句话 |
|---|---|---|
| `modes` | @georgedong32/permission-modes 2.8.0 | ask/plan/auto/bypass 权限引擎、分类器、审批转发 |
| `core-tools` | 新写(2026-11-28) | `core-internal` 规则族:core 自有效果有界的工具与纯 core 的 codemode 脚本不再等分类器 |
| `effort` | @georgedong32/pi-effort 0.1.2 | 思考档位所有权链、/effort /fast、alt+t |
| `goal` | capyup/pi-goal 0.6.0 fork | goal 生命周期工具/命令、续跑提示、完成度审计 |
| `review` | @georgedong32/pi-review 0.8.6 | /review 扇出流水线、`pi_review_report` 工具（codemode） |
| `rules` | 新写(P3) | 仓库规则文件 → system prompt 注入,/core rules |
| `notes` | 新写(2026-11-28,替代 `memory`;2026-11-29 并入 session-recall) | 会话开始把 agent-notes vault 里本机本项目目录(`<vault>/<LocalHostName>-<项目>`)的索引注入 system prompt + `session_recall` 工具;只做这两件事 |
| `web-gov` | 新写(P4) | webfetch(domain:host) 规则族 + 预批准域名 |
| `mcp-gov` | 新写(P4) | MCP 规则族、broker 镜像、/core 面板 |
| `core-panel` | 新写(2027-01-02) | 唯一的 `/core` 命令:`CorePanelRegistry` 让各模块注册子命令与面板分区(`compact`、`permissions`、`profile`、`rules`、`exposure`、`mcp`、`goal-settings`),有 UI 时是一个交互式设置/状态菜单,无 UI 时输出 MCP 状态面板 |
| `loop` | 新写(2026-12-31) | 会话内 `/loop` 调度器（间隔/一次性/5 字段本地 cron）、空闲派发状态机、`CoreSnapshot.loop` + footer pill、goal↔loop 严格互斥 |
| `action-fusion` | NVlabs/SoL-Pi 移植 | edit + `then_run` 同轮融合 |
| `observation-pack` | NVlabs/SoL-Pi 移植 | 大工具结果 → 占位符 + obs_recall 翻页 |
| `bus` | 新写(P1) | 能力快照 |
| `ui` | 新写(DC5) | 呈现适配器:cctui 优先、core 兜底 |

## 工具面

声明集在会话内静态,所以 core 往里加什么取决于它每轮的成本(依据是 `scripts/tool-usage-audit.mjs` 背后的会话审计)。每个请求里都有的 core 工具是 `bash`(bg-shell 对内置的覆写)、`edit`(action-fusion 的覆写)、`TaskOutput`、`TaskStop` 与 `obs_recall`(`write` 回归 pi 内置);core 注册的其余工具都是 `exposure: "codemode"`,只经 `codemode` 工具的目录到达模型:`plan_ready`、`pi_review_report`、`TaskList` 与 goal 的全部八个工具。`create_goal` 已不存在。

迁到 codemode 之后的工具保持入口可用:`[PERMISSION MODE plan …]` 事件自带 `tools.plan_ready({ summary })`;`/review` 指令、`/goal <topic>` 起草提示与 bg-shell 的未知 id 报错都写出 `tools.<name>({ ... })` 调用形式。plan 模式只放行除 `PLAN_MODE_CODEMODE_TOOLS` 之外什么都够不到的 codemode 脚本(`plan-gate.ts`);goal 在本轮早些时候被停掉后,仍放行只够得到 `get_goal` 的脚本。工具的 `terminate` 标志不会穿过 codemode 传出去(pi 让嵌套调用走同一条管线,但只有顶层结果能结束一轮),所以 `plan_ready` 与 `propose_goal_draft` 靠结果文本收尾。五个常驻工具按审计同一口径受 schema 预算约束——合计 ≤ 1,120 estTok，其中 core 自有部分（扣除 pi 内置）≤ 500（实测 978 / 467：`bash` 266、`edit` 452、`TaskOutput` 112、`obs_recall` 100、`TaskStop` 48）。由 `test/lib/tool-surface-slimming.test.ts`(TOOL-SURF-01、TOOL-BUDGET-01)与两条宿主稳定性契约钉住。

## 横切不变量

1. `lib/` 不 import `extensions/`。
2. `lib/effort-owner.ts` 是唯一的 `pi.setThinkingLevel` 调用点。
3. 总线发布:同步、冻结、整快照、revision 单调。已登记例外:session loop
   的 1s tick 只在状态转移时发布, tick 本身零发布, 空闲期 `revision`
   增量恒为 0(LOOP-BUS-01, 见 `test/contracts/README.md`)。
4. 规则族经 `modes/rule-families.ts` 注册;web-gov 装配在 mcp-gov 之前;
   `canonicalizeMcpTool` 是 MCP 形态的唯一权威。
5. 上下文预算切分:rules 40K / memory index 25K / dynamic steer 8K
   (`lib/context-budget.ts`)。
6. 注入/投影边界 fail-open;economy 模块经 `lib/pi-compat.ts` 探针降级,
   不阻塞会话。
7. 契约钉住的表面(globalThis 键、env 变量、status 槽、session entry
   类型、磁盘布局)只能走 `test/contracts/README.md` 的契约表规程变更。

- **system prompt 在会话内静态。**只有会话级静态配置(规则、笔记索引、模式骨架、goal 骨架)能进 system;随时间变化的状态走只追加的 custom 消息,绝不编辑或删除上下文投影里的消息。goal 模块自 Lane 1 起合规(GOAL-STAB-01:全生命周期 system 字节相同),modes 自 Lane 2 起同样合规(CORE-STAB-01:ask / plan / auto / bypass、被拦调用与注入信号之下同一份 prompt)。

## 演进模型

本包由四个前身包(pm / pi-effort / pi-goal fork / pi-review)分阶段迁移
而来,每次迁移由契约套件钉住、断言零改动。spec 在父工作区 `../specs/`
(P0 脚手架 → P1 modes/effort/bus → P2 goal/review → P3 rules/memory →
P4 mcp-gov/web-gov,另有 0.2.0 吸收 SoL-Pi economy 的 SPEC 2026-09-29)。
与 spec 的偏差记入 `DEVIATIONS.md`;各模块实施状态见 `PROGRESS.md`。

## 测试模型

- **vitest**:`test/lib/`(lib 单元 + 跨模块接线)与 `extensions/modes/`
  (就近 `*.test.ts`)。
- **node:test 经 tsx**:`extensions/{effort,goal,review,bg-shell,compaction}/tests/`
  与 `extensions/economy/{action-fusion,observation-pack}/tests/` —— 各包保留迁移时的框架;web 规则族的套件随目录迁入 modes 后改为 vitest(`families/web.test.ts`),同一套件目录不混框架。
- **契约**(`pnpm run contracts`):`test/contracts/` 钉住跨包表面;内含
  pi 宿主语义套件(`pi-host-semantics.test.ts`),pi 升级破坏被依赖行为时
  第一个亮红灯。
- **真实宿主 prompt 契约**:`goal-prompt-stability.host.test.ts`(GOAL-STAB-01)与 `core-prompt-stability.host.test.ts`(CORE-STAB-01)在真实 `AgentSession` 上走完整个生命周期,断言 system prompt 字节相同——硬不变量 11 的执行机制。
- **缓存回测**:`node scripts/cache-backtest.mjs` 扫本机会话日志,把前缀失效归因到两次请求之间落入的 custom 条目,并探测单靠缓存 TTL 能否解释失效。
- **工具使用率审计**:`pnpm exec tsx scripts/tool-usage-audit.mjs [path…] [--days N] [--json] [--no-dedup]` 统计本机会话日志里的工具调用次数、会话覆盖率、错误率与可选参数命中率(去重口径同 compaction 回测),并给 core 注册的每个工具的 schema 计价(`estTokens`,以及 `idleTurnTokens` = schema token × 从未调用该工具的会话的 assistant 轮数),用来决定删什么、什么迁到 `exposure: "codemode"`、什么值得压缩。输出只含工具名、参数键名、日期与计数(INV-7)。
- **tsc 门**(`pnpm run check`):两个 project,主工程 + 契约工程。

一律通过 script 入口运行(`pnpm run check|test|contracts`);不要直接调
vitest/tsc。
