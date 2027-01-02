import { splitShellSegments } from "./bash-analysis.ts"
import {
	matchShellRule,
	parsePermissionRule,
	type ShellPermissionRule,
} from "./shell-rule-matching.ts"
import { isCcSafetyPath } from "./path-safety.ts"
import { loadPermissionModesConfig } from "./config.ts"
import { isNullSink, resolveBashPathChecks, tokenizeSegment, unquoteLiteral } from "./bash-path-check.ts"

const SAFE_WRAPPER_PREFIXES = [
	/^timeout[ \t]+(?:(?:--(?:foreground|preserve-status|verbose)|--(?:kill-after|signal)=[A-Za-z0-9_.+-]+|--(?:kill-after|signal)[ \t]+[A-Za-z0-9_.+-]+|-v|-[ks][ \t]+[A-Za-z0-9_.+-]+|-[ks][A-Za-z0-9_.+-]+)[ \t]+)*(?:--[ \t]+)?\d+(?:\.\d+)?[smhd]?[ \t]+/,
	/^time[ \t]+(?:--[ \t]+)?/,
	/^nice(?:[ \t]+-n[ \t]+-?\d+|[ \t]+-\d+)?[ \t]+(?:--[ \t]+)?/,
	/^stdbuf(?:[ \t]+-[ioe][LN0-9]+)+[ \t]+(?:--[ \t]+)?/,
	/^nohup[ \t]+(?:--[ \t]+)?/,
]

const SAFE_ENV_VARS = new Set([
	"NODE_ENV",
	"RUST_BACKTRACE",
	"RUST_LOG",
	"PYTHONUNBUFFERED",
	"LANG",
	"LC_ALL",
	"TERM",
	"NO_COLOR",
	"FORCE_COLOR",
	"TZ",
])

// Deny/ask side: the wide form, so `FOO[$(id)]=1 denied_cmd` is still denied.
const ENV_VAR_PATTERN =
	/^([A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?)\+?=(?:'[^'\n\r]*'|"(?:\\.|[^"$`\\\n\r])*"|\\.|[^ \t\n\r$`;|&()<>\\'"])*[ \t]+/
// Allow side: CC's strict value grammar, AND the name must be allowlisted.
const STRICT_ENV_VAR_PATTERN = /^([A-Za-z_][A-Za-z0-9_]*)=([A-Za-z0-9_./:-]+)[ \t]+/

const REDIRECT_OP = /(?:[0-9]+|&)?>>?/y

// Single pass over the command: everything inside '...' or "..." is literal
// (a `"` does not close), and outside quotes `>`, `>>`, `N>`, `&>`, `&>>`
// plus their target disappear. A target is a quoted span or a run that stops
// at whitespace or a shell separator, so the closing `)` or backtick of a
// substitution is never consumed. Digits are an fd only as a word of their own.
export function stripOutputRedirections(command: string): string {
	let out = ""
	let quote: "'" | '"' | null = null
	let i = 0
	const atWordBoundary = (pos: number) =>
		pos === 0 || /[\s;&|({\n]/.test(command[pos - 1]!)
	while (i < command.length) {
		const ch = command[i]!
		if (quote === "'") {
			out += ch
			if (ch === "'") quote = null
			i++
			continue
		}
		if (quote === '"') {
			out += ch
			if (ch === '"' && !isEscapedAt(command, i)) quote = null
			i++
			continue
		}
		if (ch === "'" || ch === '"') {
			if (!isEscapedAt(command, i)) quote = ch
			out += ch
			i++
			continue
		}
		if (ch === "\\") {
			out += command.slice(i, i + 2)
			i += 2
			continue
		}
		if (ch === ">" || ch === "&" || /[0-9]/.test(ch)) {
			if (/[0-9]/.test(ch) && !atWordBoundary(i)) {
				out += ch
				i++
				continue
			}
			REDIRECT_OP.lastIndex = i
			const op = REDIRECT_OP.exec(command)?.[0]
			if (op) {
				out = out.replace(/[ \t]+$/, "")
				i += op.length
				const fdDup = /^&[0-9]+-?/.exec(command.slice(i))?.[0]
				if (fdDup) {
					i += fdDup.length
					continue
				}
				while (command[i] === " " || command[i] === "\t") i++
				const t = command[i]
				if (t === "'" || t === '"') {
					i++
					while (i < command.length) {
						const c = command[i]!
						if (c === t && (t === "'" || !isEscapedAt(command, i))) {
							i++
							break
						}
						i++
					}
					if (command[i] && !/[\s;&|)`({}\n]/.test(command[i]!)) {
						// a glued unquoted tail (`>"a"b`) belongs to the target too
						while (i < command.length && !/[\s;&|)`({}\n]/.test(command[i]!)) i++
					}
					continue
				}
				while (i < command.length && !/[\s;&|)`({}\n]/.test(command[i]!)) {
					if (command[i] === "\\") i++
					i++
				}
				continue
			}
		}
		out += ch
		i++
	}
	return out.trim()
}

function isEscapedAt(text: string, index: number): boolean {
	let backslashes = 0
	for (let j = index - 1; j >= 0 && text[j] === "\\"; j--) backslashes++
	return backslashes % 2 === 1
}

export function stripSafeWrappers(command: string): string {
	let stripped = command.trim()
	let prev = ""
	while (stripped !== prev) {
		prev = stripped
		for (const re of SAFE_WRAPPER_PREFIXES) {
			const next = stripped.replace(re, "")
			if (next !== stripped) {
				stripped = next.trim()
				break
			}
		}
	}
	return stripped
}

export function stripAllLeadingEnvVars(command: string): string {
	let stripped = command.trim()
	let prev = ""
	while (stripped !== prev) {
		prev = stripped
		const m = stripped.match(ENV_VAR_PATTERN)
		if (!m) break
		stripped = stripped.slice(m[0].length).trim()
	}
	return stripped
}

export function stripSafeLeadingEnvVars(command: string): string {
	let stripped = command.trim()
	let prev = ""
	while (stripped !== prev) {
		prev = stripped
		const m = stripped.match(STRICT_ENV_VAR_PATTERN)
		if (!m || !SAFE_ENV_VARS.has(m[1]!)) break
		stripped = stripped.slice(m[0].length).trim()
	}
	return stripped
}

const DENY_PREFIX_PATTERNS: RegExp[] = [
	/^(?:then|do|else|if|while|until)[ \t]+/,
	/^![ \t]+/,
	/^(?:command|builtin)[ \t]+/,
	/^\\(?=[A-Za-z])/,
]

// Deny/ask side only: a wrapped, grouped or keyword-led command is still that
// command. Strips paired `(...)` / `{ ...; }` groups (balanced, quotes
// respected), then the keyword / `!` / `command` / `builtin` / `\cmd` prefixes
// from word 0, until nothing changes.
function stripDenyPrefixes(command: string): string {
	let cur = command.trim()
	for (;;) {
		const prev = cur
		cur = stripOuterGroup(cur).trim()
		for (const re of DENY_PREFIX_PATTERNS) cur = cur.replace(re, "")
		cur = cur.trim()
		if (cur === prev) return cur
	}
}

function stripOuterGroup(cur: string): string {
	const open = cur[0]
	const close = open === "(" ? ")" : open === "{" ? "}" : null
	if (!close || !cur.endsWith(close) || cur.length < 2) return cur
	let depth = 0
	let quote: "'" | '"' | null = null
	for (let i = 0; i < cur.length; i++) {
		const ch = cur[i]!
		if (quote) {
			if (ch === quote && (quote === "'" || !isEscapedAt(cur, i))) quote = null
			continue
		}
		if ((ch === "'" || ch === '"') && !isEscapedAt(cur, i)) {
			quote = ch
			continue
		}
		if (ch === "\\") {
			i++
			continue
		}
		if (ch === open) depth++
		else if (ch === close) {
			depth--
			if (depth === 0) return i === cur.length - 1 ? cur.slice(1, -1) : cur
		}
	}
	return cur
}

const SUBCOMMAND_DEPTH_LIMIT = 16

// Every command substitution in `cmd`, inner ones included: `$(...)`,
// backticks and `<(...)` / `>(...)`. Only single quotes are opaque; inside
// double quotes a substitution still runs, and `\"` there is a literal. Each
// `(`/backtick body is balanced with its own quote context.
export function expandSubcommands(cmd: string, depth = 0): string[] {
	if (depth > SUBCOMMAND_DEPTH_LIMIT) return []
	const out: string[] = []
	let i = 0
	let quote: "'" | '"' | null = null
	while (i < cmd.length) {
		const ch = cmd[i]!
		if (quote === "'") {
			if (ch === "'") quote = null
			i++
			continue
		}
		if (quote === '"') {
			if (ch === "\\") {
				i += 2
				continue
			}
			if (ch === '"') {
				quote = null
				i++
				continue
			}
		} else if (ch === "'") {
			quote = "'"
			i++
			continue
		} else if (ch === '"') {
			quote = '"'
			i++
			continue
		} else if (ch === "\\") {
			i += 2
			continue
		}
		const paren = ch === "$" && cmd[i + 1] === "(" ? i + 1 : (ch === "<" || ch === ">") && cmd[i + 1] === "(" ? i + 1 : -1
		if (paren !== -1) {
			const end = matchingParen(cmd, paren)
			const inner = cmd.slice(paren + 1, end).trim()
			if (inner) out.push(inner)
			out.push(...expandSubcommands(inner, depth + 1))
			i = end + 1
			continue
		}
		if (ch === "`") {
			let j = i + 1
			while (j < cmd.length && cmd[j] !== "`") j += cmd[j] === "\\" ? 2 : 1
			const inner = cmd.slice(i + 1, Math.min(j, cmd.length)).trim()
			if (inner) out.push(inner)
			out.push(...expandSubcommands(inner, depth + 1))
			i = j + 1
			continue
		}
		i++
	}
	return out
}

// Index of the `)` closing the `(` at `open`; inside double quotes parens are
// literal, backticks and nested `$(...)` balance themselves.
function matchingParen(cmd: string, open: number): number {
	let depth = 0
	let i = open
	while (i < cmd.length) {
		const ch = cmd[i]!
		if (ch === "'") {
			const end = cmd.indexOf("'", i + 1)
			i = end === -1 ? cmd.length : end + 1
			continue
		}
		if (ch === '"') {
			i++
			while (i < cmd.length && (cmd[i] !== '"' || isEscapedAt(cmd, i))) i += cmd[i] === "\\" ? 2 : 1
			i++
			continue
		}
		if (ch === "\\") {
			i += 2
			continue
		}
		if (ch === "`") {
			i++
			while (i < cmd.length && cmd[i] !== "`") i += cmd[i] === "\\" ? 2 : 1
			i++
			continue
		}
		if (ch === "(") depth++
		else if (ch === ")") {
			depth--
			if (depth === 0) return i
		}
		i++
	}
	return cmd.length
}

function buildCommandCandidates(
	command: string,
	stripAllEnv: boolean,
): string[] {
	const seen = new Set<string>()
	const out: string[] = []

	const push = (s: string) => {
		const t = s.trim()
		if (t && !seen.has(t)) {
			seen.add(t)
			out.push(t)
		}
	}

	const base = stripOutputRedirections(command)
	push(base)

	if (!stripAllEnv) {
		// Phase 1 env vars (allowlisted, strict values), then Phase 2 wrappers;
		// never the other way round (HackerOne #3543050).
		const envStripped = stripSafeLeadingEnvVars(base)
		push(envStripped)
		push(stripSafeWrappers(envStripped))
		return out
	}

	for (const sub of expandSubcommands(command)) {
		push(stripOutputRedirections(sub))
	}

	let start = 0
	while (start < out.length) {
		const end = out.length
		for (let i = start; i < end; i++) {
			push(stripAllLeadingEnvVars(out[i]!))
			push(stripSafeWrappers(out[i]!))
			push(stripDenyPrefixes(out[i]!))
		}
		start = end
	}

	return out
}

function parseRuleContent(content: string | undefined): ShellPermissionRule | null {
	if (content === undefined) return null
	return parsePermissionRule(content)
}

// Parity with CC bashSecurity.ts COMMAND_SUBSTITUTION_PATTERNS (+ backticks):
// this list must track CC's or CC-shaped rules diverge from ours.
const COMMAND_SUBSTITUTION_PATTERNS: RegExp[] = [
	/<\(/,
	/>\(/,
	/=\(/,
	/(?:^|[\s;&|])=[a-zA-Z_]/, // Zsh =cmd expansion
	/\$\(/,
	/\$\{/,
	/\$\[/,
	/~\[/,
	/\(e:/,
	/\(\+/,
	/\}\s*always\s*\{/,
	/<#/,
	/`/,
]

function stripSafeHeredocs(command: string): string | null {
	if (!/\$\(.*<</.test(command)) return command
	const heredocPattern = /\$\(cat[ \t]*<<(-?)[ \t]*(?:'+([A-Za-z_]\w*)'+|\\([A-Za-z_]\w*))/g
	const safe: Array<{ start: number; operatorEnd: number; delimiter: string; isDash: boolean }> = []
	let match: RegExpExecArray | null
	while ((match = heredocPattern.exec(command)) !== null) {
		const delimiter = match[2] || match[3]
		if (delimiter) {
			safe.push({
				start: match.index,
				operatorEnd: match.index + match[0].length,
				delimiter,
				isDash: match[1] === "-",
			})
		}
	}
	if (safe.length === 0) return null
	const verified: Array<{ start: number; end: number }> = []
	for (const { start, operatorEnd, delimiter, isDash } of safe) {
		const afterOperator = command.slice(operatorEnd)
		const openLineEnd = afterOperator.indexOf("\n")
		if (openLineEnd === -1) return null
		if (!/^[ \t]*$/.test(afterOperator.slice(0, openLineEnd))) return null
		const bodyStart = operatorEnd + openLineEnd + 1
		const bodyLines = command.slice(bodyStart).split("\n")
		let closingLineIdx = -1
		let closeParenLineIdx = -1
		let closeParenColIdx = -1
		for (let i = 0; i < bodyLines.length; i++) {
			const rawLine = bodyLines[i]!
			const line = isDash ? rawLine.replace(/^\t*/, "") : rawLine
			if (line === delimiter) {
				closingLineIdx = i
				const nextLine = bodyLines[i + 1]
				if (nextLine === undefined) return null
			const parenMatch = nextLine.match(/^([ \t]*)\)/)
				if (!parenMatch) return null
				closeParenLineIdx = i + 1
				closeParenColIdx = parenMatch[1]!.length
				break
			}
			if (line.startsWith(delimiter)) {
				const afterDelim = line.slice(delimiter.length)
				const parenMatch = afterDelim.match(/^([ \t]*)\)/)
				if (parenMatch) {
					closingLineIdx = i
					closeParenLineIdx = i
					const tabPrefix = isDash ? (rawLine.match(/^\t*/)?.[0] ?? "") : ""
					closeParenColIdx = tabPrefix.length + delimiter.length + parenMatch[1]!.length
					break
				}
				if (/^[)}`|&;(<>]/.test(afterDelim)) return null
			}
		}
		if (closingLineIdx === -1) return null
		let endPos = bodyStart
		for (let i = 0; i < closeParenLineIdx; i++) endPos += bodyLines[i]!.length + 1
		endPos += closeParenColIdx + 1
		verified.push({ start, end: endPos })
	}
	for (const outer of verified) {
		for (const inner of verified) {
			if (inner !== outer && inner.start > outer.start && inner.start < outer.end) return null
		}
	}
	const sorted = [...verified].sort((a, b) => b.start - a.start)
	let remaining = command
	for (const { start, end } of sorted) {
		remaining = remaining.slice(0, start) + remaining.slice(end)
	}
	const trimmedRemaining = remaining.trim()
	if (trimmedRemaining.length > 0) {
		const firstHeredocStart = Math.min(...verified.map((v) => v.start))
		if (command.slice(0, firstHeredocStart).trim().length === 0) return null
	}
	if (!/^[a-zA-Z0-9 \t"'.\-/_@=,:+~]*$/.test(remaining)) return null
	return remaining
}

function hasCommandSubstitution(command: string): boolean {
	const stripped = stripSafeHeredocs(command)
	if (stripped === null) return true
	if (stripped === command) {
		return COMMAND_SUBSTITUTION_PATTERNS.some((re) => re.test(command))
	}
	return COMMAND_SUBSTITUTION_PATTERNS.some((re) => re.test(stripped))
}

function redirectTargetsSensitivePath(command: string, cwd: string): boolean {
	for (const segment of splitShellSegments(command)) {
		const tokens = tokenizeSegment(segment)
		for (let i = 0; i < tokens.length; i++) {
			const t = tokens[i]!
			const base = t.replace(/^\d+/, "")
			if (base !== ">" && base !== ">>" && base !== "&>" && base !== "&>>") continue
			const dst = tokens[i + 1]
			if (dst === undefined || isNullSink(dst) || dst.startsWith("&")) continue
			let candidate: string | null = dst
			if (dst.includes("'") || dst.includes('"')) {
				candidate = unquoteLiteral(dst)
				if (candidate === null) continue
			} else if (/[`$*?[\]]/.test(dst)) continue
			if (isCcSafetyPath(candidate, cwd)) return true
		}
	}
	return false
}

function commandMatchesRule(
	command: string,
	rule: ShellPermissionRule,
	behavior: "allow" | "deny" | "ask",
): boolean {
	// Exact rules also match the raw command: a rule written with its
	// redirection (`Bash(echo hi > x)`, `Bash(awk '$1>0')`) must not be defeated
	// by the redirection stripping.
	if (rule.type === "exact" && rule.command === command.trim()) return true
	const candidates = buildCommandCandidates(command, behavior !== "allow")

	for (const cmd of candidates) {
		const segments = splitShellSegments(cmd)
		if (behavior === "allow") {
			// A compound command never matches an allow rule: only a single
			// segment is a candidate for the prefix comparison.
			if (segments.length === 1 && matchShellRule(rule, segments[0]!, "prefix")) return true
			continue
		}
		for (const seg of segments.length > 0 ? segments : [cmd]) {
			const segTrim = seg.trim()
			if (!segTrim) continue
			if (matchShellRule(rule, segTrim, "prefix")) return true
			if (matchShellRule(rule, stripDenyPrefixes(segTrim), "prefix")) return true
		}
		for (const sub of splitShellSegments(stripDenyPrefixes(cmd))) {
			if (matchShellRule(rule, sub.trim(), "prefix")) return true
		}
	}

	return false
}

export function bashCommandMatchesRuleContent(
	command: string,
	ruleContent: string | undefined,
	behavior: "allow" | "deny" | "ask",
	opts?: { allowHardening?: boolean; cwd?: string },
): boolean {
	if (behavior === "allow") {
		const hardening = opts?.allowHardening ?? safetyTierActive()
		if (hardening) {
			if (hasCommandSubstitution(command)) return false
			if (redirectTargetsSensitivePath(command, opts?.cwd ?? process.cwd())) return false
		}
	}
	if (ruleContent === undefined) {
		return true
	}
	const rule = parseRuleContent(ruleContent)
	if (!rule) return false
	return commandMatchesRule(command, rule, behavior)
}

function safetyTierActive(): boolean {
	try {
		const mode = resolveBashPathChecks(loadPermissionModesConfig())
		return mode === "all" || mode === "safety"
	} catch {
		return false
	}
}

export function suggestBashAllowRule(command: string): string {
	const trimmed = command.trim()
	if (!trimmed) return "Bash"

	const firstLine = trimmed.includes("\n") ? trimmed.split("\n")[0]!.trim() : trimmed

	const tokens = firstLine.split(/\s+/).filter(Boolean)
	let i = 0
	while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]!)) {
		i++
	}

	const baseCmd = tokens[i]
	if (!baseCmd) return "Bash"

	const BROAD_RULE_COMMANDS = new Set([
		"npm", "pnpm", "yarn", "bun", "git", "cargo", "go", "docker", "make",
	])
	if (BROAD_RULE_COMMANDS.has(baseCmd)) {
		return `Bash(${baseCmd}:*)`
	}

	const subCmd = tokens[i + 1]
	if (subCmd && !subCmd.startsWith("-")) {
		return `Bash(${baseCmd} ${subCmd}:*)`
	}
	return `Bash(${baseCmd}:*)`
}
