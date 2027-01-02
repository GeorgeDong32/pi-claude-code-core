# modes — Permission Modes

> English. 中文版: [../zh/modes.md](../zh/modes.md)

**Directory**: `extensions/modes/` (~40 files, the largest module)
**Origin**: migrated from `@georgedong32/permission-modes` 2.8.0 (P1)

## What it does

Claude-Code-style permission modes for pi, cycled with Shift+Tab:

| Mode | Behavior |
|---|---|
| `ask` | Manual approval for edits, outside-cwd access, mutating bash |
| `plan` | Read-only; only `plan.md` may be written |
| `auto` | Tiered auto-approve + optional built-in classifier + risk blacklist |
| `bypass` | CC-aligned auto-approve: explicit deny rules, explicit ask rules, CC-parity sensitive-path checks (edit/write, full CC `DANGEROUS` set) and bash write-target checks still prompt — everything else silently passes; sparse security reminders |

**codemode (pi 1.0)**: `plan` mode denies the `codemode` tool itself — it executes other tools. A codemode script's nested tool calls run through the full agent tool pipeline (`tool_call` gates, permission checks), so the mode rules above apply to them per tool; codemode is not a permission bypass. In `bypass` mode the codemode parent loop breaker (D1b) is fully exempted (2026-11-02, BREAKING): scripts may repeat identical calls (polling, retries) without tripping the 20-call breaker; same-batch byte-identical followers (D1) still block.

### Bypass adjudication order (CC alignment, 2026-11-02 — BREAKING; W1–W5 revision 2026-11-07)

Reordered to match Claude Code's `permissions.ts` (1a/1d → 1f/1g → 2a). Before this change bypass was the very first branch and approved even deny-ruled calls:

| Step | Check | Result |
|---|---|---|
| 1 | `evaluateToolPermission` → deny | block (`Denied by permission rule [...]`) — bypass-immune (CC 1a/1d) |
| 1b | bash path-target deny extension (W4) | block — Read/Edit deny rules cover bash path commands (read-class args → `Read(...)` rules, write-class args + redirection targets → `Edit(...)` rules), every mode, bypass-immune; fail-open on patterns/variables/ssh |
| 2a | bypass + explicit ask rule | prompt — bypass-immune (CC 1f). W1: a rule family's synthesized default-ask (first-seen MCP tool, web-gov non-preapproved domain) is NOT an explicit ask rule — it auto-approves; family asks with a governing explicit ask rule still prompt |
| 2b | bypass + sensitive path (edit/write target) | prompt — bypass-immune (CC 1g — edit tools only). W2: the path set is the full CC `DANGEROUS_FILES/DIRECTORIES` set (case-insensitive, `.claude/worktrees` exception, symlink double-check) ∪ pi extras (`.env*`, key files, `.ssh/`, `.gnupg/`)
| 2b′ | bypass + bash write-target (W3) | prompt — redirection targets and write-command argument slots (tee/cp/mv/rm/install/touch/mkdir/rmdir/sed -i) on a sensitive path; tokenizer + structural judgment (no regex), quoted literals unquoted (P0-2/3), variables/globs opaque, fail-open; compound commands only trigger when every other segment is read-only (CC approximation); mv/cp check ALL args (P1-2; BH-R3 flag-aware: harmless flags stripped, `-t` dir itself checked, unrecognized flags escalate); sed follows CC's full extractor — `-iSUFFIX`/`--in-place[=s]`/combined flags, files = everything after the script, `-f` script file validated, `-e` skipped (P1-3) |
| 2b″ | bypass + protected pi-path write (P1-4) | prompt — bash write onto the [C4] protected set (permission-modes.json, rules dirs, settings.json); mirrored at step 3.5 for non-bypass modes; a prompt, not a block (heuristic detection keeps a user exit) |
| 2c | bypass, everything else | silent allow (+ outside-cwd write tracking) |

Steps 3+ (verdict allow/ask, the auto ladder, ask dispatch) are unchanged — for the other three modes the reorder is a no-op (except W4, which applies to every mode). New step 3.5 (P1-4): a bash write onto a protected pi path prompts in every non-bypass mode, placed AFTER the plan hard limits so plan denials never degrade into prompts.

**W5 switch** — `PI_CORE_BASH_PATH_CHECKS` env or the `bashPathChecks` config key (`~/.pi/agent/permission-modes.json`): `all` (default) | `safety` (W3 write-target prompts + P0-1 allow-rule hardening + P1-4 protected-path prompts — all modes for the latter two) | `deny` (W4 only) | `off` (pre-2026-11-07 behavior). Env wins; config edits apply without `/reload` (env applies to new processes only). W1/W2 are not switch-gated.

**Review fixes (2026-11-08)** — additional gates in the same switch: P0-1 an allow rule never matches a command carrying command substitution (`$()`, backticks, `${}`, process substitution …) outside CC's safe-heredoc form (`git commit -m "$(cat <<'EOF'…EOF)"` stays allowable), nor one whose redirection target lands on a sensitive path — such commands fall back to each mode's default ask logic (replay of 11,251 historical bash calls on two machines: 0 new prompts). P1-1 fusion (`then_run`) commands run the same W3/W4/P1-4 checks as the main bash command. P2 deny/ask matching strips CC's five safe wrappers (timeout/time/nice/stdbuf/nohup incl. bare and `-N` forms) and expands `$()`/backtick subcommands. **Batch A hardening (2027-01-02, spec `spec-batch-ab-perf-and-modes-security.md` v2)** closes the review-found bypasses (`extensions/modes/batch-a-hardening.test.ts`, DEVIATIONS #173–#177): ① `stripOutputRedirections` is a single-pass quote-aware scanner — redirection-looking text inside `'…'`/`"…"` stays, `>`/`>>`/`N>`/`&>`/`&>>` plus their target (quoted targets whole, `N>&M` whole) go, a target ends at whitespace or `; & | ) \` ( { }`, so the closing `)` of `$(…)` is never eaten: `echo $(rm -rf / >/dev/null)` now hits `Bash(rm:*)`; exact rules also match the raw command (CC `bashPermissions.ts:795-799`), prefix/wildcard rules only the stripped one. ② Subcommand extraction is recursive (depth ≤ 16): only single quotes are opaque, `$(…)` and backticks inside double quotes still run, `<(…)`/`>(…)` and nesting included. ③ The deny/ask side additionally strips paired `(...)`/`{ …; }` groups, a leading `! `, the control-flow keywords `then|do|else|if|while|until`, a leading `\` on word 0 (`\rm` → `rm`) and `command `/`builtin ` — `(rm -rf /)`, `if true; then rm -rf /; fi`, `\rm -rf /`, `command rm -rf /` are denied (beyond CC, #173). ④ Allow-side env stripping uses CC's strict value grammar AND the `SAFE_ENV_VARS` allowlist, env → wrapper in one direction only (`nohup NODE_ENV=prod ls` and `time NODE_ENV=prod ls` are no longer allowed; the deny side keeps the wide pattern, #174). ⑤ `hasNestedShellExecution` no longer lets `\'` keep a single quote open, and `tokenizeSegment`/`maskQuotedSpans` follow one three-way quote rule (`"` closes only unescaped, `'` closes always, quotes open only unescaped) — `echo "a\"" > ~/.pi/agent/settings.json` and the `'a'\''b'` idiom no longer hide a protected or denied write target. ⑥ `matchWildcardPattern` is a bitmap DP matcher (no backtracking, no hot-path `new RegExp`): `Bash(* * * * * * end)` on an 84-char miss went from ~218 ms to < 1 ms with identical semantics. ⑦ `sed -n` with any `w` command or an in-place flag (`-i`, `--in-place`, `-ni`) is unsafe; `find -ok/-okdir/-fprint*/-fprintf/-fls` is destructive; `Bash(**)`, `Bash(***)` and `timeout`/`nohup`/`nice`/`time`/`stdbuf` allow rules are dangerous (#173); a rule with leading/trailing whitespace is used trimmed and warned about once. `matchShellRule` lost its dead `allowCompound` parameter; the compound-command guard for allow rules is still "single segment only".

**Cross-platform paths (2026-12-20)** — every path primitive takes an optional
`platform` (default `process.platform`) and uses that platform's path
arithmetic, so the Windows rules are unit-testable on macOS and Linux.
`lib/path-compare.ts#isInsideDir` / `samePath` compare on forward slashes and fold
case on win32 (a drive root contains its whole drive, never `C:drive-relative`);
`matchProtectedPath` ([C4]), `isOutsideCwd` / `isInsideProject` / `isSensitivePath`
/ `isCcSafetyPath` and `pathMatchesRulePattern` (glob rules get the `i` flag)
follow it. `~\` expands on win32 only; `lib/agent-dir.ts#userHome` ignores an
MSYS2 / Git Bash shaped `HOME` (`/c/Users/x`) on win32 and falls back to
`os.homedir()`. On win32 only, `commandTargetsOutsideCwd` also reads drive-letter
paths (`C:\x` at a word boundary, never `https://` or a clock time),
`%USERPROFILE%` / `%TEMP%` / `$env:USERPROFILE`, and
`commandReferencesSensitivePath` reads `.git\`, `~\.ssh` and the same
variables. The bash analyzer strips `.exe` / `.cmd` / `.bat` from `argv[0]`
taken on either separator (`C:\Tools\rm.exe` is `rm`, lower-cased only when a
suffix was stripped), treats `NUL` as `/dev/null`, compares heredoc delimiters
without a trailing `\r`, and reads the remote-heredoc command from the raw,
quote-aware prefix so `"C:\Program Files\…\ssh.exe"` is still `ssh`. POSIX
behavior is unchanged apart from those suffix / null-sink niceties, which only
add checks.

**Path-rule glob semantics (BH-S1, 2026-11-14)** — in `Read/Edit/Write(path)` rules a single `*` is a within-segment glob (`./.env.*` matches `./.env.local`, not `./a/.env.local`); `**` keeps its cross-segment semantics; all other regex metacharacters are matched literally. The fix activates previously dead single-star rules (e.g. the common `Read(./.env.*)` deny) across deny, ask and allow — and through the W4 bash deny reuse. **Batch A (2027-01-02, A7)**: a relative pattern stays anchored at `<cwd>` (unlike CC's gitignore "any depth" — `Read(.env)` denies only the cwd-root `.env`; write `Read(**/.env)` for every depth, DEVIATIONS #176), `/**/` now matches zero directories (`/cwd/**/.env` hits `/cwd/.env`), `**` crosses newlines, runs of stars merge, compiled globs are cached per platform, and the target is also tested through `realpathNearestExisting` — a symlinked path matches a rule written for its real location, one resolution per tool call (beyond CC, #173).

**Backtest hardening (BH-R3/R6/R7/E4, 2026-11-14)** — replay-found robustness fixes:

- **BH-R3 — mv/cp argument slots are flag-aware.** `cp -R src dst` / `mv -f a ~/.ssh/x` previously read the FLAG as a path. Harmless short flags (`r/R/f/i/n/v/a/p/u/b/T/l/H/L/P/d/Z/x/s` from GNU, `c/X/N/h` from macOS/BSD: clone, no xattr, no ownership, no symlink follow) and the GNU long forms (`symbolic-link`, `no-dereference`, `one-file-system`, `remove-destination`, …). `--parents` is deliberately NOT harmless: each source is written under the target directory (`cp --parents rules/x.md ~/.pi/agent/` lands in the protected rules dir), and until those effective destinations are derived it escalates. A dynamic `-t` / `--target-directory` value (`$DEST`) escalates as `mv/cp target directory "$DEST" is not a literal path`, not as an unrecognized flag. W3 (2b′), P1-4 (2b″) and the deny-scan path all render the unverifiable prompt above — a `bash writes sensitive path "-z"` label can no longer come from a flag and long forms are stripped; valued flags (`-S`/`--suffix`) consume their value; `-t DIR` / `--target-directory[=DIR]` make the DIRECTORY itself a checked target; an unrecognized flag escalates as an "mv/cp flag-form" prompt (`bash write targets unverifiable: unrecognized mv/cp flag "X" — approve, or rewrite with explicit paths`) in every mode — deny rules still outrank it, and a protected-path hit outranks the flag prompt. Harmless-flag invocations (`mv -v a.ts b.ts`) no longer prompt — correcting the flag-blind P1-2 behavior. Additionally, heredoc bodies fed to a REMOTE shell (`ssh host <<'EOF' … EOF`) are masked before W3/W4 scans — the body is not a local path context (delimiters parse from the raw line, so `<<'EOF'` works; `<<<` is untouched; unclosed heredocs stay conservative).
- **BH-R6 — auto-mode rule matching is per shell segment.** `matchAutoRules` matches `allow`/`soft_deny` bullets against every `&&`/`;`/`|` segment instead of the whole command: soft_deny blocks when ANY segment matches, fast-allow requires EVERY segment to match, refuses command substitution (`$()`, backticks, `${}`, `<(`, `>(`), and never fast-allows an empty command. Single-segment commands behave identically to the old whole-command matcher (parity-pinned by tests).
- **BH-R7 — malformed config and failing plumbing degrade, never crash.** `sanitizePermissionModesConfig` filters rule lists to strings and drops non-object `autoMode`/`permissions` blocks with a one-shot warning; a throwing adjudicator check denies with a readable reason (`permission check failed: …`) instead of crashing the tool_call; a rejected setMode publishes a `Mode switch failed: …` notification; bus listeners are dispatched in per-listener try/catch so one exploding listener cannot abort the publish batch.
- **BH-E4 — setMode side effects are generation-gated.** Rapid mode cycling (plan→auto→bypass in flight) applies only the newest request's side effects: profile model/effort application, `plan.md` creation, persistence and bus publishes. Passing through plan without stopping leaves no `plan.md`; a profile model that is already active is not re-set through the host (no redundant `setModel` churn).
- **Review fixes (2026-12-06) — three boundary corrections.** ① The [C4] self-modification guard (`protected-writes.ts`) applies to `write`/`edit` only (read/grep/find/ls pass) and resolves the target — `~`, cwd-relative, `..`, and symlinked ancestors of a file that does not exist yet — before matching, so the spellings the write tool accepts can no longer skip it. ② Auto mode's edit/write branch prompts on the Claude-Code dangerous-path list (`pathCcSafety`: `.mcp.json`, `.claude.json`, `.vscode`, `.idea`, `.ssh`, `.gnupg`, `.gitconfig`, shell rc files, case-insensitive) like bypass does, and `isCcSafetyPath` resolves a symlinked ancestor of a not-yet-existing file (a link inside cwd onto `.git/hooks` no longer slips through). ③ The bypass indicator mcp-gov's broker mirror reads follows the session mode (restored from the persisted entry, or inherited by a subagent child), not only the `--permission-mode` flag — a resumed bypass session no longer denies MCP calls until the next `/mode`.

**Plan-mode read-only widening (E1, 2026-11-15)** — three safe-read forms the old pattern tables blocked, plus the cd-tracking counterpart in every bash path check:

- Redirects to exactly `/dev/null` write nothing: `N>/dev/null`, `N>>/dev/null`, `&>/dev/null`, `>>/dev/null`, plain `>/dev/null` no longer trip the destructive redirect rule. Near-misses stay blocked (`>/dev/nullx`, `>/dev/null/foo`) and a second real redirect keeps the command unsafe (`2>/dev/null >out`).
- `git -C <literal-path>` only relocates the repository — the SAFE read-only match runs with those flags stripped (`git -C sub log` is safe). Non-literal paths (`git -C $x log`), the lowercase config form (`git -c k=v log`), and non-read subcommands (`git -C sub push`) stay blocked.
- A literal `cd <dir>` segment joined by `&&` is read-only safe (`cd x && ls` passes tier-1). `cd` followed by `;`, `||`, a pipe, or nothing; non-literal targets (`cd $(x)`, `cd ~`, `cd -`, bare `cd`); and destructive companions (`cd x && rm y`) stay blocked.
- **cd tracking (D-CH-4):** a literal `cd` along an `&&` chain shifts the effective directory for every subsequent segment in ALL path checks — W3 write-target, W4 deny rules (rule text stays anchored to the session cwd; the candidate resolves against the cd'ed dir: with `Read(./.env)` denied, `cd sub && cat ../.env` is correctly blocked), P1-4 protected write, and the mv/cp flag escalation. Untracked cd forms keep the old cwd-relative resolution (known residual: the shell would persist the cd there too).

### Claude Code approved-list import (removed 2026-12-09)

`/permissions import-cc` was a one-time migration of Claude Code's approved lists. `/core permissions` now only lists the merged allow/ask/deny rules and the session grants (`/core permissions clear` drops the grants); `/core profile` is the supported way to switch a whole model set per mode.

### Plan-mode adjudication order (SPEC 2026-10-07 P0-1)

| Step | Check | Result |
|---|---|---|
| 1 | `evaluateToolPermission` → deny | block (`Denied by permission rule [...]`) |
| 2 | **plan hard limits** (`plan-gate.ts`) — unaffected by allow/ask rules | block, never prompts |
| 3 | verdict = ask (rule ask, or family first-seen) | prompt / subagent forward, **result honored** |
| 4 | verdict = allow (rule allow / session grant) | allow (only plan-legal calls remain) |
| 5 | passthrough | read tools, `tool_search`, plan file edits, read-only bash, unknown non-MCP tools: unchanged |

Consequences of the fixed order: an `allow` rule can no longer unlock
writes/mutating commands in plan (D2a); an `ask` verdict on a read tool
prompts and its Block is honored instead of being silently overridden (D1);
family-governed MCP calls stay usable in plan when their family adjudicates
allow (rule / session grant / first-seen approval — D2b), while MCP-shaped
calls with no family stay denied (D2c fail-closed). The hard limits live in
`plan-gate.ts#planHardBlock` (pure; the adapter collects path/family/env
facts).

Scan boundary: built-in `edit/write/bash/powershell/codemode` names
are never exempted; only calls that are BOTH MCP-shaped (lib/mcp-shape
authority) AND family-claimed skip the generic embedded-command scan — their
`command/run/cmd/then_run` are remote schema params, not local shell.

### Family first-seen without a UI (SPEC 2026-10-07 P3-1 S3, D6=B)

Headless sessions (and subagent children) still fail closed on an
unauthorized family first-seen call, but the block reason now carries the
family's own suggested allow rule verbatim plus a retry hint — e.g. for
`mcp__exa__search`: pre-approve by adding the rule ``mcp_exa_*`` to your
permission rules in a parent/interactive session, then retry. No grant is
written, no dialog is raised, and family first-seen never enters the
parent-forwarding protocol (D6 keeps forwarding limited to the regular ask
prompt path).

## Key surfaces

- **Commands**: `/mode` (`ask | plan | auto | bypass`, with argument completion) is the
  only top-level command since the 2027-01-02 consolidation; the per-mode shortcuts
  (`/ask`, `/plan`, `/auto`, `/bypass`), `/permissions`, `/permissions-clear-grants`,
  `/model-profile` and `/plan-execute` were removed — the first three live under
  `/core` (`permissions`, `profile`) and plan execution starts only from the
  `plan_ready` approval dialog.
- **Status**: `modes` footer slot + `plan-todos` widget; publishes the
  `modes` channel (and `display.footer`) on the bus, plus the legacy
  `__piPermissionModes` / `__pmWorkingStats` keys.
- **Session entries**: `modes` type (contract-pinned, P0-CT-08).
- **Messages**: `pi-modes-event` custom messages (`display:false`, never start or
  steer a run; contract MODES-MSG-01): `mode` (`[PERMISSION MODE <mode>]` at
  session start and after every switch settles; plan adds the plan file;
  plan execution is `mode: auto` + `phase: executing`, re-announced on
  resume; the text is the marker line plus at most `Plan file: <path>` — the
  discipline lives in `MODES_MODE_SKELETON`), `injection` (once per distinct
  signal per session). `compliance` is no longer produced (2026-12-06): a
  blocked call already returns `{ block: true, reason }` as the tool result
  and the skeleton's auto line carries the retry guidance; the kind stays in
  the details union so old sessions deserialize.

## Internal map

| Area | Files | Notes |
|---|---|---|
| Working stats presenter | `stats-presenter.ts`, `working-stats.ts` | Streaming counters, working-stats snapshot derivation, working-message refresh (C4 batch 1) |
| Auto-mode engine | `auto-engine.ts`, `denial-tracking.ts`, `classifier-retry.ts` | Local tier-3 ladder, classifier invocation + denial accounting (C4 batch 2); `PERMISSION_MODES_CLASSIFIER_DEBUG=1` turns on classifier debug logging |
| Permission engine | `permissions.ts`, `permission-rule-parser.ts`, `permissions-loader.ts`, `bash-permission-match.ts`, `path-permission-match.ts`, `shell-rule-matching.ts`, `dangerous-permissions.ts` | Rule parsing/loading/matching (Claude-Code-style `tool(content)` rules); loader merges user + project rule files |
| Adjudication module (P2-1) | `adjudication-facts.ts`, `adjudicate.ts`, `interpret.ts`, `classifier-retry.ts` | `adjudication-facts.ts` collects the cheap in-memory facts (`createAdjudicationFacts(deps).collectAdjudicationFacts(call)`, plus the fusion tool-schema scan); pure `decide(facts)→Decision` (full order table in adjudicate.ts's header) + `interpretDecision` executing effects through injected ports; entry is `createPermissionAdjudicator(deps).check(call)` in index.ts. Steps 1+2 migrated bypass/rules/plan/ask plus the auto tier ladder; the classifier runs through classifier-retry.ts (injected clock; Step 3 done). Parity golden: `test/lib/adjudication-parity.test.ts` |
| Approval flow | `approval-flow.ts` | The approval side-effect layer (`createApprovalFlow(deps)`): the ONE decision executor `applyApprovalDecision`, the 4-choice `promptWithPermissionOptions` (incl. the parent-forwarding child path), family first-seen dialog, `promptApproval`, and the ask-mode edit/write 5-choice dialog; also exports the shared `Block` type |
| Rule families (seam) | `rule-families.ts` | `registerRuleFamily` — the extension point web-gov/mcp-gov/core-tools use; session grants, adjudication cache, bypass state. `core-tools` (`families/core-tools.ts`, rules in `lib/core-internal-tools.ts`; the three families and their tests live under `families/` since 2026-12-09) is the one family that defaults to **allow**: core's own bounded-effect tools (goal lifecycle, `session_recall`, `obs_recall`, `pi_review_report`) and codemode scripts that only name them skip the classifier and the prompt, so a classifier outage no longer stalls goal completion; an explicit user rule still wins (deny > ask > allow, `Core(update_goal)` / `Core*`), and any script that touches another tool, discovery, `models`, escapes or `constructor` falls back to today's classifier path |
| Auto classifier | `classifier-client.ts`, `classifier-prompt.ts`, `classifier-prompts/`, `classifier-transcript.ts`, `classifier-tool*.ts`, `classifier-redact.ts`, `classifier-messages.ts` | Optional LLM classifier for auto mode; reads AGENTS.md context, redacts secrets, caches verdicts. Every classifier call is recorded in the session as a `usage` entry (`kind: classifier`, note = tool name) so the footer's cost and `/session` count it (pi ≥ 1.8; no-op on older hosts). `auto_mode_system_prompt.txt` is ≤ 2 400 bytes (pinned in `classifier-prompt.test.ts`): it no longer lists the pre-approved tiers (rules and `adjudicate.ts` decide them before the classifier) and states that force-reset/force-push need explicit user intent |
| Subagent integration | `permission-forwarding.ts`, `mode-inherit.ts`, `forwarding-responder.ts` | Approval forwarding via `~/.pi/agent/sessions/permission-modes-forwarding/sessions/<id>/{requests,responses}` (P0-CT-05) — the parent-side responder (poller + claimed ids + response writer) lives in `forwarding-responder.ts`; `PERMISSION_MODES_INHERITED_MODE` inheritance (P0-CT-04) |
| Profiles | `profiles.ts` | Model profiles (`provider/model[:effort]` via `lib/model-id.ts`); `applyProfileModelForMode` returns undefined when unset — no silent medium default. The per-mode `skills` / `tools` keys are retired (BREAKING 2026-11-29): ignored with a one-time warning — the skill list no longer changes with the mode, plan gates tools at call time |
| Plan mode | `plan-session.ts`, `branch-stats.ts`, `fusion-tools.ts`, `denial-tracking.ts`, `config.ts`, `plan.ts`, `plan-gate.ts` | `plan-session.ts` = the PlanSession state owner (E13b/CORE-17: executing flag, phase, todos, offer cooldown/suppress; plan_ready is codemode-only and refused at execute time outside plan; registers plan_ready; `/plan-execute` was removed 2027-01-02); plan text/file primitives in `plan.ts`; `plan-gate.ts` = the pure plan hard-limit block (P0-1); index.ts keeps mode state and the persisted-entry assembly |
| Working stats | `working-stats.ts` | **AR1005-ST (2026-10-05)**: the streaming-stats cache — cheap key = sessionManager instance (WeakMap id) + sessionId + leafId (the LEGAL empty-branch null is cacheable; a missing/throwing getter is uncacheable, never "empty"). Key hit on message_update = ZERO getBranch/getContextUsage calls (measured: 0 across 200 updates at 1K/10K/50K branches; baseline made 200 getBranch calls — the reproduced 2M parent-map reads at 10K). Invalidation: reset on session_start/session_tree/session_shutdown; invalidate on session_compact; markDirty on message_end (fires before the host append — belt-and-suspenders with the leafId key, contract AR1005-ST-HOST pins the real-SessionManager leaf move); onModelChange on model_select; force on turn_start/turn_end (committed-final), forceUsage on before_provider_request (no unconditional branch re-sum). Old hosts without the cheap key keep the uncached read path (peer floor unchanged); failed reads are never cached as successful empty snapshots |
| Bash risk analysis | `bash-analysis.ts` | Tiered safe/destructive/auto-fallback/auto-approvable adjudication (carved from the old `utils.ts`, arch review C3) |
| Path safety & project identity | `path-safety.ts` | Outside-cwd/sensitive-path detection; project root/id (carved from `utils.ts`) |
| Mode prompt | `mode-prompt.ts` | `MODES_MODE_SKELETON`, the one constant contribution to the system prompt (every mode's contract + the untrusted-output discipline), injected between the `<!-- permission-modes:context -->` markers idempotently; `modeEventText` builds the `pi-modes-event` bodies. Per-mode skill filtering is gone (2026-11-29) |
| Auto risk | `auto-risk.ts` | Bash category patterns + outside-cwd write risk for auto mode (carved from `utils.ts`) |
| UI | `ui/footer.ts`, `ui/meta.ts`, `ui/confirm.ts`, `ui/plan-widget.ts`, `ui/plan-approval-dialog.ts` | `MODE_META` single-sources icon/label/role (bus `meta` channel) |

**Debloat (2026-12-09, spec `2026-12-09-debloat-and-module-consolidation.md`).**
`outside-writes` is gone: an edit/write outside the cwd no longer makes a
synchronous full-file backup under `.pi/projects/<id>/tmp/outside-writes/`,
shows no `📝 tracked outside-cwd` notification, and `/outside-writes` /
`/undo-outside-writes` plus the `outside-writes-list` panel no longer exist.
The regex injection scan (`injection-probe.ts`) is gone too: tool results that
happen to match injection phrases no longer produce a `kind: "injection"`
`pi-modes-event`; the skeleton's data/instruction-separation sentence stays
and the model judges for itself, while `path-safety.ts`, `protected-writes.ts`
and `bash-path-check.ts` keep their deterministic blocks. `/permissions import-cc` (a one-time Claude Code migration) is removed —
`/core permissions` lists merged rules and session grants; `/core profile` is the
supported way to switch a whole model set per mode. `Shift+Tab` no longer pops
a `Mode: …` toast: the bottom status bar carries the mode, and only a failed
switch still notifies.

## Invariants & gotchas

- **The system prompt is session-static.** modes writes only the constant
  `MODES_MODE_SKELETON`; mode, plan phase and injection warnings travel as
  append-only `pi-modes-event` messages and the `context`
  projection edits nothing (the old `modes-context` keep-last rewrite is
  gone). Entering plan mode does not touch the declared tool set — `plan_ready`
  is codemode-only (the `[PERMISSION MODE plan …]` event carries its
  `tools.plan_ready({ summary })` call form) and refused at execute time
  outside plan; the plan gate (`plan-gate.ts`, consulted before the allowlist
  in `adjudicate.ts`) blocks every mutating call at call time, and lets a
  codemode script through only when it can reach nothing but
  `PLAN_MODE_CODEMODE_TOOLS` — the tools that were direct calls in plan mode
  before they moved behind codemode (plan_ready, propose_goal_draft, get_goal,
  pi_review_report, TaskList). Pinned by `test/contracts/
core-prompt-stability.host.test.ts` (CORE-STAB-01: ask → plan → auto → bypass,
  a blocked call and an injection signal, one byte-identical system prompt).
- **[C4] self-modification boundary** (`protected-paths.ts`,
  `protected-writes.ts`): `write`/`edit` onto `~/.pi/agent/permission-modes.json`,
  `~/.pi/agent/settings.json`, `~/.pi/agent/rules/`, `<cwd>/.pi/rules/` or
  `<cwd>/.claude/rules/` is blocked in every mode, bypass included; bash
  redirects/mv/cp onto them are caught by the bash path check. A sha256
  baseline taken at `session_start` is compared at `agent_end` and a change
  made by other means produces one warning. This guard is not about the notes
  directory: writes there follow the normal permission path since 2026-11-28
  (the notes may live in the Obsidian vault).
- Session grants / adjudication live in `rule-families.ts` — families must go
  through it, not keep their own grant state.
- The effort side-effect of mode profiles goes through `lib/effort-owner.ts`
  (never `pi.setThinkingLevel` directly).
- `PERMISSION_MODES_INHERITED_MODE` is produced and consumed by core, not by
  pi-subagents: the parent publishes the current mode into its own process
  environment (`publishInheritedPermissionMode` in `mode-inherit.ts`, called
  from the profile apply paths), and child pi processes inherit it with the
  environment. It is honored only in a subagent child, i.e. together with
  `PI_SUBAGENT_CHILD=1` (`applyInheritedModeForChild`), the same fail-closed
  rule as approval forwarding: an env var alone never grants a mode.
- Legacy key writes (`writeLegacyAliases`) happen in the same synchronous
  batch as the bus publish.

## Tests

Colocated vitest suites (`*.test.ts`, ~5 000 lines) — the only module with
colocated tests; `pnpm run test` picks the directory up directly.

## Permissions and path matching are a convenience layer, not a sandbox

Allowlists and path matching (including the memory write-root carve-out) are a **convenience layer, not a sandbox**. The main boundary (`isOutsideCwd`) probes symlink escapes per segment and the memory write-root carve-out is realpath-tightened; but memory scoping (the `paths` frontmatter field) is a recall filter, not access control — no security decision may rest on paths scoping.

**Hot paths (2026-12-08, perf hardening W-PR1).** `publishCapability` is
value-equal deduped: streaming fires `message_update` dozens of times per
second with the same cached numbers, and an unchanged `modes` snapshot no
longer bumps the bus revision (200 updates after warmup: 3003 → 2 revisions,
1.49 → 0.89 µs per update). `loadMergedPermissionRules` caches the merged
array per `(cwd, config path)` keyed by the three permission files'
mtime:size stamps and every writer — `addPermissionRule`,
`writeProjectPermissionsFile`, `writeGlobalPermissionsConfig` — invalidates it
explicitly (`invalidatePermissionRulesCache`), so a same-stamp rewrite is never
served stale; callers never mutate the array.
`pathEscapesCwdViaSymlink` resolves the target and the cwd once through
`realpathNearestExisting` instead of realpath-ing every existing ancestor
(existing path 37 → 25 µs). A forwarded permission poll that is aborted by the
turn's signal removes its `requests/<id>.json` so the parent never prompts for
an abandoned call. Numbers: `scripts/perf-bench.mjs`.
