# Session Loop（`/loop`）

会话内定时循环：为当前活会话提供固定间隔、一次性延时与标准 5 字段本地 Cron 三种调度，在空闲时唤醒 agent 做巡检、轮询或提醒。状态经 `CoreBus`（`CoreSnapshot.loop`）与 `aboveEditor` widget 呈现，`pi-claude-code-tui` 在 footer 渲染 pill。规格：`spec/2026-12-31-session-loop.md`。

## 边界

- **零磁盘持久化**：loop 只活在当前进程的 `Symbol.for("cc-core.loop.registry")` 注册表里；跨重启请用系统 `launchd`/cron + `pi -p`。
- **单会话绑定**：`/reload` 不中断（注册表交接）；`quit` / `new` / `resume` / `fork` 一律彻底清空，绝不复活。
- **后台子代理禁用**：`PI_SUBAGENT_CHILD=1` 时不启调度器，`loop_create` 拒绝。
- **零外部依赖**：Cron 与时长解析全部自写，无新 npm 依赖。
- **System prompt 零改动**：三个模型工具全为 `exposure: "codemode"`，无 `promptSnippet`/`promptGuidelines`（CORE-STAB-01 / TOOL-SURF-01 / TOOL-BUDGET-01 不回退）。

## 命令

```text
/loop                                  有任务开管理面板；无任务打印用法
/loop list                             列出 id / 状态 / 周期 / 已跑 / 下次触发
/loop pause [id|all]                   暂停（省略且仅 1 个时作用于该个）
/loop resume [id|all]                  恢复（goal 互斥；从 now 重算）
/loop stop [id|all]                    删除

/loop 5m check ci                      间隔循环，首次立即（runImmediately: true）
/loop in 30m deploy check              一次性延时
/loop cron "0 9 * * 1-5" standup       5 字段本地 Cron
/loop */5 * * * * check ci             裸 5 token cron
/loop check ci every 20m               尾部 every 提取（不误伤 `check every PR`）
/loop check ci                         默认每 10m
```

Flags（写在子命令/时间表达式前）：`--now` / `--delay` 强制首次触发；`--max N` 跑 N 次自停；`--once`（仅 cron）到下一个匹配点跑一次后移除。时长范围 60s–7d，组合如 `1h30m`（大单位在前）。递归/互斥拦截：prompt 以 `/loop` / `/goal` / `/goal-*` 开头直接拒绝。

## 模型工具（codemode）

- `loop_create({ prompt, interval? | delay? | cron?, recurring?, maxRuns?, runImmediately? })` —— 三选一；受 goal 互斥、10 个上限、子代理禁用约束。`runImmediately` 的立即执行不嵌套在工具里，而是置 `due` 等空闲窗口。
- `loop_list()` —— 当前会话全部 loop。
- `loop_delete({ id | "all" })` —— 循环自停的正道；tick 正文里带此指引。

## 调度状态机（`scheduler.ts`）

- 1s tick：休眠检测（相邻 tick > 60s 判 OS 休眠，错过的触发一律不补跑：周期从 `now` 重算、一次性移除并通知）；清醒忙碌期 cron 滞后 > 120s 同样跳槽不补跑。
- 空闲派发：`!isCompacting && !hasBlockingGoal && ctx.isIdle() && !hasPendingMessages() && runningLoopId === null` 时，从 `due` 任务里取 `nextFireAt` 最小者，每次最多 1 个；宿主派发抛错 fail-open（保 `due` 重试）。
- 斜杠命令 prompt 走 `pi.sendUserMessage(…, { expandPromptTemplates: true })`；200ms watchdog 兜底释放 `runningLoopId`，本地扩展命令不卡死调度。
- `agent_end` 观测：`stopReason === "aborted"` → 该 loop 立即暂停（`interrupted by user`）；连续 2 次 `error` → 暂停并带错误摘要；成功清零计数。
- 压缩避让：`session_before_compact` 至 `session_compact`/`session_compact_failed` 期间不派发。
- 上限：`MAX_JOBS = 10`；周期任务 7 天后自动过期移除。

## goal ↔ loop 严格互斥（LOOP-EXCL-01）

`lib/session-exclusivity.ts` 的两个纯判定（`isGoalOccupyingSession` / `isLoopOccupyingSession`）驱动双向拦截：goal 处于 focused `active`/`paused` 或 `drafting` 时不能建/恢复 loop；存在任何 loop 时 `/goal <topic>`、`/goal resume`、`propose_goal_draft` 与 `session_start` 磁盘收养续跑均被拒绝（原 `/goals`、`/goals-set`、`/goal-focus`、`/goal-resume` 已于 2027-01-02 并入 `/goal`）。只读查询（裸 `/goal`、`get_goal`、`/loop list`）不拦截。`CoreSnapshot.goal.drafting` 由 draft-start/cancel/applied 即时发布。

## 总线纪律（LOOP-BUS-01）

`coreBus().publish({ loop })` 只在状态转移时调用（create/fire/pause/resume/delete/expire/reload-reconcile/shutdown）；1s tick 与 widget 的 1s 渲染 timer 里零 publish，空闲期 `revision` 增量恒为 0。`CoreCommand` 的 `loopPause` / `loopResume` / `loopStop`（`id` 省略 = 全部）驱动同一状态机。

## UI

- `aboveEditor` widget（槽 `loop`）：`⟳` 运行态 / `◐` 暂停态，树形行列出最多 3 个任务 + `+N more`；无任务彻底卸载。仅在有 active 任务时挂 1s 纯渲染刷新（不 publish）。
- 原生 footer 兜底：`ctx.ui.setStatus("loop", "⟳ 1 loop · next 4m")`。
- transcript 面板：`cc-core-loop-tick` 经 `cc-panels` 的 `shapeLoopTick` 折叠为一行 `⟳ Loop lp-1 · every 5m · #3 — <prompt 首行>`。
- `/loop` 交互面板（TUI）：`p` 暂停/恢复、`r` 空闲立即跑一次、`x` 删除（确认）、Enter 详情、`Esc`/`q` 关闭；非 TUI 回退 `ui.select` / 纯文本。
- `pi-claude-code-tui`：footer 在 `bgPill` 之后渲染 `loopPill`（`readCoreLoop` 纯读取，畸形数据不抛错，旧 core 无该字段完全兼容）。

## 契约

`LOOP-BUS-01`、`LOOP-UI-01`、`LOOP-EXCL-01` 已登记于 `test/contracts/README.md`；测试在 `extensions/loop/tests/` 与 `test/contracts/loop-contracts.test.ts`。
