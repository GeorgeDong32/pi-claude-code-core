# Session Loop（会话内定时循环）完整规格说明

- **日期**：2026-12-31
- **状态**：Approved（可无人值守实施）
- **涉及仓库**：
  1. `/Users/gd32/Coding/Pi-Extension/pi-claude-code-core`（核心模块 `extensions/loop/`、`CoreBus` 扩展、`goal` 双向互斥、`core-internal`/`plan-gate`、契约与双语文档）
  2. `/Users/gd32/Coding/Pi-Extension/pi-claude-code-tui`（纯显示层：`CoreBus` 镜像读取、`cc-footer` 状态 pill、unit / golden / oracle 验证）

---

## 1. 目标与边界

### 1.1 目标
为单个运行中的 pi 会话提供**内置定时循环触发能力（`/loop`）**：支持固定间隔（`interval`）、一次性延时（`once`）和标准 5 字段本地时区 Cron（`cron`），在会话空闲时自动唤醒 agent 执行巡检、轮询或定时提醒；同时通过 `CoreBus` + `aboveEditor` widget + `pi-claude-code-tui` footer pill 提供一致、清晰、零刷屏开销的实时状态呈现。

### 1.2 与现有模块的分工

| 模块 | 职责 | 关系 |
|---|---|---|
| `bg-shell` | 托管单次长跑 shell 进程，退出时通知 agent | 正交，独立管理（不合并进 `/tasks`） |
| `goal` | 持久目标契约，连续无停顿续跑直到通过完成度审计 | **严格互斥，不允许与 `loop` 共存** |
| **`loop`** | **会话内低频轮询 / 周期巡检 / 延时提醒** | 只绑定当前活会话（跨 `/reload` 保留；退出/切换/恢复会话即释放） |

### 1.3 明确边界（Non-goals）
1. **零磁盘持久化**：不写 `.claude/scheduled_tasks.json`，不写用于复活任务的 session entry，不引入 `chokidar` 或多进程文件锁。跨重启的定时任务属于系统 `launchd`/cron + `pi -p`。
2. **后台子代理禁用**：`process.env.PI_SUBAGENT_CHILD === "1"` 时禁止调度与创建 loop。
3. **零外部依赖**：5 字段 Cron 解析器与时间解析器全部用纯 TypeScript 编写，不新增 `package.json` 依赖。
4. **不引入随机 fleet jitter**：本机单人 CLI 保持可预期触发时间。
5. **不污染 System Prompt 与常驻工具表**：System prompt 零改动（守住 `CORE-STAB-01`）；3 个模型工具全部为 `exposure: "codemode"`，不增加常驻直连工具与 schema token 预算（守住 `TOOL-SURF-01` / `TOOL-BUDGET-01`）。

---

## 2. 已冻结的产品决策

| # | 决策项 | 冻结行为 |
|---|---|---|
| D1 | 调度类型 | 同时支持固定间隔（`Ns`/`Nm`/`Nh`/`Nd` 及组合如 `1h30m`）、一次性延时（`in <delay>`）与标准 5 字段本地 Cron（`M H DoM Mon DoW`）。 |
| D2 | 首次触发 | `interval` 默认立即执行第一次（`runImmediately: true`），再按周期重复；`in <delay>` 与 `cron` 默认等到点触发（`runImmediately: false`）；均可用 `--now` / `--delay` 覆盖。 |
| D3 | 管理入口 | 独立由 `/loop` 命令及交互面板管理，不并入 `bg-shell` 的 `/tasks`。 |
| D4 | 与 `goal` 关系 | **严格不允许共存**：只要当前会话存在已聚焦未终态 goal（`active` / `paused`）或处于 `drafting`，禁止创建/恢复 loop；只要存在任意 loop（`active` / `paused`），禁止创建/聚焦/恢复/草拟 goal。 |
| D5 | 会话生命周期 | 绑定当前活会话：**`/reload` 不中断**（经 `Symbol.for("cc-core.loop.registry")` 交接任务数据并由新模块实例重挂 timer/widget/bus）；`quit` / `new` / `resume` / `fork` 一律彻底清空释放，绝不从历史会话复活。 |
| D6 | 休眠/错过触发策略 | **休眠期间错过的触发一律不补做**：检测到 OS 休眠（墙钟跳跃 `now - lastTickAt > 60_000ms`）时，所有已到期任务都不补跑——周期任务直接从 `now` 重算下次，一次性任务直接移除并通知。清醒忙碌期间错过 cron 宽限窗口（`> 120_000ms`）同样不补跑，跳到下一个匹配点并通知。 |
| D7 | UI 与总线 | 一次性完整落地：扩展 `CoreSnapshot.loop` 与 `CoreCommand`；core 提供 `aboveEditor` 紧凑 widget + `cc-panels` 触发消息渲染 + 原生 footer 兜底；`pi-claude-code-tui` 在 `cc-footer` 渲染 `loopPill`。 |

---

## 3. 详细实施方案

### 3.1 命令表面（`extensions/loop/commands.ts` & `parser.ts`）

注册单一命令 `pi.registerCommand("loop", ...)`，纯确定性代码解析（0 模型调用）：

```text
/loop                                            有任务时打开交互管理面板；无任务时输出简明用法
/loop list                                       纯文本列表（含 id、状态、周期、已跑/上限、下次触发、prompt 预览）
/loop pause [id|all]                             暂停指定或全部 loop（省略参数且仅 1 个 loop 时作用于该个；否则提示指定或用 all）
/loop resume [id|all]                            恢复暂停的 loop（受 goal 互斥约束；从 now 重算 nextFireAt，清零连续错误计数）
/loop stop [id|all]                              取消并删除指定或全部 loop（省略参数且仅 1 个时作用于该个）
/loop [flags] <interval> <prompt>                创建间隔循环（默认 runImmediately: true）
/loop [flags] in <delay> <prompt>                创建一次性延时任务（默认 runImmediately: false, recurring: false）
/loop [flags] cron "<5-field>" <prompt>          创建 5 字段本地 Cron 任务（支持单/双引号或 5 个连续合法 cron token；默认 runImmediately: false）
/loop [flags] <5-field-cron-tokens> <prompt>     自动识别前 5 个合法 cron token（如 `/loop */5 * * * * 检查 CI`）
/loop [flags] <prompt> every <interval>          尾部 every 提取（仅当 every 后紧跟合法时长，不误伤 `check every PR`）
/loop [flags] <prompt>                           无时间表达式时默认间隔 `10m`（`runImmediately: true`）
```

**Flags（均写在子命令/时间表达式前，可任意组合）**：
- `--now`：强制 `runImmediately = true`
- `--delay`：强制 `runImmediately = false`
- `--max <N>`：正整数 `N >= 1`，触发 `N` 次后自动结束移除（首次立即执行计入 `runCount`，即 `--max 1` + `--now` 只跑这 1 次就结束）
- `--once`：仅对 `cron` 生效，设 `recurring = false`（到下一个匹配点执行 1 次后移除）

**时长格式（`parser.ts`）**：
- 支持 `Ns`、`Nm`、`Nh`、`Nd` 及严格递增/不重复组合（如 `1h30m`、`2m30s`）。
- 范围约束：最小 `60_000ms`（60 秒），最大 `7 * 86_400_000ms`（7 天）。低于 60s 或超过 7d 或非法格式直接报错拒绝，不静默截断。
- 若解析后 `prompt.trim()` 为空，直接提示用法并拒绝创建。
- 递归/互斥命令拦截：若 `prompt.trim()` 匹配 `/^\/(loop|goal|goals)\b/i`（含 `/goal-*`），直接拒绝并给出明确原因。

### 3.2 模型工具表面（`extensions/loop/tools.ts`）

使用 `defineTool` 注册 3 个 `exposure: "codemode" as const` 工具（**禁止设置 `promptSnippet` 与 `promptGuidelines`**，符合 T1.3 工具瘦身契约）：

1. **`loop_create`**
   - 参数（TypeBox `Type.Object`）：
     - `prompt: Type.String()`（必填，非空）
     - `interval: Type.Optional(Type.String())`（如 `"5m"`、`"1h30m"`）
     - `delay: Type.Optional(Type.String())`（一次性延时，如 `"30m"`）
     - `cron: Type.Optional(Type.String())`（5 字段本地 cron，如 `"*/5 * * * *"`、`"0 9 * * 1-5"`）
     - `recurring: Type.Optional(Type.Boolean())`（仅 `cron` 可设为 `false` 做定点一次性；`interval` 恒为 `true`，`delay` 恒为 `false`）
     - `maxRuns: Type.Optional(Type.Integer({ minimum: 1 }))`
     - `runImmediately: Type.Optional(Type.Boolean())`（默认：`interval` 为 `true`，`delay`/`cron` 为 `false`）
   - 校验：`interval` / `delay` / `cron` 必须且只能提供其一；检查子代理禁用、goal 互斥、数量上限（10）、时间合法性、递归命令拦截。
   - 返回：`{ id, kind, schedule, humanSchedule, recurring, maxRuns, nextFireAt, expiresAt, runImmediately }`（同时输出简明文本，含 `id`、计划、过期时间与自停方式）。
   - 若 `runImmediately === true`：创建时置 `due = true`，等当前 turn `agent_end` 空闲后立即触发（**不**在工具 `execute` 内部同步嵌套 `triggerTurn` 破坏当前 turn；由 `/loop` 命令创建且当前已空闲时则立刻触发）。

2. **`loop_list`**
   - 参数：`Type.Object({})`
   - 返回：当前会话所有 loop 的 `{ count, activeCount, pausedCount, jobs }` 及可读文本列表。

3. **`loop_delete`**
   - 参数：`Type.Object({ id: Type.String() })`（支持单个 `lp-N` 或 `"all"`）
   - 返回：`{ removed: string[], remaining: number }`；不存在的 id 返回明确错误信息。

### 3.3 权限族与工具面集成

- **`lib/core-internal-tools.ts`**：
  - 将 `"loop_create"`, `"loop_list"`, `"loop_delete"` 加入 `CORE_INTERNAL_TOOL_NAMES`（从而自动进入 `CORE_DECLARED_TOOL_NAMES`）。
- **`extensions/modes/plan-gate.ts`**：
  - 将 `"loop_create"`, `"loop_list"`, `"loop_delete"` 加入 `PLAN_MODE_CODEMODE_TOOLS`。
  - 理由：三者仅变更 core 内存调度表，不触及文件系统或外部进程；loop 触发的每个 turn 仍严格遵循当前 `plan` 模式的只读门禁，且允许模型在只读巡检达标后调 `tools.loop_delete({ id })` 自停。
- **`test/lib/tool-surface-slimming.test.ts`**：
  - `CODEMODE_ONLY` 新增 `"loop_create"`, `"loop_delete"`, `"loop_list"`；
  - `RESIDENT`（5 个直连工具）与 `TOOL_CAPS` / `TOTAL_CAP` / `NET_TOTAL_CAP` **零改动**。

### 3.4 5 字段 Cron 引擎（`extensions/loop/cron.ts`）

纯 TypeScript，零外部依赖，本地时区：
- 字段顺序：`minute (0–59) hour (0–23) dayOfMonth (1–31) month (1–12) dayOfWeek (0–6, 7 归一化为 0=Sunday)`。
- 语法：`*`、`*/S`、`N`、`N-M`、`N-M/S`、逗号列表 `a,b,c`；每个部分严格数字校验，拒绝负数、越界、步长 `< 1`、非 5 字段、尾随字符。
- **Vixie DoM/DoW 语义**：记录 `domWildcard`（原字段为 `*`）与 `dowWildcard`（原字段为 `*`）。当 `!domWildcard && !dowWildcard` 时，日历匹配判定为 `domMatch || dowMatch`；否则 `domMatch && dowMatch`。
- **`nextCronRunMs(expr: string, afterMs: number): number | null`**：
  - 从 `afterMs` 的下一整分钟（秒与毫秒归零）起向前搜索，上限 366 天（覆盖闰年 2 月 29 日）；
  - 按月份 / 日期 / 小时跳步（避免逐分钟盲扫 52 万次），确保单次调用 < 1ms；
  - 遇到 DST（夏令时）跳变或不存在日期（如 2 月 31 日）不死循环，无匹配返回 `null`。
- **`cronToHuman(expr: string): string`**：输出简洁人类可读描述（如 `"every 5m"`、`"daily 09:00"`、`"weekdays 09:00"`，无法简化时原样返回规范化表达式）。

### 3.5 调度器与防暴走状态机（`extensions/loop/scheduler.ts`）

#### 常量
- `TICK_MS = 1_000`
- `MIN_INTERVAL_MS = 60_000`
- `MAX_INTERVAL_MS = 7 * 86_400_000`
- `DEFAULT_INTERVAL_MS = 10 * 60_000`
- `DEFAULT_MAX_AGE_MS = 7 * 86_400_000`（周期任务 7 天后自动过期）
- `MAX_JOBS = 10`
- `SLEEP_JUMP_MS = 60_000`（相邻 1s tick 间隔超过 60s 判定为 OS 休眠/进程挂起）
- `CRON_BUSY_GRACE_MS = 120_000`（清醒忙碌状态下 cron 的最大延迟宽限，超过则跳过本次不补做）
- `CONSECUTIVE_ERROR_LIMIT = 2`

#### 可注入依赖（保证 100% 确定性单测）
```ts
export interface LoopClock {
	now(): number;
	setInterval(fn: () => void, ms: number): ReturnType<typeof setInterval>;
	clearInterval(timer: ReturnType<typeof setInterval>): void;
}
```

#### 单任务数据结构（纯数据，可跨 `/reload` 保留）
```ts
export interface LoopJob {
	id: string; // "lp-1", "lp-2", ...
	kind: "interval" | "cron" | "once";
	prompt: string;
	schedule: string; // e.g. "every 5m", "0 9 * * 1-5", "in 30m"
	intervalMs?: number;
	cron?: string;
	recurring: boolean;
	status: "active" | "paused";
	pauseReason?: string;
	createdAt: number;
	expiresAt: number; // createdAt + DEFAULT_MAX_AGE_MS (recurring) or Infinity (once)
	nextFireAt: number | null;
	lastFiredAt: number | null;
	due: boolean;
	runCount: number;
	maxRuns?: number;
	consecutiveErrors: number;
}
```

#### `Symbol.for` 跨 `/reload` 注册表（`extensions/loop/registry.ts`）
```ts
const REGISTRY_KEY = Symbol.for("cc-core.loop.registry");
```
- 仅保存纯数据：`{ jobs: Map<string, LoopJob>, nextId: number, lastTickAt: number | null }`。
- **严禁**把旧模块实例的闭包、timer 或旧 `ctx`/`pi` 残留到 `/reload` 之后：
  - `session_shutdown (reason === "reload")`：停止当前实例的 `tickTimer` 与 `widgetTimer`，清掉实例级 `runningLoopId` / `isCompacting` / `ctx`，**保留 `registry.jobs` 与 `registry.nextId`**；不通知清空。
  - `session_shutdown (reason !== "reload")`（即 `quit` / `new` / `resume` / `fork`）：停止全部 timer，清空 `registry.jobs`、重置 `registry.lastTickAt = null`，卸载 widget、清 status 槽、发布空 `CoreSnapshot.loop`。
  - `session_start (reason === "reload")`：从 `registry` 接管未清除的 jobs，先执行一次 `reconcileAfterReload(now)`（按休眠/过期规则清理或顺延，不盲目补跑），如有任务则立刻挂载 widget、启动 timer（有 active 时）、向新 `CoreBus` 发布当前 `loop` 快照，并弹一条简短 info 通知（如 `Loop: preserved N job(s) across /reload`）。
  - `session_start (reason !== "reload")`（`startup` / `new` / `resume` / `fork`）：防御性清空 `registry.jobs`（确保绝不跨会话泄漏或复活旧任务），发布空 `CoreSnapshot.loop`。
  - `session_tree`：若存在 `active` loop，将其全部置为 `paused`（`pauseReason: "session branch changed"`），停止 tick timer，更新 UI 与 `CoreBus`，并弹 `warning` 通知。
- 导出 `resetLoopRegistryForTests()`，并在 `test/contracts/fake-host.ts` 的 `snapshotCoreGlobals` / `clearCoreGlobals` / `restoreCoreGlobals` 中纳入 `Symbol.for("cc-core.loop.registry")`，避免测试间串扰。

#### Tick 与 Misfire 算法（关键路径）
每次 `tick()` 执行：
1. `const now = clock.now();`
2. **OS 休眠检测**：若 `lastTickAt !== null && now - lastTickAt > SLEEP_JUMP_MS`：
   - 对每个 `status === "active"` 的 job：
     - 先查过期：若 `job.recurring && now >= job.expiresAt` → 删除并通知 expired；
     - 否则若 `job.nextFireAt !== null && job.nextFireAt <= now`（说明在休眠期间错过触发）：
       - **一律不补跑**（`job.due = false`）：
       - `interval`：`job.nextFireAt = now + job.intervalMs!`；
       - `cron`（`recurring: true`）：`job.nextFireAt = nextCronRunMs(job.cron!, now)`（若为 `null` 则删除）；
       - `once`（`delay` 或 `cron --once`）：删除该任务，并通知 `Loop ${job.id} skipped (missed during sleep)`；
       - 对跳过的周期任务合并/发简短 `info` 通知，并发布 `CoreBus` 更新。
   - 更新 `lastTickAt = now`，结束本 tick（绝不在唤醒瞬间触发任何积压任务）。
3. 更新 `lastTickAt = now`。
4. **正常清醒期到期扫描**（对每个 `status === "active"` 的 job）：
   - 查过期：若 `job.recurring && now >= job.expiresAt` → 删除并通知 expired；
   - 若 `job.nextFireAt !== null && job.nextFireAt <= now`：
     - 若为 `cron`（`recurring: true`）且 `now - job.nextFireAt > CRON_BUSY_GRACE_MS`（说明清醒忙碌太久已彻底错过该排班槽）：
       - **不补跑**：设 `job.due = false`，重算 `job.nextFireAt = nextCronRunMs(job.cron!, now)`，发 `info` 通知并发布 `CoreBus`；
     - 否则标 `job.due = true`。
5. **空闲派发（每次最多派发 1 个）**：
   - 检查门禁：`!isCompacting && !hasBlockingGoal() && canDispatchIdle(ctx)`（即 `ctx.isIdle() && !ctx.hasPendingMessages()`）且 `runningLoopId === null`。
   - 从所有 `status === "active" && due === true` 的任务中取 `nextFireAt` 最小者（FIFO，同值按 `createdAt` 升序）。
   - 执行 `dispatchJob(job, now)`：
     - 记录 `runningLoopId = job.id`；
     - 尝试派发消息（见 §3.6）；若宿主抛错（例如并发进入压缩），`runningLoopId = null`、保持 `job.due = true` 等下次重试，并 `diag.warn` 记录（不删任务、不抛未捕获异常）。
     - 派发成功后：
       - `job.due = false`；`job.runCount += 1`；`job.lastFiredAt = now`；
       - 判断终结：若 `!job.recurring` 或 `(job.maxRuns !== undefined && job.runCount >= job.maxRuns)` 或 `(job.recurring && now >= job.expiresAt)` → **标记 `retireAfterRun = true`**（或立即从调度表移除并更新 `CoreBus`，同时保留 `runningLoopId` 用于本轮 error/abort 观测，但不再续跑）；
       - 否则重算下次：`interval` → `now + job.intervalMs!`，`cron` → `nextCronRunMs(job.cron!, now)`；
       - 更新 UI 与 `CoreBus`（状态变更触发 1 次 publish）。
6. **`agent_end` 回调**：
   - 读取本次 run 归属的 `activeId = runningLoopId`，然后清零 `runningLoopId = null`。
   - 若 `activeId` 存在且该 job 仍在 `jobs` 中：
     - 检查 `event.messages` 中最后一条 `role === "assistant"` 消息的 `stopReason`（复刻 `extensions/goal/goal-turn-usage.ts#lastAssistantStopReason` 逻辑）：
       - `stopReason === "aborted"`：立即将该 job 置为 `paused`（`pauseReason: "interrupted by user"`），清 `due = false`，发 `warning` 通知，更新 UI 与 `CoreBus`。
       - `stopReason === "error"`：`job.consecutiveErrors += 1`；若 `>= CONSECUTIVE_ERROR_LIMIT`（2），自动置为 `paused`（`pauseReason: "provider error: <errorMessage 前 120 字>"`），清 `due = false`，发 `warning` 通知，更新 UI 与 `CoreBus`。
       - 其他（正常结束）：`job.consecutiveErrors = 0`。
   - 随后通过 `queueMicrotask` / 短延迟（50ms `.unref()`）尝试调度下一个仍在 `due === true` 的任务（避免在 `agent_end` 同步重入）。
7. **压缩状态监听**：
   - `session_before_compact` → `isCompacting = true`
   - `session_compact` / `session_compact_failed` → `isCompacting = false`，随后尝试派发 pending due 任务。

### 3.6 消息派发通道（`extensions/loop/dispatch.ts`）

- **普通 prompt（不以 `/` 开头）**：
  ```ts
  pi.sendMessage(
  	{
  		customType: "cc-core-loop-tick",
  		content: formatLoopTickContent(job),
  		display: true,
  		details: {
  			v: 1,
  			loopId: job.id,
  			kind: job.kind,
  			schedule: job.schedule,
  			runNumber: job.runCount,
  			maxRuns: job.maxRuns,
  			firedAt: now,
  			prompt: job.prompt,
  		},
  	},
  	{ triggerTurn: true },
  );
  ```
  - `formatLoopTickContent(job)` 输出：
    ```text
    [LOOP TICK id=lp-1 schedule="every 5m" run=3/10]
    <job.prompt>

    (When done or the stopping condition is met, cancel this loop in codemode with `await tools.loop_delete({ id: "lp-1" })`.)
    ```
    （`maxRuns` 未设时写 `run=3`；一次性任务省略自停提示，改为 `(One-shot loop; already completed and removed.)`。）
- **斜杠命令 / Skill prompt（以 `/` 开头）**：
  - 调用 `pi.sendUserMessage(job.prompt, { expandPromptTemplates: true })`（不传 `deliverAs: "steer"`，仅在 `isIdle()` 已通过时调用）。
  - 注意：若扩展命令内部同步处理完不触发 LLM run（无 `agent_start`/`agent_end`），用微任务/短超时检测 `ctx.isIdle()` 及时释放 `runningLoopId`，避免 `runningLoopId` 永久卡住！这是一个非常关键的边界点：在 `agent_start` 时标记 `runStarted = true`；派发后若 200ms 内未观察到 `agent_start` 且 `ctx.isIdle()` 为真，自动清掉 `runningLoopId = null`（使 `/loop 5m /some-local-cmd` 也能正常进入下一轮！）。

### 3.7 `goal` ↔ `loop` 严格双向互斥

#### `CoreSnapshot.goal` 补充 `drafting`
在 `types/index.d.mts` 的 `CoreSnapshot["goal"]` 增加可选字段 `drafting?: boolean`，由 `extensions/goal/goal.ts` 的 `publishGoalChannel()` 同步发布 `...(lifecycle.isDrafting ? { drafting: true } : {})`（并确保 `draft-start` / `draft-cancel` / `draft-applied` 时触发 `publishGoalChannel()`）。

#### 共享纯判定助手（`lib/session-exclusivity.ts` 或放在 `extensions/bus.ts` 旁）
- `isGoalOccupyingSession(snapshot)`:
  `Boolean(snapshot.goal.active || snapshot.goal.drafting)`
  （注：`goal.active` 在 `goal.ts` 中对 focused 的 `active` 与 `paused` 均为 `true`，对 `complete`/`aborted`/无聚焦为 `false`——正好覆盖全部未终态聚焦 goal。）
- `isLoopOccupyingSession(snapshot)`:
  `Boolean(snapshot.loop && (snapshot.loop.activeCount + snapshot.loop.pausedCount) > 0)`

#### 双向拦截点
1. **`loop` 侧**：
   - `/loop <create>`、`loop_create`、`/loop resume`、`CoreCommand("loopResume")` 均检查 `isGoalOccupyingSession(coreBus().snapshot())`。
   - 命中则拒绝并返回：`Cannot start loop while a goal is active or focused in this session. Run /goal-clear (unfocuses without deleting) or finish/abort the goal first.`
2. **`goal` 侧**（`extensions/goal/goal-commands.ts`、`goal-tools.ts`、`goal.ts`）：
   - `/goal`（带参数创建）、`/goals`、`/goals-set`、`/goal-focus`、`/goal-resume`、`propose_goal_draft`、`session_start` 磁盘自动收养处（若有残留 loop 如 `/reload` 后）均检查 `isLoopOccupyingSession(coreBus().snapshot())`。
   - 命中则拒绝并提示：`Cannot start or focus a goal while session loops exist. Run /loop stop all first.`
   - 只读查询命令（`/goal-status`、`/goal-list`、`get_goal`）不拦截。

### 3.8 `CoreBus` 扩展与 UI / 状态栏

#### A. `types/index.d.mts` & `extensions/bus.ts`
```ts
export interface CoreLoopJobSnapshot {
	id: string;
	kind: "interval" | "cron" | "once";
	schedule: string;
	status: "active" | "paused";
	pauseReason?: string;
	runCount: number;
	maxRuns?: number;
	nextFireAt: number | null;
	expiresAt: number;
	promptPreview: string;
}

// CoreSnapshot 新增可选字段:
loop?: {
	active: boolean;
	activeCount: number;
	pausedCount: number;
	nextFireAt: number | null;
	summary: string | null;
	jobs: readonly CoreLoopJobSnapshot[];
};

// CoreCommand 新增联合分支:
export type CoreCommand =
	| { kind: "setMode"; mode: string }
	| { kind: "setEffort"; level: string }
	| { kind: "loopPause"; id?: string }
	| { kind: "loopResume"; id?: string }
	| { kind: "loopStop"; id?: string };
```
- `extensions/bus.ts` 增加 `export interface LoopPatch { loop: CoreSnapshot["loop"]; }` 加入 `CorePatch`。
- **Bus 纪律（硬不变量 3）**：只在状态转移（create / fire / pause / resume / delete / expire / reload-reconcile / shutdown）时调用 `coreBus().publish({ loop })`；**严禁在 1s 定时器中调用 `publish`**。
- 注册 `CoreCommand` 处理器：`loopPause`、`loopResume`、`loopStop`（`id` 省略时等价 `"all"`）。

#### B. `pi-claude-code-core` UI
1. **Compact `aboveEditor` Widget**（`extensions/loop/widget.ts`，slot key `"loop"`）：
   - 风格对齐 `extensions/goal/widgets/goal-widget.ts`（`⟳` accent 运行态、`◐` warning 暂停态、`├─` / `└─` 树形行、宽度安全 `visibleWidth` + `truncateToWidth`）。
   - 单任务 2 行，多任务最多展示 3 行 + `└─ +N more · run /loop to manage`。
   - `jobs.length === 0` 时调用 `ctx.ui.setWidget("loop", undefined)` 彻底卸载，不留空行。
   - 仅当存在 `status === "active"` 任务且 `ctx.hasUI` 时启动 1s 纯渲染刷新 timer（仅调 `widget.update()` 与原生 `ctx.ui.setStatus("loop", ...)`，绝不 `publish` 到 `CoreBus`，`.unref()`）。
2. **原生 Footer 兜底**：`ctx.ui.setStatus("loop", ...)`（如 `⟳ 1 loop · next 4m` 或 `◐ 1 loop paused`；清空时传 `undefined`）。
3. **Transcript 面板**（`extensions/ui/cc-panels.ts`）：
   - 在 `CC_PANEL_SHAPERS` 注册 `"cc-core-loop-tick": shapeLoopTick`：折叠态显示单行 `⟳ Loop lp-1 · every 5m · #3 — <prompt 首行>`，展开态显示完整 prompt 与自停说明。
4. **交互管理面板**（`extensions/loop/panel.ts`）：
   - `/loop` 无参且有任务时，在 TUI 模式下用 `ctx.ui.custom` + `SelectList` + `DynamicBorder` 打开面板，支持快捷键：`p` 暂停/恢复、`r` 空闲时立即跑一次、`x` 删除（确认）、`Enter` 看详情、`Esc`/`q` 关闭；非 TUI 回退到 `ctx.ui.select` 或纯文本列表。

#### C. `pi-claude-code-tui` 纯显示层联动
严格遵守 `pi-claude-code-tui/AGENTS.md` 红线（纯显示层、不 import core 未导出类型、渲染绝不抛错、oracle 优先）：
1. **`extensions/lib/core-bus.ts`**：
   - `CoreSnapshotLike` 增加可选 `loop` 镜像字段；
   - 新增纯读取函数 `readCoreLoop(store): CoreLoopLike | null`（字段缺失或非法类型返回 `null`，兼容旧版 core）。
2. **`extensions/lib/host-status.ts`**：
   - 新增 `LoopStatus` 接口：`{ activeCount: number; pausedCount: number; nextFireAt: number | null }`；
   - `HostState` 增加 `loop: LoopStatus | null`，由 `readHostState` 从 `readCoreLoop(store)` 读取。
3. **`extensions/lib/cc-status-line.ts`**：
   - `StatusFrame` 增加可选 `loop?: LoopStatus | null`；
   - 新增纯格式化函数 `formatLoopPill(loop, now, theme)`：
     - `activeCount > 0`：计算 `rem = nextFireAt !== null ? Math.max(0, nextFireAt - now) : null`；`< 60s` 显示 `<1m`，`< 1h` 显示 `${Math.ceil(rem/60000)}m`，`< 24h` 显示 `${Math.floor(rem/3600000)}h${m>0 ? m+"m" : ""}` 或本地 `HH:MM`，输出 ` · ⟳ ${n === 1 ? "1 loop" : `${n} loops`}${eta ? ` (${eta})` : ""}`（`theme.fg("accent", ...)`）；
     - `activeCount === 0 && pausedCount > 0`：输出 ` · ◐ ${pausedCount === 1 ? "1 loop paused" : `${pausedCount} loops paused`}`（`theme.fg("warning", ...)`）；
     - 其余返回 `""`。
   - `footerLineText` 将 `loopPill` 紧接 `bgPill` 之后渲染（与 `bgPill` 相同的 `editorHasText` 退让与 `truncateToWidth` 宽度保护）。
4. **`extensions/lib/replica-session.ts`**：
   - `collectFrame` 传入 `loop: host.loop`；
   - 订阅 `CoreBus` 变更时自然重绘；当 `loop?.activeCount > 0` 且空闲时，挂一个轻量 15s `.unref()` 刷新定时器（只在有活跃 loop 时运行，无 loop 时清除）让 footer pill 的分钟级倒计时在空闲期也平滑推进，退出/关闭时清理。
5. **Oracle 与 Golden 测试**：
   - 在 `test/cc-status-line.oracle.ts` / `test/status-frame.oracle.ts` 按 `@tanstack/oracles` 流程新增 `loopPill` 相关法律（宽度不溢出、活跃/暂停/空态呈现、`editorHasText` 退让、缺失/脏数据不抛错）；
   - 更新 `test/cc-status-line.test.ts`、`test/host-status.test.ts` 及受影响的 golden；
   - 运行 `pnpm run check`、`pnpm test`、`pnpm run test:oracles`、`pnpm run gaps`、`node --expose-gc scripts/bench-runtime.mjs`。

---

## 4. 文件变更清单

### `pi-claude-code-core`
- **新增**：
  - `extensions/loop/types.ts`
  - `extensions/loop/cron.ts`
  - `extensions/loop/parser.ts`
  - `extensions/loop/registry.ts`
  - `extensions/loop/dispatch.ts`
  - `extensions/loop/scheduler.ts`
  - `extensions/loop/widget.ts`
  - `extensions/loop/panel.ts`
  - `extensions/loop/commands.ts`
  - `extensions/loop/tools.ts`
  - `extensions/loop/index.ts`
  - `extensions/loop/tests/*.test.ts`（`cron`、`parser`、`scheduler`、`reload-lifecycle`、`exclusivity`、`widget`、`commands-tools`）
  - `test/contracts/loop-contracts.test.ts`
  - `docs/en/loop.md`、`docs/zh/loop.md`
- **修改**：
  - `extensions/index.ts`（挂载 `loopExtension`）
  - `extensions/bus.ts` & `types/index.d.mts`（`CoreSnapshot.loop`、`CoreSnapshot.goal.drafting`、`CoreCommand` 3 个 loop 指令）
  - `lib/core-internal-tools.ts`（加入 `loop_create` / `loop_list` / `loop_delete`）
  - `extensions/modes/plan-gate.ts`（`PLAN_MODE_CODEMODE_TOOLS` 加入 3 个 loop 工具）
  - `extensions/goal/goal.ts`、`goal-commands.ts`、`goal-tools.ts`（发布 `drafting` 状态 + 拒绝在存在 loop 时创建/聚焦/恢复/草拟 goal）
  - `extensions/ui/cc-panels.ts`（注册 `cc-core-loop-tick` 渲染器）
  - `scripts/run-tests.mjs`（`nodeTestDirs` 新增 `extensions/loop/tests`）
  - `test/contracts/README.md`（先登记 `LOOP-BUS-01`、`LOOP-UI-01`、`LOOP-EXCL-01` 及同步 `P0-CT-07`/`CORE-FAM-01`/`TOOL-SURF-01`/`CORE-STAB-01`）
  - `test/contracts/fake-host.ts`（`snapshotCoreGlobals`/`clearCoreGlobals`/`restoreCoreGlobals` 纳入 `Symbol.for("cc-core.loop.registry")`）
  - `test/lib/tool-surface-slimming.test.ts`、`extensions/modes/plan-gate.test.ts`、`test/lib/bus-types.test.ts`、`test/lib/core-internal-tools.test.ts`
  - `docs/en/architecture.md`、`docs/zh/architecture.md`、`CHANGELOG.md`

### `pi-claude-code-tui`
- **修改**：
  - `extensions/lib/core-bus.ts`
  - `extensions/lib/host-status.ts`
  - `extensions/lib/cc-status-line.ts`
  - `extensions/lib/replica-session.ts`
  - `test/host-status.test.ts`、`test/cc-status-line.test.ts`、`test/cc-status-line.oracle.ts`（及按需 `test/status-frame.oracle.ts` / `test/replica-session.oracle.ts`）
  - `CHANGELOG.md`

---

## 5. 完整验收条件（Acceptance Criteria）

以下每条 AC 均须有对应自动化测试覆盖，且不可通过弱化既有断言来通过：

- **AC-01（间隔解析与创建）**：`/loop 5m check ci`、`/loop 1h30m check`、`/loop check deploy every 20m`、`/loop check every PR`（默认 10m、不误吞 `every PR`）、`/loop --delay --max 3 5m ping` 均按 §3.1 精确解析；低于 60s（如 `30s`）、超过 7d（如 `8d`）、空 prompt、非法格式全部拒绝并报错。
- **AC-02（5 字段 Cron 引擎）**：支持 `*`、`*/N`、`N`、`N-M`、`N-M/S`、列表、星期 `7→0`、Vixie DoM/DoW OR 语义、闰年 2 月 29 日；`0 9 31 2 *` 等无未来匹配表达式创建即拒绝；`/loop cron "0 9 * * 1-5" ...` 与 `/loop */5 * * * * ...` 与 `--once` 均按本地时区正确计算 `nextFireAt`。
- **AC-03（首次触发语义）**：`interval` 默认立即执行第一次（空闲时立刻发、忙时置 `due` 等本轮结束发）且计入 `runCount`；`in <delay>` 与 `cron` 默认不立即跑；`--now` / `--delay` 与工具参数 `runImmediately` 可双向覆盖。
- **AC-04（空闲派发与防碰撞）**：会话忙碌（`!isIdle() || hasPendingMessages()`）或压缩中（`session_before_compact` 至 `session_compact`/`session_compact_failed`）绝不发 `steer` 打断；多任务同刻到期按 `nextFireAt` FIFO 每次只派发 1 个；宿主抛压缩冲突异常时 fail-open 保留 `due` 下次重试。
- **AC-05（休眠与错过触发不补做）**：通过注入 `LoopClock` 模拟 `now - lastTickAt > 60_000ms`（如休眠 3 小时）：`interval`、`cron`、`once` 已到期任务**0 次补跑**——周期任务从 `now` 重算下次，一次性任务移除并发通知；清醒忙碌期 `cron` 滞后 `> 120_000ms` 同样跳过不补跑并发通知。
- **AC-06（连续错误与 `Esc` 熔断）**：由 loop 触发的 run 连续 2 次 `stopReason === "error"` 自动暂停该 loop 并带错误摘要通知；中途成功 1 次清零错误计数；单次 `stopReason === "aborted"` 立即自动暂停该 loop（`interrupted by user`）并通知。
- **AC-07（斜杠命令派发与防递归）**：`/` 开头 prompt 走 `sendUserMessage(prompt, { expandPromptTemplates: true })`；即使是不触发 LLM 的扩展同步命令也不会把 `runningLoopId` 卡死；`/loop ...` 与 `/goal* ...` 作为 prompt 在创建期直接拒绝。
- **AC-08（模型工具与条件自停）**：普通 tick 正文包含 `loopId` 与 `tools.loop_delete({ id })` 自停指引；模型经 `loop_create` / `loop_list` / `loop_delete` 可完整建/查/删；三工具全为 `codemode`、无 `promptSnippet`/`promptGuidelines`、归属 `core-internal` 规则族且通过 `plan-gate`。
- **AC-09（`goal` ↔ `loop` 严格双向互斥）**：focused `active` goal、focused `paused` goal、`drafting` goal 三种状态下创建或恢复 loop 均被拒绝；存在 `active` 或 `paused` loop 时，`/goal`、`/goals`、`/goal-focus`、`/goal-resume`、`propose_goal_draft` 及 `session_start` 磁盘收养均被拒绝。
- **AC-10（单会话生命周期与 `/reload` 不中断）**：
  - `session_shutdown(reason: "reload")` → `session_start(reason: "reload")`：保留 active/paused loop 及其 `runCount`/`schedule`/`expiresAt`，旧 timer 已停无双发，新实例重挂 timer/widget/bus；
  - `session_shutdown(reason: "quit" | "new" | "resume" | "fork")` 与 `session_start(reason: "resume" | "new" | "fork")`：所有 loop 彻底清空、timer 停止、widget 卸载、status 清空、bus 发布空态；
  - `session_tree`：活跃 loop 自动暂停并通知。
- **AC-11（子代理禁用与数量/寿命上限）**：`PI_SUBAGENT_CHILD=1` 时不启调度器且 `loop_create` 报错拒绝；超过 10 个并发 loop 拒绝创建；周期任务超过 7d 自动过期清理；到达 `--max N` 自动移除。
- **AC-12（`CoreBus` 扩展与无定时刷屏定律）**：`CoreSnapshot.loop` 经 `deepFreeze` 满足发布类型；`CoreCommand` 的 `loopPause`/`loopResume`/`loopStop` 均可驱动状态更新；空闲期连续跑 3 秒 1s tick，`snapshot.revision` 增量严格为 `0`。
- **AC-13（Core UI 完整性）**：`aboveEditor` `loop` widget 在单任务/多任务(>3 折叠)/全暂停/空态（彻底卸载）及窄宽终端（如 40 列）下渲染不溢出、不抛错；`cc-core-loop-tick` 在 `cc-panels` 折叠/展开渲染正常；`/loop` 交互面板支持暂停/恢复/立即跑/删除；原生 `setStatus("loop", ...)` 同步更新与清空。
- **AC-14（CCTUI Footer Pill 联动）**：`pi-claude-code-tui` 在 `CoreSnapshot.loop` 存在活跃/暂停/空态/缺失/畸形数据时渲染正确且不抛错；`footerLineText` 在不同宽度与 `editorHasText` 下满足所有长度与裁切不变量；旧版 core 无 `loop` 字段时完全兼容。
- **AC-15（既有硬不变量与工具预算零回退）**：`CORE-STAB-01`（system prompt 字节级恒定）、`TOOL-SURF-01`、`TOOL-BUDGET-01`（常驻 5 工具预算 0 净增）、`GOAL-STAB-01`、`lint-comments`（无文件头/横幅/日期注释）、`lint-console`（运行时零 `console.*`）全绿。
- **AC-16（双仓库全量门禁通过）**：
  - `pi-claude-code-core`：`pnpm run check`、`pnpm run test`（确认输出包含 `extensions/loop/tests`）、`pnpm run contracts` 全部 exit 0；
  - `pi-claude-code-tui`：`pnpm run check`、`pnpm test`、`pnpm run test:oracles`、`pnpm run gaps`（新改代码零 gap）、`node --expose-gc scripts/bench-runtime.mjs` 全部通过。
- **AC-17（文档与契约表同步）**：`test/contracts/README.md` 已登记新契约并更新既有行；`docs/en/loop.md` 与 `docs/zh/loop.md` 同步齐备；`docs/en/architecture.md`、`docs/zh/architecture.md` 及两仓库 `CHANGELOG.md` 已更新。
