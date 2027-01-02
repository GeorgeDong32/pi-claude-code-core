# mcp-gov — MCP Governance

> English. 中文版: [../zh/mcp-gov.md](../zh/mcp-gov.md)

**Directory**: `extensions/modes/families/mcp/` — one of the three builtin rule families under `extensions/modes/families/` (P4-MC; moved there 2026-12-09)

## What it does

Three duties, assembled in `index.ts`:

1. **Rule family** (`family.ts`): registers the MCP rule family into the
   modes engine — matches `mcp_*`-shaped tools (native / proxy / direct with
   known servers) and evaluates `mcp(server)` / `mcp(server, tool)` rules.
   `canonicalizeMcpTool` here is the **single authority** on "is this an
   MCP-shaped tool" — web-gov reuses it.
2. **Broker mirror** (`broker.ts`): mirrors approval events from the
   pi-mcp-adapter's probed port. Absent adapter → idle, zero side effects.
   The mirror is a synchronous pure function and the canonicalId derives from
   server/tool (not callId) so both sync/async adapter semantics are safe.
3. **`/core` panel** (`panel.ts`): renders core status (modes/effort/goal/
   review/memory/economy) from the bus snapshot, rules included via
   `lib/rule-text.ts`.

## Key surfaces

- **Command**: `/core` panel.
- **Env**: `PI_CORE_MCP_DIRECT_SERVERS` — comma-separated server ids allowed
  to claim bare tool names (e.g. `exa`); native `mcp__…` naming always works.
- **Env (test seam)**: `PI_B4_TEST_HOME` — overrides the home dir for
  `/core exposure` writes (tests only).
- **Rule resolution (S5, revised 2027-01-02 / DEVIATIONS #175)**: any matching
  `deny` wins outright; without one the most specific rule decides — exact
  tool (`mcp_exa_search`, `mcp__exa__search`) > whole server (`mcp_exa_*`,
  `mcp__exa__*`, `mcp_exa`, `mcp__exa`) > bare `mcp_*` — and at equal
  specificity `ask` outranks `allow`. So `deny mcp_*` + `allow mcp_exa_search`
  is deny, `ask mcp_*` + `allow mcp_exa_search` is allow.
- **Rule forms**: Claude-Code `mcp__<server>__<tool>` / `mcp__<server>__*` /
  `mcp__<server>` and the legacy `mcp_<server>_<tool>` / `mcp_<server>_*` /
  `mcp_<server>` are equivalent (the CC forms carry the server boundary
  explicitly; a tool segment may itself contain `__`). **Server boundary**: the
  canonical id `mcp_<server>_<tool>` cannot say where an underscore-bearing
  server name ends, so `canonicalizeMcpShape` remembers the server of every
  id it derived from pi's native `mcp__<server>__<tool>` name or a
  `PI_CORE_MCP_DIRECT_SERVERS` direct name (`lib/mcp-shape.ts`, bounded map)
  and reads a legacy rule with that boundary — `allow mcp_foo_*` does not
  reach a tool of server `foo_bar`, while `mcp_foo_bar_*` does. A legacy id
  never seen through canonicalization is read with the first `_` as the
  boundary (known limit). Bare `WebFetch` rules are not claimed by any
  family (A-R13).

## Invariants & gotchas

- web-gov is assembled BEFORE mcp-gov so URL-carrying calls hit domain rules
  first (P4-WB-01) — preserve the order in `extensions/index.ts`.
- The mirror must stay a pure function of inputs; guard against re-entrancy
  and clean up on `session_shutdown` (C4 fix).
- Direct naming is opt-in per server via env; don't widen it in code.

## Tests

`extensions/modes/families/p4-families.test.ts` covers both families' behavior; broker
semantics are additionally pinned in `test/contracts/` (host semantics) and
documented in OPEN-QUESTIONS #6 (true-device verification deferred to P4-REL).
