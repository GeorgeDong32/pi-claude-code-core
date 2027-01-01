# bg-shell — Background Shell Tasks

> English. 中文版: [../zh/bg-shell.md](../zh/bg-shell.md)

**Directory**: `extensions/bg-shell/`
**Origin**: vendored from `gvanderclay/pi-bg-bash` v0.2.1 (MIT), Copyright (c) 2026 Gage Vander Clay — adapted for core (BG-D1)

## What it does

Gives the model's `bash` tool a `background: true` flag.
A background call spawns the command detached in its own process group,
appends stdout+stderr to a session log, and returns a task id at once:

```
~/.pi/agent/cc-core/logs/bg-shell/<sessionId>/bg-<n>.log   (0700, owner.pid marker)
                                                          (.log.gz after completion)
```

When the command exits, the agent receives **one completion message**
(customType `cc-core-bg-shell`, `deliverAs: "steer"`, `triggerTurn: true`,
`display: false`) carrying exit status, runtime and a pointer to the output — never the
output itself (CC `<task_notification>` parity: the notification has a
summary only, so the agent reads the output with `TaskOutput` and the read
renders as a tool-call row in the TUI) — it is injected into the running
turn when the agent is busy and starts a turn when it is idle, so the model
never sleeps-and-polls. The notification is agent-side only (CC
`task_notification` parity): the TUI renders no `[cc-core-bg-shell]` block.
The user-visible face is the status row (BG-ENTRY-03): every completion
and every user kill appends a display-only session entry (`pi.appendEntry`
— not sent to the LLM). CH E5: stopping a task that had already ended
appends its REAL end state and exitCode at most once — never a `killed`
row unless a kill actually ended it, and nothing at all when the row was
already appended. Rendering belongs to pi-claude-code-tui
(`lib/bg-task-row.ts`): a `⏺ Background Task(bg-N)` pseudo tool row with a
state-colored dot plus a `⎿` detail gutter, visually paired with the
`TaskOutput` rows the agent emits next (CC `task_status` parity; replayed
on resume). core registers no renderer on purpose — first-wins lookup
would permanently shadow the TUI's.
A watcher process (outside the task's group) kills the group if pi dies.

## Tool surface (CC-parity names, BG-D3)

| Tool | Purpose |
|---|---|
| `bash` (overridden) | adds `background` / `description` (a short human label, CC parity — shown with the id everywhere tasks are listed); without them it is pi's own bash over the same wrapper. The `waitFor` parameter is gone (0.1% hit rate): use `background: true` and `TaskOutput` with `block: true` |
| `TaskOutput` | incremental read from the task's read position; `latest`; optional `block: true` waits for the task to end first — up to `timeout` seconds (above 0, default 30, maximum 600, out-of-range values throw), a user message ends the wait early with the output so far |
| `TaskStop` | SIGTERM to the process group → grace → SIGKILL; no completion message follows |
| `TaskList` | codemode-only (`tools.TaskList({})`): one line per task: id, state, runtime, command; `TaskOutput` / `TaskStop` unknown-id errors point at it |

**Schema budget (TOOL-BUDGET-01).** The three resident tools are priced on
every run by `test/lib/tool-surface-slimming.test.ts`: `bash` ≤ 288 estTok
(net ≤ 140 over pi's builtin), `TaskOutput` ≤ 120, `TaskStop` ≤ 50. Their
descriptions state only the contract (background, auto-promote, read/stop);
parameter semantics live once, in `parameters.*.description`, and behavior
notes travel with the results that produce them — the completion message names
`TaskOutput`, the stall nudge names `TaskStop` and the piped-input remedy.

When the agent reads a finished task through `TaskOutput`, the read claims
the notification (CC `markTaskNotified` parity): the tool result already
carries the output and the exit state, so no redundant completion message
follows — otherwise it would queue behind the very turn that did the reading.
Since E4 (SPEC SR, 2026-11-15) the claim runs through the registry's
`claimCompletion`, so it reports the end the way every other completion does
minus the message: the status row is appended (BG-ENTRY-03) and the log is
gzipped once the process group is gone — a read landing between the exit and
the next poll tick no longer leaves the task unreported. A blocking
`TaskOutput` (`block: true`) holds its task (`waiting` counter) while it
waits, so neither the poller nor a kill path can send the completion
underneath it — the waiter claims it; a wait aborted before claiming leaves
`notified` false, and the next poll tick reports normally.

`/tasks` opens the management panel (TUI: enter = output view, x = kill after
confirm, q/esc closes, 1 s refresh; RPC degrades to `ui.select`; no-UI prints
the list). `ctrl+shift+b` promotes the running foreground call(s); a foreground
call outlasting 120 s (unless `sleep`) promotes itself. An explicit `timeout`
no longer disables that auto-promotion (BH-R4, D-BH-2 — never guess units:
models pass milliseconds as seconds, so the 120 s safety net must stay
armed): the call still promotes at 120 s and the timeout becomes the promoted
task's deadline, exactly as for `background: true`; a timeout shorter than
the threshold still hard-caps the foreground run.

## Hardening (inherited from upstream, kept intact)

- exit markers carry a per-task nonce — output cannot forge them (sanitize
  strips markers from everything the model sees)
- 100 MiB log cap → kill + `__CC_BG_LIMIT__` marker; gzip only after the
  completion message is out
- `session_shutdown(reason === "reload")` keeps tasks, every other end kills them
- resume: ids skip any `bg-<n>` whose log/`.log.gz` already exists, and
  `session_start` seeds the counter past the ids the session's status
  entries recorded (CH E6) — pruned logs no longer reset numbering to `bg-1`
- CH E2: the `"…" never appeared` note is a promotion-path-only message;
  the normal-exit and error paths no longer append it (models passing
  placeholder `waitFor` values drowned the agent in it); the `waitFor`
  parameter itself has since been removed

## Completion delivery: steered into the run, batched per tick (cc-core addition, 2026-11-24; steer since 2026-12-21)

The completion message used to be a `followUp` held while the agent was
busy and flushed at `agent_settled` with `triggerTurn: true`. A run that had
already worked around the pending task (re-ran it, read its log file) was
then woken for a second run that only acknowledged the message: a second
`agent_end`, and for hook-driven UIs a second Stop notification seconds
after the first. CC avoids this by attaching task notifications to the
current turn — `query.ts` drains `next`-priority commands right after the
tool results, "so Claude can respond to them in the current turn"; only what
arrives while idle goes through the between-turns drain. pi's
`deliverAs: "steer"` is that injection point: the message is delivered after
the current assistant turn's tool calls, before the next LLM request, and
the agent loop keeps going while steering messages are pending, so it stays
one run and one `agent_end`. Rules (`registry.ts` `notifyOnce` /
`flushPending`):

- The task is marked `ready`; the flush at the end of the poll tick sends
  everything that came due in that tick as ONE message with
  `{ deliverAs: "steer", triggerTurn: true }` (a single task keeps the frozen
  BG-MSG-02 text and `details`; several go as
  `Background tasks finished (N):` with one `- <id> (<desc>) · <state> · ran
  <runtime> · <command>` line each and `details {id, ids, tasks[], batch:
  true}`), and only a successful send appends the status rows (CH-6: no row
  without a delivered message). A kill path outside the poll flushes at once.
- A model that read the end itself (`claimCompletion`) before the tick clears
  the pending message on the spot, so nothing is sent for information it has.
- A send that throws leaves the items pending for the next tick; `endSession`
  drops everything pending; `hasPending` keeps the poller alive while
  anything is pending.

Tests: `tests/steer-followup.test.ts`.

## Stall watchdog (cc-core addition, 2026-11-24, CC LocalShellTask parity)

A background command blocked on an interactive prompt used to sit until its
deadline. On every poll tick, a running task whose log has not grown for 45 s
(`STALL_THRESHOLD_MS`; output growth restarts the clock) gets its last 1 KiB
read: if the LAST line looks like a prompt (`(y/n)`, `[y/n]`, `(yes/no)`,
`Do you|Would you|Shall I|Are you sure|Ready to …?`, `Press any key|Enter`,
`Continue?`, `Overwrite?`), one nudge per task goes out on its own channel
(`stallPending`, delivered the same steer way): `Background task bg-N (desc)
appears to be waiting for interactive input (no output for 45s).` + the tail
+ `Stop it with TaskStop … re-run with piped input … TaskOutput reads more.`,
with `details {id, state: "running", stall: true}` under the same
customType. A non-prompt tail only resets the 45 s clock (a slow build is
never reported). The nudge never touches `notified` — the completion still
goes out when the task ends — appends no status row, and is dropped if the
task ended before it was flushed (the completion says it). Tests:
`tests/stall-watchdog.test.ts`.

## Check-pipeline exit guard (cc-core addition, 2026-11-24)

`pipefail.ts`: the model writes `pnpm test 2>&1 | tail -25` more often than
not (55.6% of test/build/check command segments in 30 days of session logs),
and the status the tool then reports is tail's — a red run reads as success.
When `needsPipefail(command)` is true, `launch()` runs that invocation's shell
with `-o pipefail` (`pipefailArgs`, bash/zsh only — dash `sh` rejects the
option), so the `__CC_BG_EXIT__` marker carries the pipeline's status.

Scoped on purpose: only a check-like command (`pnpm/npm/yarn/bun/npx
test|check|lint|build|…`, `vitest`, `tsc`, `cargo/go test`, `pytest`, `make`,
`just`, `./gradlew`, `dotnet test|build`) as the upstream of a real pipe
(`|`/`|&`, never `||`, quotes stripped); pipelines ending in `grep -q` /
`rg -q` / `grep -c` are skipped (the model reads grep's status there); a
command that already mentions `pipefail` is left alone. The flag applies to
the whole invocation, so other pipelines in the same command also become
truthful — intended. `CC_CORE_BG_DEBUG` logs a `pipefail` event per guarded
launch. Tests: `tests/pipefail.test.ts` (detection on real log shapes, argv
per shell, one real launch proving marker 127 vs 0).

## Foreground output: what the model reads (cc-core additions, 2027-01)

Everything the model reads of a command's output goes through `sanitize.ts`:
ANSI stripped, control characters dropped, and `\r` progress bars folded to
their last frame per line (a frame glued into one line 1,241 times across the
2,974-session replay; Pi's own `!` pipeline only deletes the `\r`). A
foreground result that Pi's bash tail-truncated past 2,000 lines / 50 KB (its
`fullOutputPath` is set) is rebuilt as a 1/3 head + 2/3 tail of the WHOLE
saved file at the model's character budget (`CC_CORE_BASH_MAX_CHARS`,
default 16000), naming the omitted range (`lines A-B of N`) and keeping the
file for `grep -n` / `sed -n`; a file past 10 MiB is sampled from 256 KiB
head+tail windows and reports omitted bytes instead of unknown line numbers.
The exit status (`Command exited with code N`) is re-appended after the
truncation, `structuredContent.output` keeps its own 1 MiB budget, a read
failure falls back to Pi's text, and an output under Pi's limits passes
through byte-identical. Tests: `tests/sanitize.test.ts`,
`tests/truncate-middle.test.ts`.

## Native Windows (2026-12-20)

On win32 `launch()` does not run the POSIX `sh` wrapper and watcher (no process
groups, and a long command would cross a Windows command line). It starts the
zero-dependency Node runner `extensions/bg-shell/win32-runner.mjs` detached with
the log fd as stdout/stderr and the whole launch as one JSON value in the
`CC_CORE_BG_SPEC` environment variable; the runner deletes the variable before it
starts the command. The shell comes from pi's `getShellConfig()` with its
`commandTransport`: `argv` appends the command, `stdin` writes it to the shell,
`env` hands it over in `PI_BASH_COMMAND` (Git Bash builds cut long `bash -c`
arguments; the shell unsets the variable before the command runs). The runner
writes the same markers as POSIX: `\n__CC_BG_EXIT__:<nonce>:<code>\n` when the
command ends (127 when the shell cannot start), and every second it checks pi's
pid — when pi is gone while the task still runs it writes
`\n__CC_BG_GONE__:<nonce>\n`, kills the tree (`taskkill /PID <pid> /T /F`) and
leaves. Everything above `port.ts` (registry, output, notify, foreground,
TaskOutput / TaskStop / TaskList, promote) is shared.

`port.ts` is built per platform: POSIX keeps the process-group signals, win32
answers liveness from the positive pid and signals the tree with `taskkill /T
/F` (console processes cannot be terminated gracefully, so SIGTERM and SIGKILL
are the same call; a failed kill reports `false`). `pipefailArgs` reads the
shell's basename on either separator without `.exe`. `renameSync` /
`unlinkSync` in `launch.ts`, `logs.ts` and `lib/settings.ts` retry a transient
`EPERM` / `EBUSY` / `EACCES` on win32 (three retries, 150 ms in total); `chmod`
is skipped there. `review`'s `run-cmd` spawns with `windowsHide` and ends a
timed-out tree with `taskkill` on win32.
## Environment (test seams, not user config)

`CC_CORE_BG_DEBUG=1` (JSONL debug log), `CC_CORE_BG_PROMOTE_MS`,
`CC_CORE_BG_GRACE_MS`, `CC_CORE_BG_LOG_LIMIT_BYTES`,
`CC_CORE_BASH_MAX_CHARS` (foreground bash result budget in characters,
default 16000).

## Contracts

`BG-DISK-01` (log layout, cc-core unified logs root) and `BG-MSG-02`
(completion customType) — see `test/contracts/README.md`.

## Known deviations from CC

CC's `/tasks` also lists agent/teammate/workflow tasks and offers `f`
(reattach to foreground). We manage shell tasks only and pi has no turn
reattach — both are deliberate scope cuts (DEVIATIONS).

CC's `TaskOutput` blocks by default and takes its `timeout` in milliseconds.
Core's `block` defaults to false (the notification already wakes an idle
agent, so a plain read stays the common case) and `timeout` is in seconds —
above 0 and finite, default 30, maximum 600; an out-of-range value throws
(`timeout is in seconds (not ms); must be a finite number above 0`, or
`timeout is in seconds (not ms); maximum is 600` past the cap) instead of
being clamped, and `timeout` without `block: true` throws too (E4, D-SR-3;
SR-1b).

## Known deviations from upstream pi-bg-bash

Upstream 0.5.0+ removed timer-based auto-promotion entirely (only `waitFor`
matches or the user shortcut promote now). Core keeps auto-promotion and, since
BH-R4, extends it to calls with an explicit `timeout` (which becomes the
promoted task's deadline) — a deliberate vendored deviation (D-BH-2; DEVIATIONS).
Upstream has no blocking `TaskOutput` at all: `block`/`timeout` and the
claim-on-read report (status row + gzip) are core additions (E4, SPEC SR).
