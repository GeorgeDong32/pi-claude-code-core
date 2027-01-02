# notes — the only memory feature core keeps

Since 2026-11-28 the `memory` module (automatic extraction, recall selection,
consolidation, queue/drain, lookup/search tools, stats) is gone. The Obsidian
vault under the user's global AGENTS.md is the memory system every agent
shares ("Agent Notes"); capture is the AGENTS.md discipline plus a nightly
dream agent run outside core. The `notes` module does two things: it injects
an index of the notes directory at session start, so the model knows what
exists without being told (and reads notes on demand with `rg`/`read` like any
other agent), and it offers `session_recall`, a read-only search over past
session logs for this project.

## What is injected

On `before_agent_start` (user and custom-message runs alike) one block is
appended to `systemPrompt`:

```
# Project notes

Directory: <dir> — read a note with rg/read when a row is relevant.

## Pinned memories (always active)

### <name>

<body>

- <slug> — <description>
…
… +N more
```

- Pinned notes come first: `pinned: true` in the frontmatter, from the notes
  directory and from the global pinned directory. Caps: 5 files, 2,000 bytes
  in total, body ≤ 1,200 chars; a dropped-pinned note is announced in a
  comment. Pinned notes that were rendered are not repeated as rows.
- Rows are built from each `*.md` file's frontmatter (`name`, `description`),
  sorted by slug, byte-capped by `MEMORY_INDEX_MAX` (25,000, `lib/context-budget.ts`);
  a `… +N more` row closes a truncated list. A note without frontmatter falls
  back to its first heading, otherwise to `(no description)`; a description
  over 80 chars carries a `⚠`. `MEMORY.md` and `index.md` are navigation, not
  notes. Nothing is rejected and nothing is rewritten.
- The block is built once per session and rebuilt only on pi's `session_start`,
  `session_tree` and `session_compact` events, so the system prompt does not
  move mid-session (KV cache). Since 2027-01-02 (Batch B5) those events are
  the only invalidation: `before_agent_start` no longer builds a full session
  projection to count compactions (the old key was 0/1 anyway); note-file
  changes are picked up by the directory fingerprint at the next rebuild. A
  read error yields no block and one warning — never a failed turn.

## Directory resolution

1. `~/.pi/agent/core-economy.json` → `notesIndex: { enabled?: boolean, vaultDir?: string, dir?: string }`
   (`enabled: false` turns the module off; paths are absolute, `~` expands,
   blank means unset).
2. Resolution: `dir` when set (explicit override), else the project's
   directories in the agent-notes vault — `<vaultDir>/<machine>-<project>/`
   for **every machine**, this machine's directory first, then the others by
   name. The project is the **git root's** basename, so a session opened in a
   repository subdirectory or a worktree sees the repository's notes; the home
   directory itself is the `global-agent-config` project. Notes with the same
   file name on two machines are read from this machine's copy; the header
   lists every directory that was read. The pi project layer
   (`~/.pi/agent/projects/<key>/memory`) is gone: without `vaultDir` or `dir`
   nothing is injected.
3. A missing directory → no block, no warning.
4. Pinned notes are the files with `pinned: true` frontmatter in the same
   directory (the old global `pinnedDir` is gone).

The vault is the store on every machine (`~/Documents/agent-notes`, synced
through a private GitHub repo; the layout is `<LocalHostName>-<project>/` per
machine and project). Core never writes into the notes directory: writes
follow the normal permission path (no approval carve-out, no bash protection).

## `session_recall`

`extensions/notes/session-recall.ts` — the `session_recall` tool (codemode):
an AND-matched query over user/assistant text in
`<agentDir>/sessions/<sanitized cwd>/*.jsonl`, with optional `since` / `until`
/ `limit`. It moved out of `memory` unchanged and always fails open (no
sessions → a plain "no sessions found" result). Renderer:
`recall-renderers.ts`.

## Related

- `extensions/modes/protected-writes.ts` — the [C4] self-modification guard
  (write/edit block on pi's governance files + sha256 baseline warning), which
  also moved out of `memory`; see [modes.md](modes.md).
- Old session files that carry `pi-memory-recall`, `pi-memory-status` or
  `cc-core-memory-stats` entries still load (`test/contracts/legacy-memory-entries.test.ts`).

**Cache footprint (2026-12-06).** `loadNote` keeps a note's `body` only when
it is pinned and fits `PINNED_BODY_MAX` (1 200 chars) — the only reader of
`body` is the pinned section; every other note keeps `title` / `description`
and an empty body, so a vault of large notes no longer resides in memory.
The directory cache (`scanNotesDirCached`) holds at most 4 directories
(FIFO via `lib/bounded-map.ts#remember`). Pinned in
`test/lib/notes-dir-cache.test.ts` (MEM-04).
