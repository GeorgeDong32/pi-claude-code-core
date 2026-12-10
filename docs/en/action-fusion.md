# action-fusion — Mutation + then_run in One Turn

> English. 中文版: [../zh/action-fusion.md](../zh/action-fusion.md)

**Directory**: `extensions/economy/action-fusion/` — economy module (mounted by `extensions/economy/index.ts`, moved there 2026-12-09), ported from
NVlabs/SoL-Pi (MIT), SPEC FUS-01..11 (absorbed in 0.2.0)

## What it does

Fuses a file mutation and its follow-up command into one model turn: the
built-in `edit` tool is re-registered with an optional `then_run` object
parameter (`{ command }`). `write` is no longer overridden (the session audit
showed `write.then_run` at 1.5–2% hit rate); its builtin stays as is. Execution delegates to the
built-in implementation, then runs the command through the built-in bash tool
(so the full permission pipeline is inherited) and merges the outputs.

## Semantics

- Marker semantics kept exactly: successful follow-up appends
  `then_run` output; mutation failure or nonzero exit routes to
  `[then_run:failed]` / `skipped` shapes.
- **BH-R5 (2026-11-14)**: `then_run` carries a 600 s default timeout
  (`THEN_RUN_DEFAULT_TIMEOUT_SECONDS` — a named constant, deliberately NOT
  configurable: no new env var or setting). Without it a hanging command
  blocked the whole turn AND the per-file fusion queue. A timed-out command's
  error text hints that long-running or server-like commands belong in a
  `background: true` bash call; the tool descriptions no longer suggest
  start/restart usage.
- Guidance lives in the `then_run` schema only (the tool-description tail was
  removed with the tool-surface slimming).
- Renderers pass through the built-in renderers — zero new rendering surface (CMP-03). TR badges ADD only: a wrapped row `↳ then_run: <command>` under fused calls and a colored status row (`✓ ok` / `✗ failed` / `⊘ skipped`). **AR1005-FU (2026-10-05)**: the status row is decided by `outcome.ts` — the single interpretation authority. The structured `details.thenRun` outcome is FIRST: the production `[then_run:succeeded]` token now actually shows the success badge (the old scan looked for a `[then_run:ok]` token production never writes), and a log body containing the opposite marker can no longer flip a known success. Text compatibility (legacy replays without metadata, thrown failed/skipped error results) is line-anchored — a protocol line or a production text-block start, never a mid-line substring; the legacy `ok` alias stays recognized for history. Renderers consume the host render facts (`ToolRenderContext.args` / `isPartial`, `ToolRenderResultOptions.isPartial`, contract AR1005-FU-HOST): a call whose args carry no then_run is never wrapped even when the body contains a marker, and partial streams show no terminal state; hosts without these fields fall back to the legacy scan. UI label text unchanged (`✓ ok`); the protocol token is NOT renamed.

## The queue rule (important)

The module uses its own fused per-file queue (`file-queue.ts`,
`withFusedFileQueue`) as the OUTER layer. The official
`withFileMutationQueue` cannot be the outer layer — it re-enters against the
built-in tools' own queue and deadlocks (sandbox-proven). Don't "simplify"
this back.

## Switches & compat

- `~/.pi/agent/core-economy.json` → `actionFusion: bool` (default true;
  malformed file degrades to defaults — `lib/core-economy.ts`).
- `lib/pi-compat.ts` probes (version ≥0.87.0, tool factories, mutation
  queue) gate the module; degradation warns, never blocks.
- **Bus**: `fusion` channel — `{ fusedCount }`.

## Files

| File | Notes |
|---|---|
| `index.ts` | Assembly: re-register edit, execution merge |
| `then-run.ts` | `createThenRunSchema`, `executeMutationThenRun`, exit-shape logic |
| `tool-path.ts` | `resolveToolPath` + `normalizeToolPath` (path knowledge, arch B6) |
| `file-queue.ts` | `withFusedFileQueue` (the outer queue) |

## Tests

`extensions/economy/action-fusion/tests/then-run.test.ts` — node:test via tsx.
