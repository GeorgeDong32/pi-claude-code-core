# Architecture

> English overview. 中文版: [../zh/architecture.md](../zh/architecture.md)

## One package, one assembly line

pi loads a single factory per manifest entry. `extensions/index.ts` default-
exports the assembly function and runs the module factories in a fixed order
against one shared `ExtensionAPI` instance:

```
bus → modes → effort → goal → review → rules → protected-writes → notes → rule families(core-tools → web → mcp) → bg-shell → compaction → ui panels → loop → economy(action-fusion, observation-pack)
```

Order matters in two places:

- **web-gov before mcp-gov** — for URL-carrying tool calls the domain rule
  family (`webfetch(domain:host)`) must evaluate before the MCP family falls
  through to `mcp_*`-prefix rules. Since 2026-12-09 the three families
  (`core-tools`, `web`, `mcp`) live under `extensions/modes/families/` and
  are mounted by one slot, `families/index.ts#registerBuiltinRuleFamilies`,
  which registers them in that order right after notes-index — the slot every
  host handler registration order they had as separate modules was kept for.
- **economy modules last** — observation-pack must own the final `context`
  projection slot (after modes and notes handlers); action-fusion's registration
  order is position-independent but fixed for determinism.

## The two layers

```
lib/                  extensions/
shared primitives     modules, one directory each
(no reverse deps)     (may import lib/, never the reverse)
```

- `lib/` holds cross-module primitives: settings JSON, overlay picker,
  model-id parser, rule-text helpers, effort owner, context budget, economy
  switches, pi compatibility probes. Self-contained by rule — helpers that
  need extension-shaped data use structural typing.
- `extensions/` holds the fifteen modules. Modules talk to each other through
  two sanctioned seams: **direct imports** (e.g. effort/modes import
  `lib/effort-owner.ts`; web-gov reuses `families/mcp/family.ts`) and the
  **capability bus** (read-only state).

## The capability bus

`extensions/bus.ts` publishes `globalThis.__piClaudeCodeCore`: a frozen,
pure-data snapshot with a monotonic revision, whole-snapshot replaced inside
pi event handlers only. Legacy keys (`__piPermissionModes`, `__pmWorkingStats`)
are derived in the same synchronous batch so old consumers can never disagree
with the new snapshot. Consumers: CCTUI ≥1.5.0, pi-agent-panel, and core's own
UI adapters. The published shape lives in `types/` (JS + hand-maintained
declaration twin, shape-guarded by `test/lib/bus-types.test.ts`).

Details: [bus.md](bus.md).

## Command surface (2027-01-02 consolidation)

Top-level commands are exactly eight: `/core`, `/mode`, `/effort`, `/fast`, `/loop`,
`/tasks`, `/goal`, `/review` (pinned by CMD-SURFACE-01, `test/lib/command-surface.test.ts`).
`/core` carries the absorbed settings surfaces as subcommands (`/core compact`,
`permissions`, `profile`, `rules`, `exposure`, `mcp`, `goal-settings`) and opens the
interactive panel without an argument; `/goal` is bare-status / `<topic>` / `pause` /
`resume` / `clear [note]`; `/review config|agents|show` are subcommands of the review
run. Modules no longer call `pi.registerCommand` for these — they register into the
`CorePanelRegistry` created in `extensions/index.ts` before the module factories run.

## Module map

| Module | Origin | One-liner |
|---|---|---|
| `modes` | @georgedong32/permission-modes 2.8.0 | ask/plan/auto/bypass permission engine, classifier, approval forwarding |
| `core-tools` | new (2026-11-28) | the `core-internal` rule family: core's own bounded-effect tools and core-only codemode scripts never wait for the classifier |
| `effort` | @georgedong32/pi-effort 0.1.2 | thinking-level ownership chain, /effort /fast, alt+t |
| `goal` | capyup/pi-goal 0.6.0 fork | goal lifecycle tools/commands, continuation prompts, completion auditor |
| `review` | @georgedong32/pi-review 0.8.6 | /review fan-out pipeline, `pi_review_report` tool (codemode) |
| `rules` | new (P3) | repo rule files → system prompt injection, /core rules |
| `notes` | new (2026-11-28, replaces `memory`; notes-index and session-recall merged 2026-11-29) | index injection of this machine's project directory in the agent-notes vault (`<vault>/<LocalHostName>-<project>`) at session start plus the `session_recall` tool; nothing else |
| `web-gov` | new (P4) | webfetch(domain:host) family + preapproved domains |
| `mcp-gov` | new (P4) | MCP rule family, broker mirror, /core panel |
| `core-panel` | new (2027-01-02) | the single `/core` command: a `CorePanelRegistry` that modules register subcommands and panel sections into (`compact`, `permissions`, `profile`, `rules`, `exposure`, `mcp`, `goal-settings`), one interactive settings/status menu when `ctx.hasUI`, the MCP status panel otherwise |
| `loop` | new (2026-12-31) | in-session `/loop` scheduler (interval/once/5-field local cron), idle dispatch state machine, `CoreSnapshot.loop` + footer pill, goal↔loop mutual exclusion |
| `action-fusion` | NVlabs/SoL-Pi port | edit + `then_run` in one turn |
| `observation-pack` | NVlabs/SoL-Pi port | large tool results → placeholder + obs_recall paging |
| `bg-shell` | gvanderclay/pi-bg-bash v0.2.1 (vendored) | background shell tasks: `bg-<n>` logs, /tasks, TaskOutput/TaskStop (+ TaskList behind codemode) |
| `compaction` | new (SC, 2026-11-11) | smart-compaction controller: policy/state/telemetry, draft summarizer, seam |
| `bus` | new (P1) | capability snapshot |
| `ui` | new (DC5) | presentation adapters: cctui primary, core fallback |

## Tool surface

The declared tool set is session-static, so what core adds to it is chosen by
its cost per turn (the session audit behind `scripts/tool-usage-audit.mjs`).
The core tools in every request are `bash` (bg-shell's override of the builtin),
`edit` (action-fusion's override), `TaskOutput`, `TaskStop` and `obs_recall`
(`write` is pi's builtin again); everything else core registers is
`exposure: "codemode"` and reaches the model only through the
`codemode` tool's catalog: `plan_ready`, `pi_review_report`, `TaskList` and all
eight goal tools. `create_goal` no longer exists.

Tools that moved behind codemode keep their entry points working: the
`[PERMISSION MODE plan …]` event carries `tools.plan_ready({ summary })`; the
`/review` directive, the `/goal <topic>` drafting prompt and bg-shell's unknown-id
errors name the `tools.<name>({ ... })` call form. Plan mode admits a codemode
script only when it reaches nothing but `PLAN_MODE_CODEMODE_TOOLS`
(`plan-gate.ts`), and a goal stopped earlier in the turn still admits a script
that reaches nothing but `get_goal`. A tool's `terminate` flag is not propagated
through codemode (pi runs nested calls through the same pipeline, but only
top-level results end a turn), so `plan_ready` and `propose_goal_draft` close
their review through their result text. The five resident tools are held under
a schema budget by the same yardstick the audit uses — at most 1,120 estTok
together, 500 of them core's own over pi's builtins (measured 978 / 467:
`bash` 266, `edit` 452, `TaskOutput` 112, `obs_recall` 100, `TaskStop` 48).
Pinned by `test/lib/tool-surface-slimming.test.ts` (TOOL-SURF-01,
TOOL-BUDGET-01) and the two host stability contracts.

## Cross-cutting invariants

1. `lib/` never imports `extensions/`.
2. `lib/effort-owner.ts` is the only `pi.setThinkingLevel` call site.
3. Bus publishes are synchronous, frozen, whole-snapshot, monotonic.
   Registered exception: the session loop's 1s tick publishes only on a state
   transition, never on the tick itself, and an idle session's `revision`
   delta stays exactly 0 (LOOP-BUS-01 in `test/contracts/README.md`).
4. Rule families register through `modes/rule-families.ts`; keep web-gov
   assembled before mcp-gov; `canonicalizeMcpTool` is the single MCP-shape
   authority.
5. Context budget split: rules 40K / memory index 25K / dynamic steer 8K
   (`lib/context-budget.ts`).
6. Fail-open at injection/projection boundaries; economy modules degrade via
   `lib/pi-compat.ts` probes instead of blocking the session.
7. Contract-pinned surfaces (globalThis keys, env vars, status slots, session
   entry types, disk layout) change only through the contract-table protocol
   in `test/contracts/README.md`.

- **The system prompt is session-static.** Only session-level static config
  (rules, notes index, mode skeleton, goal skeleton) enters it; time-varying
  state travels as append-only custom messages and is never edited or removed
  from the context projection. The goal module conforms since Lane 1
  (GOAL-STAB-01: byte-identical system prompt through the whole lifecycle) and
  so does modes since Lane 2 (CORE-STAB-01: one prompt across ask / plan /
  auto / bypass, blocked calls and injection signals).

## Evolution model

The package was built phase-by-phase from four predecessor packages
(pm / pi-effort / pi-goal fork / pi-review), each migration pinned by the
contract suite with assertions unchanged. Specs live in the parent workspace
`../specs/` (P0 scaffold → P1 modes/effort/bus → P2 goal/review → P3
rules/memory → P4 mcp-gov/web-gov, plus the 0.2.0 SoL-Pi economy absorption
SPEC 2026-09-29). Deviations from specs are recorded in `DEVIATIONS.md`;
per-module implementation status in `PROGRESS.md`.

## Testing model

- **vitest**: `test/lib/` (lib units + cross-module wiring) and
  `extensions/modes/` (colocated `*.test.ts`).
- **node:test via tsx**: `extensions/{effort,goal,review,bg-shell,compaction}/tests/`
  and `extensions/economy/{action-fusion,observation-pack}/tests/` — each
  migrated package kept its framework; the web family's suite moved into the
  modes directory as vitest (`families/web.test.ts`) so one suite directory
  never mixes frameworks.
- **contracts** (`pnpm run contracts`): `test/contracts/` pins cross-package
  surfaces; includes a host-semantics suite (`pi-host-semantics.test.ts`)
  that is the first red light when a pi upgrade breaks an assumed behavior.
- **Real-host prompt contracts**: `goal-prompt-stability.host.test.ts`
  (GOAL-STAB-01) and `core-prompt-stability.host.test.ts` (CORE-STAB-01)
  drive a real `AgentSession` through the whole lifecycle and assert one
  byte-identical system prompt — the enforcement of invariant 11.
- **Cache backtest**: `node scripts/cache-backtest.mjs` scans the local
  session logs, attributes prefix misses to the custom entries that landed
  between two requests, and probes whether cache TTL alone explains misses.
- **Tool usage audit**: `pnpm exec tsx scripts/tool-usage-audit.mjs [path…]
  [--days N] [--json] [--no-dedup]` counts tool calls, session coverage, error
  rates and optional-parameter hits in the local session logs (deduped like
  the compaction backtest) and prices every core-registered tool's schema
  (`estTokens`, and `idleTurnTokens` = schema tokens × assistant turns of
  sessions that never called it) to decide what to delete, move to
  `exposure: "codemode"` or slim. Output carries names, keys, dates and counts
  only (INV-7).
- **tsc gate** (`pnpm run check`): two projects, main + contracts.

Run everything through the script entries (`pnpm run check|test|contracts`);
never invoke vitest/tsc directly.
