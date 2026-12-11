# @georgedong32/pi-claude-code-core

Unified core extension for the [pi coding agent](https://github.com/earendil-works/pi-coding-agent): permission modes + effort + goal + review in one package, plus the builtin rule families (core-tools / web / mcp), rules / notes / bg-shell / compaction / bus / ui and the economy layer (action-fusion, observation-pack).

> Contributing? Start with [AGENTS.md](AGENTS.md) (agent working guide, 中文版 [AGENTS.zh.md](AGENTS.zh.md)) and the architecture docs under [docs/](docs/README.md) (bilingual, `en/` + `zh/`).

> **Status: 0.8.0.** Every module has landed (P1 modes/effort/bus → P2 goal/review → P3 rules/notes → P4 mcp-gov/web-gov, plus the SoL-Pi economy absorption, bg-shell, smart compaction and the core-tools family); since 0.8.0 only `bash`, `edit`, `TaskOutput`, `TaskStop` and `obs_recall` are declared tools and every other core tool is reached through codemode; since 2026-12-09 the three rule families live under `extensions/modes/families/` and the economy modules under `extensions/economy/`. Specs live in the parent workspace `../specs/`.

## Install (once released)

```
pi install npm:@georgedong32/pi-claude-code-core
```

## Development

```
pnpm install
pnpm run check      # tsc gate (main + contracts w/ documented allowlist)
pnpm run test       # unit tests (lib/, later module suites — per-framework)
pnpm run contracts  # cross-package contract suite (test/contracts)
```

The contract suite pins every cross-package surface (globalThis keys, env vars, status slots, session entry types, disk layout) so the phase-by-phase migration cannot silently break consumers. See [test/contracts/README.md](test/contracts/README.md) for the contract → consumer → removal-condition table.

## Web search (P4, exa MCP)

The default search channel is the official exa MCP server. Add to `~/.pi/agent/mcp.json`:

```json
{ "mcpServers": { "exa": { "command": "npx", "args": ["-y", "exa-mcp-server"], "env": { "EXA_API_KEY": "<your key>" } } } }
```

Requires `EXA_API_KEY`. (Bare `exa_search`-style direct tool naming is only claimed when the server id is on the mcp-gov knownServers list — set `PI_CORE_MCP_DIRECT_SERVERS=exa` in the environment; native `mcp__…` naming always is.) With the adapter installed (`pi install npm:pi-mcp-adapter`), `mcp_exa_*` tools get one first-seen approval prompt, then server-wide rules (`mcp_exa_*`) or session grants govern them. Pre-approved documentation domains (MDN, GitHub, …, overridable via `~/.pi/agent/pi-core-web.json`) pass the web family without prompting. pi-web-access is retired alongside 1.3.0.

## License

MIT. Goal is a vendored fork of capyup/pi-goal (MIT); see `extensions/goal/FORK.md`.
