# Smart Compaction (extensions/compaction)

The 14th core module: a takeover compaction controller that pre-computes
summaries in the background (parallel to the main conversation), proposes
them as `turn_end`/`agent_before_settle` boundary drafts, and confirms every
proposal against the host's own branch record (`ready → proposed →
committed`). Native compaction stays on as the overflow/threshold/manual
fallback leg — a manual `/compact` without instructions now takes Smart
Compaction's cut and validation first (ready snapshot → await an in-flight one
→ regenerate inside `fallbackDeadlineMs`) and only falls back to native when
that fails; `/core compact now` instead summarizes in the background and
commits at the next safe boundary while the session keeps working, a switch to
a model with a smaller window starts computing at once when the context is
past the new start point — the pre-switch model writes only the summary of a
context the new model cannot fit, and is forgotten once that summary commits
or the session resets — and so does a resumed session that already sits past
the start point (no timers). `/core compact now` restarts a refused cycle on
request, says plainly when it cannot start (infeasible window, degraded
controller) and never leaves a pending commit behind a failed generation; the controller's fallback leg can supply a precomputed or
freshly-generated summary to the native path (`session_before_compact`),
always behind the hard capacity gate V8a.

Full design: `spec/2026-11-08-smart-compaction-takeover.md` (§5 requirement
table). This page carries the mechanism summary and the W2 calibration
record.

## Runtime Measurements (SC-MET-01)

Only `on` writes the phase rows of the display-only `cc-core-compaction-metrics`
v1 entry: compute-start/compute-ready/proposal/applied/fallback-start/fallback-end.
Rows contain timestamps, random correlation ids, token pressure, the effective
threshold, configured ratios, phase/degraded state, and durations. They contain
no conversation, summary, file paths, or credentials. The compression
parameters do not change.

Since 2026-12-09 (debloat spec W-C5) this is the single compaction log: the
former `cc-core-compaction` telemetry (SC-ENT-01) is no longer written; every
cycle outcome — applied / served / discarded / fellthrough / infeasible /
refused, with its reason, origin, validated flag and the debug fields
`conflictEdit`, `summaryModelFallback`, `ledger`, `cutClass`, `summaryChars`,
`tokensBefore`/`tokensAfter`, `computeMs`/`applyMs`/`waitedMs` — is an
`event: "outcome"` row of the same entry, written in `on` and `shadow` (so the
shadow-mode native-summary audit still lands). Since 2026-12-27 (spec
`2026-12-26-context-economics` §5.1) a refused row also carries `failures` (the
validation failure codes), `attempts` and `summaryModel`; an applied row carries
`summaryModel` and `commitReason` (the position the commit landed on:
`task-end` / `run-goal-step` / `git-commit` / `verified` / `forced`), and every
phase row carries the effective `startTokens` / `forceTokens` in tokens
(`windowTokens` only when `commitWindow` is `auto`). A refused or fellthrough row
whose reason is `ledger-self-check-failed` / `ledger-over-budget` also carries
what the ledger self-check found: `missing` (the first 20
`tierA-id:` / `tierA-status:` / `tierB:<entryId>` items, ids only — never
directive text), `missingTotal`, `ledgerChars` (the real block size even when
it landed over budget), `ledger` (the degradation counters) and
`degradationLevel` (the 0–6 ladder level the block last fit at). Before
2026-12-17 these rows carried the bare reason, and a field refusal could not be
told apart from an over-budget one. Outcome rows carry no token,
threshold or phase fields; `summarizeCompactionMetrics` and the replay scripts
only count phase rows, and session files written before that date still hold
readable `cc-core-compaction` entries.

From this checkout, aggregate session files locally (no model/network calls):

```sh
pnpm exec tsx scripts/sc-report.mjs ~/.pi/agent/sessions [--json] [--since <ISO>]

```

The JSON report includes compute latency/lead-token p50/p90, threshold fallback
phases (late compute versus missing/unusable snapshot), and separate manual/
overflow counts. `observedEarlyTakeoverRate` = confirmed pre-threshold draft
commits / (all confirmed draft commits + threshold fallback attempts).
Overridden proposals never count as commits; missing pressure is not success.
Applied rows preserve proposal-time pressure because post-compaction usage can
be null (H7). Partial/incomplete sessions and failed fallback attempts remain
visible in the counters. No samples means null, not 100%.

This is an **observed operational ratio**, not replay's counterfactual M1:
an early commit prevents the threshold crossing that would define the replay
denominator. `counterfactualM1Available:false` explicitly prevents treating
these measurements as proof of the >=90% release target. Prior 0.52 replay
results below have not been recalibrated by adding instrumentation.

## Mechanism in one page

- **Boundary clock**: a host boundary is observed once; the subsequent
  apply-time `propose` transition does not tick again. Distinct `turn_end`
  and `agent_before_settle` events still each tick (including null-pressure
  observations); cooldown settings retain their existing boundary unit.
- **Pressure policy** (`policy.ts`): `T_n = contextWindow − effectiveReserve`,
  `P = tokens / T_n`; precompute at `preRatio`, propose at `applyRatio`,
  joint feasibility (`POL-09`) before anything starts.
  `commitWindow: "auto"` (2026-12-27, spec `2026-12-26-context-economics`
  §2.2 / §3.2; default `"off"`) replaces the two ratios per session with a
  plan in tokens: force line `T_n − 12K`, window `min(45K, 12% × T_n)`, start
  point = force line − window − growth p90 of this session's own summary calls
  (default 17K until three samples exist; a new summary model starts over).
  POL-09 still gates the plan; when it cannot fit, the static ratios apply.
  Once the summary is ready the controller waits inside the window for a
  natural stop — task / run / goal end or a successful commit from the start,
  a passed test only past the half — and commits at once on the force line.
  `/core compact` status shows the plan; phase rows record `startTokens`,
  `windowTokens` and `forceTokens`.
- **Commit / test signals** (`signals/commands.ts`) read pi's tool-result
  message as pi writes it: `toolCallId`, `toolName` and `isError` on the
  message, the output in its text blocks. `isError: true` is always a failure;
  the text only adds failures a pipe or a trailing command hid from the exit
  status (nonzero counts, runner failure marks, `exit=1`-style echoes) — never a
  bare "error"/"failed", which successful runs print ("0 failed") and commit
  subjects carry. State-only and custom entries interleaved between tool
  results do not hide the owning call. The ledger's verification scan uses the
  same verdict.
- **Cutpoint** (`cutpoint.ts`): capacity-first window
  `[keep, min(keep + slack, tailMax)]`, host-faithful legality, semantic
  scoring (user/idle-gap/plain-turn/tool-turn + W7/W8 signals). Since
  2026-12-27 (spec `2026-12-26-context-economics` §3.1): signal weights are
  looked up through the settings keys (`signals/generic.ts#signalWeight`), so
  all eight signals fire under default settings; the `user` boundary is the
  position *before* a user message (the latest request stays in the kept tail);
  `git-commit` / `verified` / `tool-turn` fire after the last tool result of a
  call (multi-tool calls supported, a failed commit or test does not count);
  `goal-step` only counts `complete` / `aborted` events and cuts at the turn
  boundary that follows. A cut right after a user message is a last resort,
  used only when no other legal position fits the tail window.
- **Summarizer** (`summarizer.ts`): pi's public `compact()` through a
  `streamFn` wrapper — per-sub-call classification/capture, `maxTokens`
  injection, reasoning off, two-layer validation (SUM-04), one hardened
  retry. Every summarizer call is recorded in the session as a `usage` entry
  (`kind: compaction`) so the footer's cost counts it (pi ≥ 1.8). Since
  2026-12-27 (spec `2026-12-26-context-economics` §2.1) the instructions state
  the length cap (target 20,000 characters, hard limit `maxSummaryChars`, merge
  a previous summary instead of copying it) and quote the latest request; the
  retry hint names the real failure (too long → shorten, empty / truncated /
  reasoning-only → complete); a summary that after the retry only misses
  headings or stays within 1.5× the cap is accepted and the waived gates are
  recorded (`softAccepted` + `failures` on the compute-ready / applied rows);
  empty, truncated, reasoning-only, file-listing-only and missing-section
  results still refuse. A refusal records `failures`, `attempts` and
  `summaryModel`. The controller may retry halfway between the refusal
  pressure and the force line even inside `refusedCooldownTurns`, so one more
  try always precedes the force line; a successful commit clears the refusal
  count and the cooldown (degrade counts consecutive failures only).
- **Apply** (`apply.ts`): V1–V10 prechecks (V10 = hold), draft with a
  reconciliation nonce, branch-scan reconcile → committed/lost, post-commit
  conflict-edit audit.
- **File lists** (`preparation.ts`): the `<read-files>` / `<modified-files>`
  tail lists this cycle's files newest first, then whatever the previous
  compaction recorded — whether pi wrote it (`details`, no `fromHook`) or SC
  did (`details.ccCore`) — capped at 100 modified / 50 read. Before
  2026-12-27 SC skipped its own commits when seeding, so every compaction
  restarted the lists from scratch. The per-cycle extraction itself is still
  pi's (SUM-02 differential test); the merged tail replaces pi's appended
  one after `compact()` returns.
- **Ledger** (`ledger/`): deterministic, regenerated at apply time, budget
  12 000 chars with a six-step degradation ladder and a Tier A/B self-check.
  Since 2026-12-27 (spec `2026-12-26-context-economics` §3.3) the
  `## Directives (verbatim)` section lists only the compressed region's own
  user messages, newest first, verbatim, within `directivesMax` (5 000 chars)
  and `maxDirectiveLines`; there is no classification and nothing is carried
  from the previous summary (cross-session rules live in `AGENTS.md` / rules,
  and the narrative's "Constraints & Preferences" covers this session). Older
  messages collapse into one line naming the session file and preferring
  `session_recall` (ask mode prompts for reads outside the cwd,
  `session_recall` does not). rex-flow dispatch texts and pasted templates
  are filtered out. The block stays `v="1"` and the heading is unchanged, so
  older session files read the same; the self-check covers what was rendered.
  (Until 2026-12-17 it demanded the dropped lines too, so a session whose
  carried + fresh directives passed 100 was refused on every boundary until a
  native compaction — the dominant field failure of the O2 trial: 12 refusals
  and 2 threshold fallbacks across two machines.)
- **Fallback** (`fallback.ts`): `session_before_compact` supply leg under a
  single total deadline; native summaries are audited (FB-08), never
  intercepted.
- **Seam** (`lib/compaction-seam.ts`): goal/modes hooks fire exactly
  once per confirmed commit (draft path) and once via their own pi events
  (native path). The same seam carries **ledger providers**: the module that
  owns on-disk state hands compaction its ledger view
  (`registerCompactionLedgerProvider`; goal registers `goal` with its active
  goal records), so compaction never reads another module's files.

Configuration: `~/.pi/agent/core-compaction.json` (ST-02), env
`PI_CORE_COMPACTION=off|shadow|on`, command `/core compact [status|mode …]`.
`shadow` = fully passive: no precompute, no drafts, no fallback supply — only
the FB-08 native-summary audit remains (DEVIATIONS SC-5).

Default: **`on`** — user-approved 2026-11-10 (DEVIATIONS SC-1 recovery
clause ②), a user override rather than a gate pass: the replay facts stand
(cross-machine deduplicated M1 = 39/50 = 0.78 vs the 0.90 full-sample
target, feasible cohort 92.9%; second-machine corpus now supplied) and the
real-machine H-SC evidence list remains open (SC-3). Automatic demotions
are unaffected; rollback is one line (`PI_CORE_COMPACTION=shadow`).

**POL-07 propose gate (A1, 2026-11-10 review fix)**: the draft path itself now
evaluates apply-point safety — the LAST assistant entry's stopReason is read
from the boundary branch (covers both `turn_end` and `agent_before_settle`);
`length` boundaries never propose, so native recovery is never swallowed.
**Served transition (A2)**: after the fallback leg supplies a snapshot, the
phase leaves `ready` (idle) — the controller re-precomputes instead of
re-proposing a consumed draft. **Overridden bound (A3)**: lost(overridden)
re-proposals are capped — once the CUMULATIVE per-session override count
reaches `OVERRIDE_DEGRADE_AFTER = 2` (exported from state.ts, same family as
conflictEditDegradeAfter) the controller degrades to shadow; EVERY overridden
occurrence writes APP-08 discarded telemetry (`reason:"overridden"`).

**Batch D hardening (2026-11-10 review)**: `off` is now fully silent — the
FB-08 native-summary audit is gated too (G5 byte-identical; `shadow` keeps
it, SC-5). Ledger carry-over (LED-02b) and run-id extraction read only the
LAST complete v1 block of the previous summary, and the composed narrative
is tag-sanitized — a forged `<cc-core-ledger>` block echoed by the LLM can
no longer shadow the real ledger (D4). The ladder's step ⑤ clamps only the
goal objective — id/status identity fields stay verbatim (LED-01⑤, D5).

**Batch B5 (2027-01-02, hot path)**: each call site computes
`lastSummaryTokens` once (it reads the branch) and hands it to
`windowPlanFor` / `jointFeasibility`, and one apply point builds at most one
`buildSessionProjection()` — the commit-position read, `tryPropose`,
`composeFinalSummary` and `gatesForSnapshot` share it. Pure refactor, same
values (DEVIATIONS #179).

## W2 replay calibration record (2026-11-09)

Tool: `tsx scripts/compaction-replay.mjs <corpus>… [--self-check] [--json]`
(aggregates only — INV-7). Corpus: the local machine's pi sessions
(1 166 jsonl files; 11 sessions with a derivable threshold, 23 native
threshold events). This is the historical baseline. The second-machine
corpus was added on 2026-11-10; see the cross-machine section below for the
latest results and limitations.

| Metric | Result (fixed-ratio defaults) | Notes |
|---|---|---|
| M1 threshold-precommit rate | **0.52** (12/23) | target ≥ 0.90 NOT met on this sample — attribution below |
| M2 cut legality | 1.00 (by construction, pinned by CUT-01) | |
| M3 tail ≥ keep | 0.65 | small-view fallbacks on tiny post-compaction segments |
| M3b capacity / V8b-at-apply | 1.00 / 1.00 | capacity-first selection holds on real trajectories |
| M4 split share | 0.10–0.30 across schemes | below native's (semantic boundaries find more turn starts) |
| M6 native blocking | total ≈ 2 238 s over 23 events; p50 ≈ 103 s, p90 ≈ 171 s | matches E1's 53–171 s band |
| M7 feasibility coverage | 10/11 sessions feasible | 1 small-window session (T_n ≈ 45.7 K) correctly infeasible (R15) |
| M8 estimate deviation | p50 ≈ 0.52, p90 ≈ 0.59 | chars/4 vs usage scale — the calibration factor below exists because of this |
| M9 turn increments | p50 526 / p90 2 057 / p99 6 456 / max 26 623 tokens; >5 K: 1.9 %, >15 K: 0.18 %, >30 K: 0 % | bursts exist but stay well under a 25 K lead |
| M10 wasted compute | 0.18 (fixed-ratio) / **0.00** (fixed-lead-25k/50k/75k) / 0.51 (naive adaptive) | |

**O1/O2 three-scheme comparison** (M1 / M3b / M10):

| Scheme | M1 | M3b | M10 |
|---|---|---|---|
| fixed-ratio (defaults) | 0.52 | 1.00 | 0.18 |
| fixed-lead-25k | 0.52 | 1.00 | 0.00 |
| fixed-lead-50k | 0.52 | 1.00 | 0.00 |
| fixed-lead-75k | 0.52 | 1.00 | 0.00 |
| rate-adaptive (naive) | 0.52 | 1.00 | 0.51 (V8b 0.50) |

Findings:

1. **M1's 11 misses attribute to**: 8/23 from ONE small-window session
   (T_n ≈ 45.7 K — POL-09-infeasible at default params by design, R15; the
   controller correctly refuses to serve it); 3/23 in multi-compaction
   sessions — **unattributed**: the instrumented trace shows them as
   marginal misses under the median-T_n proxy (precompute not started or P
   below the apply ratio), which is *consistent with* a threshold-estimate
   artifact; but `tokensBefore` is the context size at compaction time, not
   the configured threshold, so controller/timing factors cannot be ruled
   out (wording corrected in the 2026-11-11 pre-release review).
2. **Naive rate-adaptive is strictly worse** (M10 0.51, V8b-at-apply 0.50 —
   early snapshots grow past the efficiency gate). Any adaptive scheme must
   co-solve with POL-09, as the spec's O1 note requires. **Default stays
   fixed-ratio**; adopting fixed-lead is the only marginally better
   candidate on this sample (M10 0.00) but M1 does not move — O2 decision
   stays open for the user (no default change without it).
   *Superseded 2026-12-06:* the M10 0.51 / V8b 0.50 numbers were an artifact
   of an inverted trigger formula in the replay, not of the idea — see
   [Replay Fidelity Fixes](#replay-fidelity-fixes-2026-12-06).
3. **Scale calibration**: persisted message chars/4 ≈ 22–40 % of the usage
   the host thresholds on (system prompt + tool definitions — POL-10's
   overhead). The replay scales cut-view message sizes per session
   (`sessionCharScale`, median ≈ 3.0); production needs no such factor —
   V8a estimates are calibrated from `getContextUsage()` directly.
4. **Appendix C defaults stand** pending the second-machine corpus and the
   user's O2 call.

Self-check: `tsx scripts/compaction-replay.mjs --self-check` (also pinned by
`test/lib/compaction-replay.test.ts`).

## Cross-Machine Replay (2026-11-10)

Same repair-worktree code, defaults, and summary-latency model; only the
corpus changes. All runs are offline: no model calls, parameter changes, or
default-mode changes. Raw sessions stay in a private local temporary directory,
never in the repository or report output. Air supplied 367 JSONL files
(391,052,581 bytes), all parseable. One live file continued growing after a
single retry; the snapshot is 3,141 bytes behind the final remote inventory,
not atomic or inclusive of subsequent appends.

| Corpus Definition | JSONL / Files With Inferred Threshold | M1 (Default Fixed Ratio) |
|---|---|---|
| Local, historical per-file convention | 1,167 / 11 | 12/23 = 52.2% |
| Air, per-file | 367 / 12 | 29/29 = 100% |
| Cross-machine, conservatively deduplicated | 1,487 / 21 | **39/50 = 78.0%** |

Deduplication collapses 44 identical files and one shorter append-only
snapshot of the same session id. Two local files sharing an id but containing
divergent histories each have one compaction; exclude both from the pooled
sample rather than counting correlated branches independently or choosing the
better result. The unfiltered pooled result is 41/52 = 78.8%, also below 90%.
This is a corpus/convention change, not an algorithm improvement. Neither
source has malformed JSONL; logs without session headers can only be
deduplicated by content hash.

**Diagnostic cohorts do not replace the release denominator**: the 20 files
classified feasible achieve 39/42 = 92.9%. One session with inferred
`T_n≈45.7K` contributes eight infeasible events. Three remaining misses occur
in feasible multi-compaction sessions; all three have been traced per-event
(instrumented simulateSession trace, 2026-11-10; attribution wording
corrected in the 2026-11-11 pre-release review): replayed against the
per-session median `T_n` (441K/446K), all three were marginal — the
controller was either still below the precompute ratio or holding a ready
snapshot whose P never reached the apply ratio when the inferred crossing
fired. That is *consistent with* a median-proxy estimation error but does
NOT prove it: `tokensBefore` is the context size recorded at compaction,
not the configured threshold (late compactions land far above it), so its
spread cannot establish that the real crossings sat 119K–229K below the
median. The root cause remains unattributed — controller or timing factors
cannot be ruled out; real-machine `cc-core-compaction-metrics` proposal/
discard reason codes are the arbiter. Production uses the host's live
effective threshold (H8) and has no median approximation. The tool infers T_n from median historical
`tokensBefore`, fixes keep at 20K, and does not independently identify the
historical compaction trigger reason. These are replay proxies, not verified
real windows or observed online takeover rates. Air's inferred thresholds
span roughly 251.6K–643.6K; the difference is not evidence of faster hardware.

| Scheme (Deduplicated Pool) | M1 | M10 Wasted Compute |
|---|---|---|
| Fixed ratio (defaults) | **78.0%** | 6.1% |
| Fixed lead 25K | 70.0% | 2.0% |
| Fixed lead 50K | 74.0% | 0.0% |
| Fixed lead 75K | 76.0% | 1.3% |
| Naive rate-adaptive | 78.0% | 33.7% (V8b-at-apply pass rate 68.2%) |

The second-machine evidence item is now supplied. Keep fixed-ratio defaults;
**full-sample M1 still misses the release target**. Do not substitute the
feasible subset as the denominator. H-SC interactive acceptance and endpoint
compliance remain pending. Reproduce each source with
`pnpm exec tsx scripts/compaction-replay.mjs <session-directory> --json`;
pool only the deduplicated inputs, never average the two percentages.

## Default-On Field Data (2026-11-14)

First read-only collection after the user-authorized default-on landing
(2026-11-11). Method: both machines' `~/.pi/agent/sessions/` JSONLs were
searched for `cc-core-compaction` (the telemetry entry until 2026-12-09) / `cc-core-compaction-metrics` entries;
matches were copied to a private `/tmp` directory outside the repository,
analyzed, and deleted afterwards. Only counts and durations are reported —
no session content. Air was read over read-only ssh.

Inventory (strict entry-shape match, not prose mentions):

| Machine | Sessions With Entries | ST-01 Entries | Metrics Entries |
|---|---|---|---|
| Local | 0 | 0 | 0 |
| Air | 3 | 3 | 12 |

Correction to the interim count: the previously reported "34 ST-01 entries in
4 files, 2 metrics entries in 1 file" for this machine was prose contamination
— backtick mentions in assistant messages and observation-pack text objects,
zero real telemetry entries. Air's `rg` absence additionally produced a false
"NONE" on the first probe; grep confirmed the inventory above. Air runs the
git-clone install at commit `426f8e9` (includes the 2026-11-11 default-on
rework) with no `core-compaction.json`, so the default `mode: "on"` applied.

All 12 metrics rows and all 3 ST-01 entries are timestamped 2026-11-12 (the
three sessions themselves started 2026-11-02…11-04 and were resumed later).
Each session contains exactly one complete precompute cycle:

| Session (Air) | Commit Pressure | T_n | estPostTokens | summaryChars | computeMs | Outcome |
|---|---|---|---|---|---|---|
| online_platform 01a19f76 | 378,002 | 500,000 | 129,525 | 17,570 | 66,708 | applied |
| SFC_AMASGO 01a19a55 | 392,749 | 500,000 | 171,814 | 26,633 | 62,455 | applied |
| SFC_AMASGO 01a1a5c0 | 375,267 | 500,000 | 219,552 | 32,121 | 82,721 | applied |

Aggregates (`scripts/compaction-metrics.mjs`, 0 malformed lines):

- SC-6 observed early-takeover rate: **3/3 = 1.0** — 3 early confirmed draft
  commits / (3 confirmed draft commits + 0 threshold fallback attempts);
  manual 0, overflow 0 (reported separately per SC-6).
- No adverse events at all: 0 discarded, 0 refused, 0 threshold/overflow/manual
  fallbacks, 0 fallback failures, 0 shadow degradations (`degraded:false` on
  every row, `conflictEdit:0` on every ST-01 entry); every cycle is
  `origin:"precompute"`, `validated:true`.
- computeMs p50 66,708 / p90 82,721; apply elapsedMs 12–26 (draft commit is
  off the critical path). Commit pressure landed 107K–125K below T_n;
  compute-start lead p50 129,816 / p90 199,705 tokens.
- Compression: estPostTokens is 34.3% / 43.7% / 58.5% of the pre-commit
  pressure (estimates, not measured post-compaction context).

**Assessment: insufficient data.** Three cycles in three long-running sessions
is far below any stability/reliability, compression-effect, or time-saving
evaluation standard (O2). "Zero adverse events in 3 cycles" is consistent with
the design intent but is not evidence of release quality — no extrapolation is
made, and M1 remains unavailable on field data (`counterfactualM1Available:
false`). SC-1's three unattributed replay misses are **not adjudicated** by
this sample: they require discard/refusal reason codes, and this sample
contains zero discarded/refused events — the item stays open. One observation
(not a defect): in two sessions the confirmed commit landed hours after
compute-ready (≈4.7 h / ≈8.5 h, overnight or long-idle sessions) — the draft
is held ready and commits at the next host boundary, per design.

Reproduce: `pnpm exec tsx scripts/compaction-metrics.mjs <jsonl-or-dir>`.

## Real-Machine Acceptance (2026-11-15, SR batch)

Interactive H-SC acceptance executed on a real TUI (pi 1.5.2 driven through
rex PTY panes, model `CPA/glm/glm-5.3-flash` via the localhost:8317 proxy,
isolated sandbox HOME + `PI_CODING_AGENT_DIR`, controller snapshot from
`git archive`). Scenario settings per spec §7.3: `modelOverrides` put T_n at
120K on the 1M window (reserveTokens 880000, keepRecentTokens 8000); a
corpus of ~99 KB seeded-random files (~23K tokens each) drove context past
thresholds; observation-pack was disabled per scenario (it projects large
reads and keeps context below threshold — acceptance and projection are
mutually exclusive, an environment note, not a defect).

| Scenario | Outcome | Key evidence |
|---|---|---|
| H-SC-1 precompute takeover | PASS | proposal @91,369 (0.75 line), metrics four beats, ST-01 `applied/validated`, zero native spinner events, 91k→45k same-run continuation |
| H-SC-2 resume after compaction | PASS | `--continue` replays "Session compacted 1 time", answers from summary without re-reading |
| H-SC-3 ratio-group 0.98/0.99 + fallback leg | PASS | single-turn double read → 120,421; `origin:"native-backfill"`, fallback 18.8 s ≪ 150 s deadline; probe saw `session_before_compact`+`session_compact` |
| H-SC-4 manual /compact | PASS | native spinner captured; entry `fromHook:false`, no ccCore origin; controller FB-08 audit-only |
| H-SC-5 `PI_CORE_COMPACTION=off` / `enabled=false` | PASS (both legs) | off: zero trace (earlier batch); disabled-in-config: `mode: shadow (configured on)`, zero telemetry |
| H-SC-6 summary-model failure chain | PASS with caveat | dead model → `refused/reason:"error"`, cooldown shown, native takeover at 120,707, session survives. Caveat: the CPA proxy routes unknown model ids to a default backend, so a persistently-dead model is not constructible via CPA; direct-endpoint injection stays pending |
| H-SC-7 rex-flow ledger | Mechanism PASS | trusted-path board association; summary ledger lists run/open tasks/closed tasks (one line each)/gate/sentinels; decoy board absent. A real orchestrator-driven run remains pending evidence |
| S3 GLM endpoint compliance | PASS (observable criteria) | thinking-off summaries are real body text, not truncated (3,674 and 5,861 chars; 8192-token cap injected for the second). MiniMax / OpenAI-compatible endpoints pending (single provider on this machine) |

Host-side findings recorded by the same batch: AR1005-RU-HOST PASS; AR1005-ST-HOST
⑪ adjudicated with the premise INVERTED on pi 1.5.2 (message_end fires after
the SessionManager append — the modes cache marks dirty on multiple events by
design and never relied on the ordering); XPKG-09-HOST async face (timer-
registered mid-turn widget lands at map tail under both load orders). Full
field-level ledger: `~/.cache/pi-core-acceptance/2026-11-15/LEDGER.md` (raw
jsonl/screens stay outside the repository). Outstanding: H-SC-7's real
orchestrator run, S3's remaining endpoints, H-SC-6 direct-endpoint fault
injection; SC-1's three unattributed misses still have no reason codes.
TR batch close-out (2026-11-15, sandbox `~/.cache/pi-core-acceptance/2026-11-15-tr/`):
most of the items left open above are now settled. H-SC-7's real orchestrator run:
**all criteria PASS** — a full L2 pipeline ran for real (planner / 3 workers /
gatekeeper as independent sessions, t1–t3 merged, one rework round); compaction
landed exactly between t2's merge and t3's dispatch (tokensBefore 90,282, ST-01
applied/validated, 9,369-char summary); the summary ledger `[flow r1 · reviewing]`
carried the open run, one line per merged task, the open t3, and the sentinels,
with the decoy board absent from the ledger; after compaction, t3 was dispatched
from ledger ids with protocol commands only and zero board re-reads. S3-MiniMax
PASS (M3.1-Flash, applied/validated, 2,533-char body); S3-OpenAI-compatible PASS
(full openai-completions adapter path, 3,041-char body); H-SC-6 strict leg PASS
(a genuinely dead endpoint 127.0.0.1:9: precompute refused + cooldown → native
threshold trigger → the regenerate leg uses the session model by design
(`summaryModel` governs precompute only) → a real summary via native-backfill →
session survived). This closes the earlier note that CPA's fallback routing made
a persistently dead model unconstructible. Still pending evidence: S3-GPT (the
CPA deployment has no gpt backend, 400 unknown provider; resume condition = a
routable GPT endpoint); SC-1's three unattributed misses still have no reason codes.

## Replay Fidelity Fixes (2026-12-06)

A second audit of `scripts/compaction-replay.mjs` found six model defects; five
are fixed and the W2 finding 2 above turned out to be an artifact of the first:

1. **Rate-adaptive trigger inverted.** The formula divided the window by the
   summary's share of it, so a slow session (long window, small share) got a
   *negative* trigger and precomputed at turn 1 — only sessions growing
   ≥ 60 K/min behaved. Now `trigger = T_n − window × fraction` (slow → starts
   at the precompute line, fast → near the threshold).
2. **cutView never sliced at the previous compaction** — every evaluation
   re-fed the whole history. The window now starts at the last compaction's
   `firstKeptEntryId`; the turn a native compaction lands on is not evaluated
   as a boundary. The view carries real text, tool-call arguments and
   tool-result output (length-padded to the calibrated scale), and the four
   production boundary signals are passed, so they can fire. `native-equivalent`
   cuts are reported separately (`m3c`) instead of failing the tail-floor rate.
3. **Threshold inference polluted.** `sessionThreshold` took the median of all
   `compaction` entries; controller drafts (`fromHook: true`, 0.75·T_n) and
   manual `/compact` pulled it down (375 K / 327 K instead of 500 K on today's
   corpus). It now takes the upper cluster of native entries; sessions with
   controller commits are excluded from the counterfactual
   (`sessionsExcludedControllerEra`); manual compactions reset the window and
   are reported (`manualCompactions` / `manualServed`). `--tn` overrides;
   `--keep-recent` and `--window` replace the hardcoded 20 K / T_n+16 K.
4. **V8b and the fallback legs.** The efficiency gate runs production's
   `estimatePost` on real content lengths (summary + kept tail + measured
   overhead). A crossing settles as `precommitted`, `fallbackSupply` (draft
   ready on the crossing turn), `fallbackWait` (computing, ready within
   `fallbackDeadlineMs`) or `nativeFull` with a reason code; the report gains
   `m1b_takeoverRate` and `m6b_savedBlockingShare` (blocking ms avoided /
   native proxy).
5. **M8 evaluates `estimatePost`** instead of the hardcoded chars/4 + 20 K
   (the `void est` is gone). Caveat: the replay view omits thinking blocks,
   custom entries and prior summaries, so M8 (p50 ≈ 2.0) measures view
   completeness more than the estimator; a faithful M8 needs a real
   projection.
6. Not done (phase 2): compaction-count / prefix-cache cost of an earlier
   `applyRatio`, measured latency profiles, parameter sweep, dedup.

Re-run on the local corpus (1 533 files; 11 sessions / 12 native threshold
crossings; 13 manual compactions; 7 controller-era sessions excluded):

| Scheme | M1 | M1b takeover | M6b saved blocking | M3b V8b | M10 wasted |
|---|---|---|---|---|---|
| fixed-ratio 0.60 | 1.00 | 1.00 | 1.00 | 1.00 | 0.17 |
| fixed-lead-25k | 1.00 | 1.00 | 1.00 | 1.00 | 0.00 |
| fixed-lead-50k | 1.00 | 1.00 | 1.00 | 1.00 | 0.00 |
| fixed-lead-75k | 1.00 | 1.00 | 1.00 | 1.00 | 0.05 |
| rate-adaptive (fixed) | 0.75 | 1.00 | 1.00 | 1.00 | 0.00 |

Reading: W2's "11 misses" were the small-window session's eight events (now
read as manual compactions — they never crossed 0.9·T_n) plus three manual
`/compact` calls at 122–441 K in a 500 K session; the controller cannot
precommit before a manual call, so they were never misses. Two of today's
12 crossings (445 K, 167 K) are likewise probably manual — the known limit of
inferring T_n from the data alone; a per-model window table is phase-2 work.
Fixed-ratio's remaining waste is the post-commit re-compute on trajectories
that never shrink. The corrected rate-adaptive is no longer "strictly
worse" (0.00 waste, 1.00 takeover, 3/12 served by fallback-supply). Tests:
`test/lib/compaction-replay.test.ts` ("replay fidelity" block).

## Phase 2: Economics Replay (2026-12-06)

Spec: `spec/2026-12-06-smart-compaction-phase2-economics.md` (W2-1…W2-3 done;
W2-4's second-machine corpus no longer exists — the Air's `~/.pi/agent/sessions`
was emptied on 2026-12-05 and no copy survives). The replay is now three
modules: `scripts/compaction-replay-core.mjs` (parsing, view, Track A),
`scripts/compaction-replay-economics.mjs` (dedup, thresholds, candidates,
Track B, frontier, report) and the `compaction-replay.mjs` entry.
`pnpm exec tsx scripts/compaction-replay.mjs <corpus> --latency-profile
metrics.json --model-windows windows.json --sweep [--json]
[--target-post-sensitivity] [--tn N] [--keep-recent N] [--no-dedup]`.

**Two corrections to the phase-1 record.** (1) The phase-1 view dropped
assistant `thinking` blocks, counted tool-call arguments but not tool results
(persisted as `text` blocks on `toolResult` messages), and shaped tool results
as fixed-size image blocks — so `chars/3.5` covered ~40 % of the real usage,
`sessionCharScale` was a fudge for that, and M8 ≈ 2.0 measured the view, not
`estimatePost`. With the complete view, `chars/3.5 ≈ usage` (ratio 0.7–1.2
across the 500 K windows), the scale is ≈ 1 and production's estimator is
fine. (2) Track A re-cuts at propose time as production does, so the
compute→apply growth lands in the kept tail; the phase-1 frozen view hid it
in the overhead term.

**Model.** Track A (crossing-aligned) answers "would a draft have been ready
before each real native crossing" (M1 / M1b / M6b / waste, fallback legs).
Track B (continuous synthetic trajectory with the real per-turn deltas)
answers "how many compactions would this candidate need over the whole
session, at what post size" — Δ_cycle = commit point − post is the
frequency lever (§1.2 of the spec). Economics per candidate: extra
uncached prefill α·(Σpost_scheme − Σpost_native) with α measured (≈ 1.0:
the first post-compaction request is fully uncached), plus the summarizer
input difference — both summarizers serialize through pi's `compact()`
(tool results truncated per call), so each side's input is a measured
fraction of region-minus-tail: the controller's 0.59 (from the `usage`
entries since 2026-12-04, paired with compute-start tokens), native's 0.86
(from native compaction entries that carry usage).
Candidates: ratio grid 0.50–0.75 × 0.65–0.85, fixed leads 25/40/50/75 K ×
apply 0.75/0.80/0.85, the spec's rate-adaptive (anchored at the apply line)
and a rate-aware lead anchored at the threshold (`lead-adaptive`). Guardrails
m1b ≥ 0.95 and m6b ≥ 0.95; recommendation needs n ≥ 20 crossings or a ≥ 3 pt
m6b gain / ≥ 15 % cost saving.

**Result on the local corpus** (1 533 files → 1 532 after dedup; with the
model-windows table 478 sessions simulable, 37 large-window excluded, 7
controller-era excluded; 10 crossings / 10 sessions carry Track A; latency
p50 constant from 33 measured `computeMs` samples, p90 / linear sensitivity
identical):

| Candidate | Takeover M1b | Saved blocking M6b | Waste | Compactions (× native 9) | Extra tokens vs native | USD (cacheRead 0.8×) |
|---|---|---|---|---|---|---|
| **ratio 0.60/0.75 (default)** | 1.00 | 1.00 | 0.50 | 28 (3.11×) | +8.6 M | +5.45 |
| lead-50k | 1.00 | 1.00 | 0.00 | 15 (1.67×) | +1.7 M | +0.05 |
| lead-75k | 1.00 | 1.00 | 0.17 | 15 (1.67×) | +1.6 M | −0.05 |
| adaptive (apply-anchored) | 1.00 | 1.00 | 0.22 | 22 (2.44×) | +4.4 M | +2.31 |
| lead-adaptive (rate-aware) | 1.00 | 1.00 | 0.00 | 12 (1.33×) | +1.0 M | −0.42 |
| **lead-25k (frontier)** | 1.00 | 1.00 | 0.00 | 10 (1.11×) | +0.3 M | −1.07 |

Reading: the default is dominated on every axis — it compacts three times as
often as native because its Δ_cycle is ~160 K (commit ≈ 375 K + growth, post
≈ 200 K) against native's 450 K, and it wastes half of its computes on
sessions that never reach the apply line. A threshold-anchored lead of 25 K
compacts at native frequency, with full takeover and no waste; its cycle
costs about a third of lead-50k's and 3 % of the default's, and its
prep-trimmed summarizer input still makes it cheaper in summarizer terms
than native's foreground compaction (−1.0 M), outweighed only by the extra
uncached rebuilds (+1.3 M). Raising `applyRatio` inside the ratio family
helps (0.72–0.85 → ~1.8× native) but cannot reach the lead family because
the apply line caps the commit point while the window growth keeps inflating
the post size. The label stays **directional-candidate**: 10 crossings is
below the n ≥ 20 bar, and the corpus has no fast-growing session — at 30
K/min a 25 K lead is shorter than the p50 summary latency, so every crossing
would take the wait-for-ready leg (tens of seconds of blocking) where
`lead-adaptive` would not; that trade is unmeasured here. Post sizes are
the estimator's (~1.5× the 125 K measured in the field), which inflates every
candidate's compaction count alike.

Review `REVIEW-2026-12-06-smart-compaction-phase2.md` (applied): the native
baseline's summarizer input now carries its own measured trim (it had none,
which made lead-25k look cheaper than native); the rate-aware lead is
clamped to the feasible floor (a burst growth rate had pushed its trigger
negative and faked a 94 % waste); Track A consumes the caller's p90 latency
for adaptive triggers; `aggregate` counted native-equivalent cuts twice.

Tests: `test/lib/compaction-replay.test.ts` ("phase 2 economics": dedup,
threshold priority, dynamic re-cut, Track B frequency, session tally,
lead-adaptive) plus the phase-1 block; `extensions/compaction/tests/metrics.test.ts`
pins the new `computeMsSamples` export (`{ inputTokens, elapsedMs }`, no
identifiers). INV-7: all three modules are scanned for identifiers; the
report carries counts, quantiles and token sums only.

**Host settings reads (2026-12-08, W-PR1.2 / W-PR2.4).** `nativeCompactionEnabled`
and `thresholdOf` go through `host-settings.ts#hostSettingsManager`: the host
`SettingsManager` is cached per `(cwd, agentDir)` keyed by the two
settings.json stamps (114 → 6.9 µs per lookup; an edit is picked up on the
next call). `regenerateNow` re-checks `runtime.state.generation` after the
summarizer await and falls through with `generation-stale` when a
`session-reset` landed meanwhile, instead of applying a summary computed for
the previous generation.
