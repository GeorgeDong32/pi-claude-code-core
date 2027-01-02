# Session Loop (`/loop`)

In-session scheduled loops: fixed intervals, one-shot delays and standard 5-field local cron for the current live session, waking the agent when idle for checks, polling or reminders. State ships over `CoreBus` (`CoreSnapshot.loop`) and an `aboveEditor` widget; `pi-claude-code-tui` renders a footer pill. Spec: `spec/2026-12-31-session-loop.md`.

## Boundaries

- **Zero disk persistence**: loops live only in the in-process `Symbol.for("cc-core.loop.registry")`; cross-restart scheduling belongs to system `launchd`/cron + `pi -p`.
- **Single-session binding**: `/reload` preserves loops (registry handoff); `quit` / `new` / `resume` / `fork` clear everything, never resurrecting from history.
- **Subagent children disabled**: with `PI_SUBAGENT_CHILD=1` the scheduler never starts and `loop_create` refuses.
- **Zero external dependencies**: the cron and duration parsers are hand-written; no new npm dependencies.
- **System prompt untouched**: all three model tools are `exposure: "codemode"` with no `promptSnippet`/`promptGuidelines` (CORE-STAB-01 / TOOL-SURF-01 / TOOL-BUDGET-01 hold).

## Commands

```text
/loop                                  management panel with jobs, usage without
/loop list                             list id / status / schedule / runs / next fire
/loop pause [id|all]                   pause (omitted with exactly one loop targets it)
/loop resume [id|all]                  resume (goal mutex; reschedules from now)
/loop stop [id|all]                    delete

/loop 5m check ci                      interval loop, first run immediate (runImmediately: true)
/loop in 30m deploy check              one-shot delay
/loop cron "0 9 * * 1-5" standup       5-field local cron
/loop */5 * * * * check ci             bare 5-token cron
/loop check ci every 20m               trailing every extraction (never eats `check every PR`)
/loop check ci                         default every 10m
```

Flags (before the subcommand/schedule): `--now` / `--delay` force the first fire; `--max N` self-stops after N runs; `--once` (cron only) removes after the next matching slot. Durations span 60s–7d, combinable largest-unit-first (`1h30m`). Recursion/mutex guard: prompts starting with `/loop`, `/goal` or `/goal-*` are rejected outright.

## Model tools (codemode)

- `loop_create({ prompt, interval? | delay? | cron?, recurring?, maxRuns?, runImmediately? })` — exactly one schedule; subject to goal mutex, the 10-job cap and the subagent ban. An immediate first run never nests inside the tool: it sets `due` and waits for an idle window.
- `loop_list()` — every loop in this session.
- `loop_delete({ id | "all" })` — the sanctioned self-stop path; tick messages carry this hint.

## Scheduler state machine (`scheduler.ts`)

- 1s tick: sleep detection (a >60s gap between ticks means OS sleep — missed triggers never catch up: periodic jobs reschedule from `now`, one-shots are removed with a notice); an awake-busy cron slot missed by more than 120s is skipped the same way.
- Idle dispatch: when `!isCompacting && !hasBlockingGoal && ctx.isIdle() && !hasPendingMessages() && runningLoopId === null`, the due job with the smallest `nextFireAt` fires, one per window; host dispatch errors fail open (keep `due`, retry).
- Slash-command prompts go through `pi.sendUserMessage(…, { expandPromptTemplates: true })`; a 200ms watchdog releases `runningLoopId` so local extension commands never stall the scheduler.
- `agent_end` observation: `stopReason === "aborted"` pauses the loop immediately (`interrupted by user`); 2 consecutive `error`s pause it with an error summary; success resets the counter.
- Compaction avoidance: no dispatch between `session_before_compact` and `session_compact`/`session_compact_failed`.
- Caps: `MAX_JOBS = 10`; recurring jobs expire after 7 days.

## goal ↔ loop strict mutual exclusion (LOOP-EXCL-01)

Two pure predicates in `lib/session-exclusivity.ts` (`isGoalOccupyingSession` / `isLoopOccupyingSession`) drive both directions: a focused `active`/`paused` or `drafting` goal blocks loop create/resume; any loop blocks `/goal <topic>`, `/goal resume`, `propose_goal_draft` and the `session_start` disk-adoption continuation (the former `/goals`, `/goals-set`, `/goal-focus`, `/goal-resume` all folded into `/goal` on 2027-01-02). Read-only queries (bare `/goal`, `get_goal`, `/loop list`) are never gated. `CoreSnapshot.goal.drafting` publishes on draft-start/cancel/applied.

## Bus discipline (LOOP-BUS-01)

`coreBus().publish({ loop })` fires only on state transitions (create/fire/pause/resume/delete/expire/reload-reconcile/shutdown); the 1s tick and the widget's 1s render timer never publish, so idle `revision` delta is exactly 0. The `CoreCommand` kinds `loopPause` / `loopResume` / `loopStop` (omitted `id` = all) drive the same state machine.

## UI

- `aboveEditor` widget (slot `loop`): `⟳` running / `◐` paused heading, tree rows for up to 3 jobs plus `+N more`; fully unmounted when empty. A 1s render-only refresh timer runs only while a job is active (never publishes).
- Native footer fallback: `ctx.ui.setStatus("loop", "⟳ 1 loop · next 4m")`.
- Transcript panel: `cc-core-loop-tick` collapses via `cc-panels`' `shapeLoopTick` to one line `⟳ Loop lp-1 · every 5m · #3 — <first prompt line>`.
- `/loop` interactive panel (TUI): `p` pause/resume, `r` run once when idle, `x` delete (confirm), Enter details, `Esc`/`q` close; non-TUI falls back to `ui.select` / plain text.
- `pi-claude-code-tui`: the footer renders `loopPill` right after `bgPill` (`readCoreLoop` pure read; malformed data never throws; old cores without the field are fully compatible).

## Contracts

`LOOP-BUS-01`, `LOOP-UI-01` and `LOOP-EXCL-01` are registered in `test/contracts/README.md`; tests live in `extensions/loop/tests/` and `test/contracts/loop-contracts.test.ts`.
