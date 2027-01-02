# goal — Goal Lifecycle

> English. 中文版: [../zh/goal.md](../zh/goal.md)

**Directory**: `extensions/goal/`
**Origin**: forked from capyup/pi-goal `0.6.0` @ `ec2bcbe` (P2; provenance and
diff whitelist in [FORK.md](../../extensions/goal/FORK.md))

## What it does

Gives the agent a durable goal contract: discussion-based creation with user
confirmation, focused execution with continuation prompts, pause/resume with
structured blocker reports, an independent completion auditor, and
continuation prompts that keep being sent until the objective is audited
complete.

The sisyphus variant was removed on 2026-12-09 (debloat spec W-C4): the
`/sisyphus` and `/sisyphus-set` commands, the `sisyphus` parameters of
`create_goal` / `propose_goal_draft`, the drafting/tweak prompt branches, the
widget badge and the legacy `step_complete` tool are gone. One goal style
remains. Old on-disk files whose JSON header still carries `"sisyphus": true`
load silently as plain goals (the field is ignored), old `goal_created` ledger
lines that carry it still parse, and `pi-goal-event` details with a legacy
`focus: "sisyphus"` render with the plain Goal noun.

## Key surfaces

- **Commands**: `/goal` only (2027-01-02 consolidation, 13 → 1): bare `/goal` shows
  the focused goal (or the open-goal summary); `/goal <topic>` starts the intent
  discussion; `/goal pause [note]`, `/goal resume [note]`, `/goal clear [note]`
  manage the focused goal (`clear` archives it and also cancels a draft). The
  auditor settings dialog moved to `/core goal-settings`; `/goals-set`,
  `/goal-tweak` and `/goal-note` were dropped without a replacement.
- **Tools**: `propose_goal_draft`, `goal_question`, `goal_questionnaire`,
  `get_goal`, `update_goal`, `pause_goal`, `abort_goal`, `apply_goal_tweak`
  (names in `goal-tool-names.ts`). All eight carry `exposure: "codemode"` —
  nothing in the tool list, callable from codemode scripts as
  `tools.update_goal(...)` etc.; `create_goal` no longer exists (tool-surface
  slimming). The declared set is the same in every goal state and holds no goal
  tool at all. The lifecycle tools and core-only codemode scripts are allowed by
  the `core-internal` rule family, so they never wait for the classifier; the
  drafting prompt asks for `tools.propose_goal_draft({ objective, autoContinue })`
  from a codemode script. After a goal was stopped earlier in a turn, a codemode
  script that reaches nothing but `get_goal` still passes the turn lock.
- **Messages**: `pi-goal-event` custom messages (`goal-record.ts#GoalEventDetails`,
  details `{ kind, goalId, status, objective, timestamp }`, kind ∈ checkpoint /
  drafting / active / paused / complete / aborted / resync / stale-legacy);
  `pi-goal-audit-event` entries stay `viewOnly` for the transcript only.
- **Widget/status**: `goal` widget + `goal` status slot (contract P0-CT-07/08);
  `goal` channel on the bus (objective, status, token/time usage; the
  published snapshot keeps a `sisyphus` flag that is now always `false`).
- **Disk**: `<cwd>/.pi/goals/` — state, ledger, archive (layout frozen,
  P0-CT-09; see `storage/goal-files.ts`).
- **Env**: `PI_GOAL_AUTO_CONFIRM` auto-confirms proposals.

## Internal map

| File | Notes |
|---|---|
| `goal-lifecycle.ts` | The pool/focus/drafting state owner (P2-2 + the 2026-10-09 encapsulation pass, DEVIATIONS #120): transition verbs — `create` / `focus` / `unfocus` / `pause` / `pauseByAgent` / `resume` / `activate` / `setUserNote` / `complete` / `terminate(kind, by)` / `retireForReplacement` / `reconcileFromDisk` / `restore`, plus the path verbs `applyUsage` (accounting adoption) / `recordAuditAttempt` / `applyTweak` (the authoritative objective write) / `persistRecord` / `syncObjectiveFromDisk` / `refreshDisplayFromDisk` — each carrying its full effect set through injected ports (clock/continuation/entries/ledger/storage/UI); the drafting intents, per-turn flags, and get_goal nudge counters are module-private and writable ONLY through the closed event entry `handle(event)` (turn-start / turn-stopped / tool-call / usage-accounted / draft-start·cancel·applied / nudge-reset / agent-settled / dispose). The old silent primitives (`adopt`/`replacePool`/`setFocusedSilently`/`removeFromPool`) and the raw `setGoal` writer are module-internal; every value that escapes (`focused()` / `pool` / `confirmationIntent` / `TransitionReport.record`) is a defensive copy and every record entering the pool (verb inputs, storage port results) is cloned at intake, so no caller or port keeps a live alias into owned state. `TransitionReport` is a read-only description (incl. the post-archive terminal record) — never a to-do list |
| `goal.ts` | Main assembly: the `goalExtension(pi, deps)` factory — lifecycle/UI/continuation-loop construction, accounting + persist baseline, the fifteen `pi.on` handlers, and the pinned registration sequence (renderers → commands → questionnaire tools → goal tools → the factory-time `setActiveTools`; order pinned by `tests/goal-registration-order.test.ts`). Pure helpers, commands, and tool registrations live in the six split modules below (E13a, SPEC SR 2026-11-15). The in-turn stop lock is set ONLY by the four real stop tools' successful execute (`pause_goal` / `abort_goal` / `update_goal=complete` / `apply_goal_tweak`, D3=A spec 2026-10-07 P0-2); every other tool call is progress-neutral — allowed, no progress credit, no lock (progress exceptions read the host's real `event.input` field). Usage accounting sums ALL FOUR token channels (`input`/`output`/`cacheRead`/`cacheWrite` — cache-inclusive, DEVIATIONS #69; extraction in `goal-turn-usage.ts`) plus the provider-reported USD cost (`usage.cost.total`). `tool_result` events carrying execution usage (subagent runs, codemode `models.classify`/`generateImages`) are accounted too — a goal's ledger therefore includes delegated model spend, not just the parent thread. **BH-R1 (spec 2026-11-14-backtest-hardening)**: at the `agent_end` continuation decision point the run's last assistant `stopReason` is inspected — a non-error termination resets the per-goal consecutive-error counter, and two consecutive `stopReason:"error"` terminations pause the goal THROUGH the lifecycle pause verb (`pauseReason` = `provider error: <first 120 chars of errorMessage>`, suggested action → `/goal resume`, user notified) instead of re-queueing forever (backtest: 2,241 errors / 13h / 111M tokens on one session). The aborted branch keeps its user-pause behavior; a deliberate `/goal-resume` starts a fresh counter. **BH-E1 (same spec)**: usage accounting is IN-MEMORY per event — no `pi-goal-state` entry, no md rewrite, no disk rescan on usage events; usage reaches disk at exactly three points (each `agent_end`, only when the in-memory usage differs from the last persisted snapshot; `session_shutdown`; any real state transition, which persists immediately carrying the latest usage). The persisted entry format is untouched (P0-CT-08); between persists the in-memory usage is the live authority and every disk re-adoption preserves it via the max-merge. Backtest: 98.8% of persisted entries differed only in usage/updatedAt; a 50-turn run went from 50 entries to 1 |
| `goal-turn-usage.ts` | Message classification + four-channel token/cost extraction (`assistantTurnTokens`/`assistantTurnCost` — cache-inclusive, DEVIATIONS #69; `toolExecutionUsage` for execution-reported usage; `usageEntryAccounting` for `usage` entries pi recorded during the run — classifier, compaction, subagent, auditor spend, `cache_warm` excluded; `lastAssistantStopReason`, the BH-R1 probe). Pure module |
| `goal-summary.ts` | Usage summary text (`detailedSummary`), the serializable widget projection (`widgetGoalProjection` + exported `WidgetGoalProjection`, DC4b), and the missing-criteria notice (`missingCriteriaLines`, G3-C20) with the third-attempt threshold (G3-C21). Pure module |
| `goal-settings.ts` | The auditor settings dialog (`/core goal-settings`: provider/model/thinking_level) — reads/writes only the auditor config file |
| `goal-commands.ts` | `createGoalCommands(pi, deps)`: the fifteen `/goal*` command registrations + handler helpers, moved verbatim from goal.ts; session state arrives via a narrow deps object (`lifecycle` typed as `GoalLifecycle` — #120 encapsulation); returns `focusGoalCommand` (reused by `session_start`). Registration order pinned by `tests/goal-registration-order.test.ts` |
| `goal-tools.ts` | `registerGoalTools(pi, deps)`: the eight goal tool registrations in original order; `getRunningGoalId` passed as a live getter (runningGoalId is factory state mutated per run); `PI_GOAL_AUTO_CONFIRM` read at call time; the `StringEnum` shim + `COMPLETE_STATUS` live here. Registration order pinned by `tests/goal-registration-order.test.ts` |
| `goal-core.ts` | Rendering/status helpers (footer status, duration/token formatting, one-line summary) |
| `renderers.ts` | Message renderers (result / event / audit-event) — carved from the wiring (arch review C6), testable without the factory |
| `goal-record.ts`, `goal-pool.ts`, `goal-ledger.ts` | State model: active/paused records, open-goal pool, usage ledger; `goal-record.ts` also holds the frozen session-entry constants (`pi-goal-state/-focus/-event/-audit-event`, P0-CT-08), the `pi-goal-state` v3 payload (`goalDetails`) and injected-goal-id parsing |
| `goal-policy.ts` | Execute-time gates for the lifecycle actions: completion / pause / abort against goal status, `validateNoDraftingPhase` (refused during a confirmation or tweak interview), `validateDraftingInterview` (question tools answer only inside the focused goal's interview). Visibility no longer gates anything: the lifecycle tools are codemode-exposed. |
| `goal-draft.ts`, `goal-questionnaire.ts` | `/goal <topic>` intent discussion → `propose_goal_draft` → Confirm/Continue dialog |
| `goal-auditor.ts` | The auditor runs in its own in-memory session, so its assistant usage is appended to the parent session as `usage` entries (`kind: goal-audit`, note = goal id; pi ≥ 1.8).  Independent completion auditor; its approval gates `update_goal(status=complete)`. AR1005-AU-02: the session's entire remaining lifecycle is try/finally-covered from the moment creation resolves — cancel-during-creation skips the prompt and disposes once; subscribe/prompt/unsubscribe failures all still dispose; a late completion after timeout/abort can only clean up (never approves). `sessionAdapter` is the internal test seam (controlled adapter vs the real `createAgentSession`). **BH-E6 (spec 2026-11-14-backtest-hardening, reproduced)**: the prompt await is raced against the abort signal — a stream that ignores the abort used to hang `prompt()` past the flow's timeout return and skip the dispose finally (session leak); on abort the await now settles and the session is disposed exactly once (still the only disposal site) |
| `goal-audit-flow.ts` | Completion-audit orchestration (B7 step 2): config resolution, started/rejected/passed event trio, ledger writes, bounded-wait envelope. AR1005-AU-01: internal-cancellation result established FIRST, external signal connected then checked for pre-abort (a pre-aborted call never invokes the auditor and returns the existing rejected outcome); timer + both listeners released on every exit path. The trio is view-only (2026-11-02): every `pi-goal-audit-event` emission carries `details.viewOnly` and the context handler drops it from model requests — the audit conclusion reaches the model exactly once, through the `update_goal` tool result |
| `goal-accounting.ts` | **The activity clock (AR1005-GO-A)**: owns the current goal, the activity-segment start and each unfinished goal's millisecond remainder. `settle` returns floor((elapsed+carry)/1000) whole seconds and KEEPS the remainder (the old floor-then-reset lost sub-second fragments on every event — 8 × 250 ms tool ends recorded 0 s of a real 2 s); `preview` is a side-effect-free display read; `pause` drops the segment but keeps per-goal carries (drafting/pause/focus switches); `forget` releases a completed/cleared goal's carry. Carries never cross goals; disk records stay integer `activeSeconds` (frozen format — a restart loses at most the current segment's sub-second remainder, never per-event loss again). Injectable clock seam (tests pass a fixed clock; production uses a monotonic clock; wall-clock timestamps stay with `nowIso`). **GO-B (same-event read convergence, reshaped by BH-E1)**: the per-usage-event disk snapshot is GONE — a usage event parses ZERO files (memory-only). The run-boundary `agent_end` sync owns the event-read context instead: ONE pool parse per run boundary, shared by the reconcile AND the flush's persist prompt-merge (the focused file is parsed exactly once per boundary; the next boundary re-reads and observes external objective/status/autoContinue edits and deletions). Commands, persists without the context, state transitions and post-await paths keep fresh reads; `writeActiveGoalFile` safety (path/symlink checks, atomic write) untouched |
| `goal-compaction.ts` | Keep the goal context within budget across long runs |
| `goal-questionnaire.ts` | Structured interview tools for ambiguous intents |
| `storage/goal-files.ts` | `.pi/goals/` disk layout |
| `prompts/goal-prompts.ts` | Prompt templates |
| `widgets/` | Goal widget + notifications |
| `FORK.md` | Fork provenance: upstream baseline, diff whitelist, license note |

## Invariants & gotchas

- **Prefix stability for the whole lifecycle**: the goal module writes exactly
  one constant into the system prompt — `GOAL_MODE_SKELETON`, a fixed "Goal
  mode" section appended before `## Rules` on every run — and nothing else:
  no objective, status, verdict or counter ever enters it. All goal state
  reaches the model as append-only `pi-goal-event` custom messages
  (`display:false`): `active` (Confirm/focus/resume, session start or tree
  switch with a focused active goal; carries the objective, the user note and
  a one-line nudge — the lifecycle rules live once in `GOAL_MODE_SKELETON`), `paused` (pause_goal, /goal pause, provider-error
  pause; carries the reason), `complete` (audit approved; auditor summary),
  `aborted`, `resync` (the first run after a compaction; delivered with
  `deliverAs: "nextTurn"` so a mid-run compaction still sees it) and the
  `checkpoint` continuations. Checkpoints alternate: the first after any
  `active` message is the full `continuationPrompt` (audit checklist), then
  `CHECKPOINTS_BETWEEN_FULL - 1` sparse ones, then full again; a rejected audit is
  attached to exactly one checkpoint (re-derived from the ledger after a
  restart, or carried by the pause message if the goal is paused first). The
  `context` handler only filters `viewOnly` audit entries; it never rewrites
  earlier goal messages (the old stale-checkpoint rewrite is gone — a stale
  checkpoint is simply aborted at `before_agent_start`). Pinned by
  `test/contracts/goal-prompt-stability.host.test.ts` (GOAL-STAB-01) on a real
  `AgentSession` through `/goal <topic>` → Confirm → checkpoints → `/goal pause` →
  `/goal resume` → `/goal clear`: every request's system prompt is the same
  bytes — goal and modes each contribute only their constant skeletons — each
  request's event sequence is a prefix of the next one's, and the declared
  tool set never changes. The prefix therefore never moves in a session
  (CORE-STAB-01 covers the modes side).
- **Tool prompting (slimmed 2026-12-06)**: the six lifecycle tools are
  codemode-exposed; `GOAL_CODEMODE_ACTIONS_LINE` rides the constant skeleton
  once (plus `get_goal`'s status-aware hint in its result — the tool carries no
  prompt metadata). Injected texts
  never restate the primer: `active` carries header + objective + user note +
  a one-line nudge, sparse
  checkpoints are three lines without the objective (a compaction re-sends it
  with the resync), the full checkpoint keeps objective + notes + four audit
  lines, and the tweak prompt is a positive protocol with no retired tools.
  Texts that name a lifecycle tool always use the `tools.` form. Byte budgets
  are pinned in `extensions/goal/tests/goal-prompts.test.ts` (skeleton ≤ 900,
  `goalPrompt` ≤ 700, sparse ≤ 450, tweak ≤ 1 000 chars). The auditor's
  system prompt (`GOAL_AUDITOR_SYSTEM_PROMPT`) carries the role, the
  read-only / cwd-only constraints and the verdict format; its user prompt
  carries only the objective, the claim and the goal details.
- Subagent child sessions (`PI_SUBAGENT_CHILD`) never adopt disk goals or arm continuations (goal-hijack fix, GH-02/03).
- Provider errors never loop the continuation (BH-R1): two consecutive `stopReason:"error"` run terminations pause the goal through the lifecycle pause verb; the user is told to check the provider/quota and run `/goal resume`.
- The completion auditor is authoritative: completion is only archived when
  its report approves; do not bypass it on `update_goal`.
- Pause is the structured way out of blockers; abort only for
  user-requested/obsolete/impossible goals.
- **Stable declared set**: `syncGoalTools` never adds or removes a tool by
  goal status or phase (it only guarantees the work tools are declared); it
  re-runs every turn and is idempotent because nothing ever removes those
  tools from the declared set (plan gates at call time). The drafting-phase rules that visibility used to enforce
  are execute-time gates: `validateNoDraftingPhase` (complete / pause / abort
  refused during a confirmation or tweak interview) and
  `validateDraftingInterview` (the question tools answer only inside one).
  Every injected prompt names the codemode call form; a bare `update_goal(...)`
  call is not a declared tool. `"deferred"` exposure is not an option here:
  pi registers `tool_search` inactive (see `docs/en/notes.md`).
- Upstream fork files must keep their provenance notes — check `FORK.md`
  before rewriting forked logic.

## Tests

`extensions/goal/tests/` — node:test via tsx (16 suites: statemachine,
policy, ledger, record, pool, draft, questionnaire, auditor, compaction,
files, prompts, widget, notifications, tool-names, event-render, core).

**Fail-open hooks and atomic writes (2026-12-08, W-PR2.1 / W-PR2.2).** Every
`pi.on` handler in `goal.ts` is wrapped in `guarded(...)`: a throwing host
API logs `[goal] hook failed open: …` and returns `undefined` (no block, no
message edit); `before_agent_start` still returns the prompt with the goal
skeleton. `atomicWriteGoalFile` uses a `randomUUID()` temp name (two writes
in the same millisecond no longer collide) and unlinks the temp file when
the write or rename throws. Pinned by `tests/goal-fail-open.test.ts` and
`tests/goal-files.test.ts`.
