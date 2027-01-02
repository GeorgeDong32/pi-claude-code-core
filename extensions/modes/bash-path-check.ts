import { splitShellChain, isSafeCommand } from "./bash-analysis.ts"
import { isCcSafetyPath, expandUserPath, realpathNearestExisting } from "./path-safety.ts"
import type { PermissionModesConfig } from "./config.ts"
import type { PermissionRule } from "./permissions.ts"
import { pathToolMatchesRuleContent } from "./path-permission-match.ts"
import { matchProtectedPath } from "./protected-paths.ts"
import { homedir } from "node:os"
import path from "node:path"
import { coreAgentDir } from "../../lib/agent-dir.ts";


export type BashPathCheckMode = "all" | "safety" | "deny" | "off"

const VALID_MODES: readonly BashPathCheckMode[] = ["all", "safety", "deny", "off"]

function coerceMode(v: string | undefined): BashPathCheckMode | null {
	if (v === undefined || v === "") return null
	const lower = v.toLowerCase()
	return (VALID_MODES as readonly string[]).includes(lower) ? (lower as BashPathCheckMode) : null
}

export function resolveBashPathChecks(config: PermissionModesConfig): BashPathCheckMode {
	return coerceMode(process.env.PI_CORE_BASH_PATH_CHECKS)
		?? coerceMode(config.bashPathChecks)
		?? "all"
}


export type BashUnverifiableKind = "mv-cp-flag-form" | "mv-cp-dynamic-target"

export interface BashUnverifiable {
	kind: BashUnverifiableKind
	value: string
}

export interface BashPathTarget {
	path: string
	kind: "redirect" | "argument" | BashUnverifiableKind
}

type Platform = NodeJS.Platform

// win32 path arithmetic runs on any host, so the Windows rules are unit-testable on macOS and Linux.
const impl = (platform: Platform) => (platform === "win32" ? path.win32 : path)

/** The literal a quoted token stands for, or null when the shell would still
 * change it. Inside single quotes every character is literal, backslashes
 * included (a Windows path). Inside double quotes a backslash only escapes
 * `$`, `` ` ``, `"`, `\` and a newline; before anything else it stays, so
 * `C:\Users\x` keeps its backslashes, while `\\` and `\"` stay opaque. */
export function unquoteLiteral(token: string): string | null {
	if (token.length < 2) return null
	const first = token[0]!
	const last = token[token.length - 1]!
	if (!((first === "'" && last === "'") || (first === '"' && last === '"'))) return null
	const inner = token.slice(1, -1)
	if (inner.length === 0) return null
	if (first === "'") {
		if (inner.includes("$") || inner.includes("`") || inner.includes("'")) return null
		return inner
	}
	if (inner.includes("$") || inner.includes("`") || inner.includes('"')) return null
	if (/\\(?:[\\"]|\n)/.test(inner)) return null
	return inner
}

function resolveToken(token: string): string | null {
	if (token === "") return null
	if (token.includes("'") || token.includes('"')) return unquoteLiteral(token)
	if (/[`$*?[\]]/.test(token)) return null
	return token
}

function isEscapedAt(text: string, index: number): boolean {
	let backslashes = 0
	for (let j = index - 1; j >= 0 && text[j] === "\\"; j--) backslashes++
	return backslashes % 2 === 1
}

function tokenizeSegment(segment: string): string[] {
	const tokens: string[] = []
	let current = ""
	let quote: "'" | '"' | null = null
	const push = () => {
		if (current.length > 0) tokens.push(current)
		current = ""
	}
	for (let i = 0; i < segment.length; i++) {
		const ch = segment[i]!
		if (quote === "'") {
			current += ch
			if (ch === "'") quote = null
			continue
		}
		if (quote === '"') {
			current += ch
			if (ch === '"' && !isEscapedAt(segment, i)) quote = null
			continue
		}
		if (ch === "'" || ch === '"') {
			current += ch
			if (!isEscapedAt(segment, i)) quote = ch
			continue
		}
		if (/\s/.test(ch)) {
			push()
			continue
		}
		if (ch === ">" || (ch === "&" && segment[i + 1] === ">")) {
			push()
			let op = ch
			i++
			while (i < segment.length && segment[i] === ">") {
				op += ">"
				i++
			}
			tokens.push(op)
			i--
			continue
		}
		current += ch
	}
	push()
	return tokens
}

interface ParsedSegment {
	base: string
	args: string[]
	operands: string[]
	redirects: string[]
	postDashStart: number
}

function isRedirectOp(token: string): boolean {
	const base = token.replace(/^\d+/, "")
	return base === ">" || base === ">>" || base === "&>" || base === "&>>"
}

/** The command name of an argv[0]: the last path segment on either separator,
 * without a Windows `.exe` / `.cmd` / `.bat` suffix, so `C:\Tools\rm.exe` and
 * `/usr/bin/rm` are both `rm`. */
export function commandBase(argv0: string): string {
	const bare = argv0.replace(/^(['"])(.*)\1$/, "$2");
	const name = bare.slice(Math.max(bare.lastIndexOf("/"), bare.lastIndexOf("\\")) + 1);
	const stripped = name.replace(/\.(exe|cmd|bat)$/i, "");
	return stripped === name ? stripped : stripped.toLowerCase();
}

/** `/dev/null` on POSIX; `NUL` names the same sink under Git Bash and cmd. */
export function isNullSink(token: string): boolean {
	return token === "/dev/null" || /^nul$/i.test(token);
}

function parseSegment(segment: string): ParsedSegment | null {
	const tokens = tokenizeSegment(segment)
	let first = 0
	while (first < tokens.length && /^\w+=/.test(tokens[first]!)) first++
	const argv0 = tokens[first]
	if (argv0 === undefined || isRedirectOp(argv0)) return null
	const args: string[] = []
	const operands: string[] = []
	const redirects: string[] = []
	let postDashStart = -1
	for (let i = first + 1; i < tokens.length; i++) {
		const t = tokens[i]!
		if (postDashStart === -1 && t === "--") {
			postDashStart = operands.length
			continue
		}
		if (isRedirectOp(t)) {
			const dst = tokens[i + 1]
			if (dst !== undefined && dst !== "/dev/null" && !dst.startsWith("&")) {
				const resolved = resolveToken(dst)
				if (resolved !== null) redirects.push(resolved)
			}
			i++
			continue
		}
		if (postDashStart === -1 && t.startsWith("-")) {
			const resolved = resolveToken(t)
			operands.push(resolved ?? t)
			continue
		}
		const resolved = resolveToken(t)
		operands.push(resolved ?? t)
		if (resolved !== null) args.push(resolved)
	}
	return {
		base: commandBase(argv0),
		args,
		operands,
		redirects,
		postDashStart,
	}
}

export { tokenizeSegment }

interface SedAnalysis {
	inPlace: boolean
	paths: string[]
}

const SED_LONG_FILE = new Set(["-f", "--file"])
const SED_LONG_EXPR = new Set(["-e", "--expression"])

function analyzeSed(operands: string[], postDashStart: number): SedAnalysis {
	const paths: string[] = []
	let scriptFound = false
	let inPlace = false
	for (let i = 0; i < operands.length; i++) {
		const arg = operands[i]!
		const isFlag = postDashStart === -1 || i < postDashStart
		if (isFlag && arg.startsWith("-") && arg !== "-") {
			if (SED_LONG_FILE.has(arg)) {
				const scriptFile = operands[i + 1]
				if (scriptFile !== undefined && resolveToken(scriptFile) !== null) {
					paths.push(resolveToken(scriptFile)!)
					i++
				}
				scriptFound = true
				continue
			}
			if (SED_LONG_EXPR.has(arg)) {
				i++
				scriptFound = true
				continue
			}
			if (arg === "--in-place" || arg.startsWith("--in-place=")) {
				inPlace = true
				scriptFound = true // GNU docs: implies the script is next non-flag
				continue
			}
			if (arg.startsWith("--")) continue
			const letters = arg.replace(/^-+/, "")
			if (letters.includes("i")) inPlace = true
			if (letters.includes("e") || letters.includes("f")) scriptFound = true
			continue
		}
		if (!scriptFound) {
			scriptFound = true
			continue
		}
		const resolved = resolveToken(arg)
		if (resolved !== null) paths.push(resolved)
	}
	return { inPlace, paths }
}

interface ChainNode {
	segment: string
	dir: string
	isCd: boolean
}

function literalCdTarget(segment: string): string | null {
	const parsed = parseSegment(segment)
	if (!parsed || parsed.base !== "cd") return null
	if (parsed.redirects.length > 0) return null
	if (parsed.args.length !== 1) return null
	const raw = tokenizeSegment(segment).at(-1) ?? ""
	if (raw.startsWith("-")) return null
	// a quoted directory keeps its backslashes (a Windows path); a bare one has shell escapes in it
	if (raw.startsWith("'") || raw.startsWith('"')) return unquoteLiteral(raw)
	if (/[$`~*?[\]'"\\;&|<>()]/.test(raw)) return null
	return raw
}

function walkCdChain(command: string, cwd: string, platform: Platform = process.platform): ChainNode[] {
	const P = impl(platform)
	let dir = cwd
	return splitShellChain(command).map((node) => {
		const target = node.connector === "&&" ? literalCdTarget(node.segment) : null
		if (target !== null) {
			const nodeDir = dir
			dir = P.resolve(dir, target)
			return { segment: node.segment, dir: nodeDir, isCd: true }
		}
		return { segment: node.segment, dir, isCd: false }
	})
}


const W3_WRITE_COMMANDS: readonly string[] = [
	"tee",
	"cp",
	"mv",
	"rm",
	"install",
	"touch",
	"mkdir",
	"rmdir",
]

export function checkBashWriteTargets(
	command: string,
	cwd: string,
	platform: Platform = process.platform,
): BashPathTarget | null {
	if (!command || !command.trim()) return null
	const chain = walkCdChain(command, cwd, platform)
	let hit: BashPathTarget | null = null
	for (const node of chain) {
		if (hit !== null) {
			if (!node.isCd && !isSafeCommand(node.segment)) return null
			continue
		}
		if (node.isCd) continue
		const target = w3SegmentCheck(node.segment, node.dir, platform)
		if (target !== null) hit = target
		else if (!isSafeCommand(node.segment)) return null
	}
	return hit
}

function w3SegmentCheck(segment: string, cwd: string, platform: Platform): BashPathTarget | null {
	const rawTokens = tokenizeSegment(segment)
	for (let i = 0; i < rawTokens.length; i++) {
		const t = rawTokens[i]!
		if (!isRedirectOp(t)) continue
		const dst = rawTokens[i + 1]
		if (dst === undefined || isNullSink(dst) || dst.startsWith("&")) continue
		const resolved = resolveToken(dst)
		if (resolved === null) continue
		if (isCcSafetyPath(resolved, cwd, platform)) return { path: resolved, kind: "redirect" }
	}
	const parsed = parseSegment(segment)
	if (!parsed) return null
	if (parsed.base === "sed") {
		const { inPlace, paths } = analyzeSed(parsed.operands, parsed.postDashStart)
		if (!inPlace) return null
		for (const p of paths) {
			if (isCcSafetyPath(p, cwd, platform)) return { path: p, kind: "argument" }
		}
		return null
	}
	if (!W3_WRITE_COMMANDS.includes(parsed.base)) return null
	if (parsed.args.length === 0) return null
	if (parsed.base === "mv" || parsed.base === "cp") {
		const analysis = analyzeMoveCp(parsed)
		for (const p of checkedPaths(analysis)) {
			if (isCcSafetyPath(p, cwd, platform)) return { path: p, kind: "argument" }
		}
		if (analysis.unverifiable !== null) {
			return { path: analysis.unverifiable.value, kind: analysis.unverifiable.kind }
		}
		return null
	}
	if (parsed.base === "install") {
		const dst = parsed.args[parsed.args.length - 1]!
		if (isCcSafetyPath(dst, cwd, platform)) return { path: dst, kind: "argument" }
		return null
	}
	for (const a of parsed.args) {
		if (isCcSafetyPath(a, cwd, platform)) return { path: a, kind: "argument" }
	}
	return null
}


export interface BashProtectedWrite {
	target: string
	kind: string
}

function resolveAbs(p: string, cwd: string, platform: Platform): string {
	const P = impl(platform)
	const expanded = expandUserPath(p, platform)
	return P.isAbsolute(expanded) ? P.resolve(expanded) : P.resolve(cwd, expanded)
}

export function checkBashProtectedWrite(
	command: string,
	cwd: string,
	platform: Platform = process.platform,
): BashProtectedWrite | null {
	if (!command || !command.trim()) return null
	const home = homedir()
	for (const node of walkCdChain(command, cwd, platform)) {
		if (node.isCd) continue
		const cwdFor = node.dir
		const rawTokens = tokenizeSegment(node.segment)
		for (let i = 0; i < rawTokens.length; i++) {
			if (!isRedirectOp(rawTokens[i]!)) continue
			const dst = rawTokens[i + 1]
			if (dst === undefined || isNullSink(dst) || dst.startsWith("&")) continue
			const resolved = resolveToken(dst)
			if (resolved === null) continue
			const match = matchProtectedPath(resolveAbs(resolved, cwdFor, platform), { home, agentDir: coreAgentDir(), cwd: cwdFor, platform })
			if (match) return { target: resolved, kind: match.kind }
		}
		const parsed = parseSegment(node.segment)
		if (!parsed) continue
		let candidates: string[] | null = null
		let moveCpUnverifiable: BashUnverifiable | null = null
		if (parsed.base === "sed") {
			const { inPlace, paths } = analyzeSed(parsed.operands, parsed.postDashStart)
			if (inPlace) candidates = paths
		} else if (parsed.base === "mv" || parsed.base === "cp") {
			const analysis = analyzeMoveCp(parsed)
			candidates = checkedPaths(analysis)
			moveCpUnverifiable = analysis.unverifiable
		} else if (W3_WRITE_COMMANDS.includes(parsed.base)) {
			candidates = parsed.base === "install"
				? parsed.args.slice(-1)
				: parsed.args
		}
		if (!candidates) continue
		for (const p of candidates) {
			const match = matchProtectedPath(resolveAbs(p, cwdFor, platform), { home, agentDir: coreAgentDir(), cwd: cwdFor, platform })
			if (match) return { target: p, kind: match.kind }
		}
		if (moveCpUnverifiable !== null) {
			return { target: moveCpUnverifiable.value, kind: moveCpUnverifiable.kind }
		}
	}
	return null
}


const W4_READ_COMMANDS: readonly string[] = [
	"cat", "head", "tail", "sort", "uniq", "wc", "cut", "paste", "column",
	"tr", "file", "stat", "diff", "awk", "strings", "hexdump", "od",
	"base64", "nl", "grep", "rg", "jq", "sha256sum", "sha1sum", "md5sum",
	"ls", "find", "sed",
]

const W4_WRITE_COMMANDS: readonly string[] = [
	"rm", "rmdir", "mv", "cp", "touch", "mkdir",
]

const PATTERN_FIRST = new Set(["grep", "rg", "awk", "jq"])

export interface BashDenyHit {
	path: string
	rule: string
	source: string
}

export type BashFlagEscalation = BashUnverifiable

function pathArgsFor(parsed: ParsedSegment): string[] {
	if (parsed.base === "find") {
		const out: string[] = []
		for (let i = 0; i < parsed.operands.length; i++) {
			const op = parsed.operands[i]!
			const postDash = parsed.postDashStart !== -1 && i >= parsed.postDashStart
			if (!postDash && op.startsWith("-") && op !== "-") break
			if (/[`$*?[\]"']/.test(op)) continue
			out.push(op)
		}
		return out
	}
	if (PATTERN_FIRST.has(parsed.base)) return parsed.args.slice(1)
	return parsed.args
}



const MOVE_CP_HARMLESS_SHORT = new Set([
	"r", "R",
	"f",
	"i",
	"n",
	"v",
	"a",
	"p",
	"u",
	"b",
	"T",
	"l",
	"H", "L", "P", "d",
	"Z",
	"x", "s",
	"c", "X", "N", "h",
])

export function isBashUnverifiableKind(kind: string): kind is BashUnverifiableKind {
	return kind === "mv-cp-flag-form" || kind === "mv-cp-dynamic-target"
}

export function unverifiableLabel(unverifiable: BashUnverifiable): string {
	const cause = unverifiable.kind === "mv-cp-flag-form"
		? `unrecognized mv/cp flag "${unverifiable.value}"`
		: `mv/cp target directory "${unverifiable.value}" is not a literal path`
	return `bash write targets unverifiable: ${cause} — approve, or rewrite with explicit paths`
}

const MOVE_CP_HARMLESS_LONG = new Set([
	"recursive", "force", "interactive", "no-clobber", "verbose", "archive",
	"preserve", "no-preserve", "backup", "strip-trailing-slashes", "debug",
	"no-target-directory", "link", "dereference-recursive", "attributes-only",
	"copy-contents", "no-copy", "exchange", "discard-destination",
	"update", "context",
	"symbolic-link", "no-dereference", "dereference", "one-file-system",
	"remove-destination", "keep-directory-symlink", "reflink",
])

const MOVE_CP_VALUED_LONG = new Set(["suffix", "sparse"])

const MOVE_CP_VALUED_SHORT = new Set(["S"])

export interface MoveCpAnalysis {
	targetDir: string | null
	paths: string[]
	unverifiable: BashUnverifiable | null
}

function checkedPaths(analysis: MoveCpAnalysis): string[] {
	return analysis.targetDir !== null
		? [analysis.targetDir, ...analysis.paths]
		: analysis.paths
}

function analyzeMoveCp(parsed: ParsedSegment): MoveCpAnalysis {
	let targetDir: string | null = null
	let unverifiable: BashUnverifiable | null = null
	const paths: string[] = []
	const limit = parsed.postDashStart === -1 ? parsed.operands.length : parsed.postDashStart
	for (let i = 0; i < parsed.operands.length; i++) {
		const op = parsed.operands[i]!
		const postDash = parsed.postDashStart !== -1 && i >= limit
		if (!postDash && op.startsWith("-") && op !== "-") {
			if (op.startsWith("--")) {
				const eq = op.indexOf("=")
				const name = eq === -1 ? op.slice(2) : op.slice(2, eq)
				if (name === "target-directory") {
					const value = eq === -1 ? parsed.operands[i + 1] ?? null : op.slice(eq + 1)
					if (value === null) unverifiable ??= { kind: "mv-cp-flag-form", value: op }
					else targetDir = value
					if (eq === -1 && value !== null) i++
				} else if (MOVE_CP_VALUED_LONG.has(name)) {
					if (eq === -1 && parsed.operands[i + 1] !== undefined) i++
				} else if (!MOVE_CP_HARMLESS_LONG.has(name)) {
					unverifiable ??= { kind: "mv-cp-flag-form", value: op }
				}
				continue
			}
			const chars = op.slice(1)
			for (let c = 0; c < chars.length; c++) {
				const ch = chars[c]!
				if (ch === "t") {
					const rest = chars.slice(c + 1)
					if (rest) {
						targetDir = rest
					} else {
						const next = parsed.operands[i + 1] ?? null
						if (next === null) unverifiable ??= { kind: "mv-cp-flag-form", value: op }
						else { targetDir = next; i++ }
					}
					break
				}
				if (MOVE_CP_VALUED_SHORT.has(ch)) {
					if (chars.slice(c + 1) === "") i++
					break
				}
				if (!MOVE_CP_HARMLESS_SHORT.has(ch)) {
					unverifiable ??= { kind: "mv-cp-flag-form", value: op }
					break
				}
			}
			continue
		}
		paths.push(op)
	}
	if (targetDir !== null && /[$`'"]/.test(targetDir)) {
		unverifiable ??= { kind: "mv-cp-dynamic-target", value: targetDir }
		targetDir = null
	}
	return { targetDir, paths, unverifiable }
}


interface HeredocOpener {
	delimiter: string
	isDash: boolean
	prefixRaw: string
	opIndex: number
}

function maskQuotedSpans(line: string): string {
	const out = line.split("")
	let quote: "'" | '"' | null = null
	for (let i = 0; i < line.length; i++) {
		const ch = line[i]!
		if (quote === "'") {
			out[i] = " "
			if (ch === "'") quote = null
			continue
		}
		if (quote === '"') {
			out[i] = " "
			if (ch === '"' && !isEscapedAt(line, i)) quote = null
			continue
		}
		if (ch === "'" || ch === '"') {
			if (!isEscapedAt(line, i)) quote = ch
			out[i] = " "
		}
	}
	return out.join("")
}

function findHeredocOpener(line: string): HeredocOpener | null {
	if (!line.includes("<<")) return null
	const masked = maskQuotedSpans(line)
	for (let i = 0; i < masked.length; i++) {
		if (masked[i] !== "<" || masked[i + 1] !== "<") continue
		if (masked[i - 1] === "<" || masked[i + 2] === "<") continue
		let j = i + 2
		let isDash = false
		if (line[j] === "-") {
			isDash = true
			j++
		}
		while (line[j] === " " || line[j] === "\t") j++
		let delimiter: string | null = null
		const q = line[j]
		if (q === "'" || q === '"') {
			const end = line.indexOf(q, j + 1)
			if (end !== -1) delimiter = line.slice(j + 1, end)
		} else {
			const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(line.slice(j))
			if (m) delimiter = m[0]
		}
		if (delimiter !== null && delimiter.length > 0) {
			return { delimiter, isDash, prefixRaw: line.slice(0, i), opIndex: i }
		}
	}
	return null
}

// segment boundaries are read off the quote-masked text, the words off the raw one
function splitMasked(segment: string): string[] {
	const masked = maskQuotedSpans(segment)
	const pieces: string[] = []
	let start = 0
	for (const m of masked.matchAll(/&&|\|\||[|;]/g)) {
		pieces.push(segment.slice(start, m.index))
		start = m.index + m[0].length
	}
	pieces.push(segment.slice(start))
	return pieces
}

function remoteBoundHeredoc(prefix: string): boolean {
	const pieces = splitMasked(prefix)
	const last = pieces[pieces.length - 1] ?? ""
	const tokens = tokenizeSegment(last)
	while (tokens.length > 0 && /^\w+=/.test(tokens[0]!)) tokens.shift()
	const cmd = tokens[0]
	if (!cmd) return false
	return commandBase(cmd) === "ssh"
}

// a heredoc body piped to `ssh host …` executes on the REMOTE host — its lines are not local commands
function stripRemoteHeredocBodies(command: string): string {
	if (!command.includes("<<")) return command
	const lines = command.split("\n")
	const out: string[] = []
	let i = 0
	while (i < lines.length) {
		const line = lines[i]!
		const opener = findHeredocOpener(line)
		if (!opener) {
			out.push(line)
			i++
			continue
		}
		out.push(line)
		let close = -1
		for (let j = i + 1; j < lines.length; j++) {
			const raw = lines[j]!
			const candidate = (opener.isDash ? raw.replace(/^\t+/, "") : raw).replace(/\r$/, "")
			if (candidate === opener.delimiter) {
				close = j
				break
			}
		}
		if (close === -1) {
			i++
			continue
		}
		if (!remoteBoundHeredoc(opener.prefixRaw)) {
			for (let j = i + 1; j <= close; j++) out.push(lines[j]!)
		}
		i = close + 1
	}
	return out.join("\n")
}

function scanBashDeny(
	command: string,
	cwd: string,
	rules: PermissionRule[],
	platform: Platform,
): { deny: BashDenyHit | null; flagAsk: BashFlagEscalation | null } {
	let flagAsk: BashFlagEscalation | null = null
	const effective = stripRemoteHeredocBodies(command)
	for (const node of walkCdChain(effective, cwd, platform)) {
		const cwdFor = node.dir
		const parsed = parseSegment(node.segment)
		if (parsed) {
			if (parsed.base === "mv" || parsed.base === "cp") {
				const analysis = analyzeMoveCp(parsed)
				const hit = matchRules(checkedPaths(analysis), "Edit", rules, cwd, cwdFor, platform)
				if (hit) return { deny: hit, flagAsk }
				if (analysis.unverifiable !== null && flagAsk === null) {
					flagAsk = analysis.unverifiable
				}
			} else if (parsed.base === "sed") {
				const { inPlace, paths } = analyzeSed(parsed.operands, parsed.postDashStart)
				const hit = matchRules(paths, inPlace ? "Edit" : "Read", rules, cwd, cwdFor, platform)
				if (hit) return { deny: hit, flagAsk }
			} else if (W4_READ_COMMANDS.includes(parsed.base)) {
				const hit = matchRules(pathArgsFor(parsed), "Read", rules, cwd, cwdFor, platform)
				if (hit) return { deny: hit, flagAsk }
			} else if (W4_WRITE_COMMANDS.includes(parsed.base)) {
				const hit = matchRules(parsed.args, "Edit", rules, cwd, cwdFor, platform)
				if (hit) return { deny: hit, flagAsk }
			}
		}
		const rawTokens = tokenizeSegment(node.segment)
		for (let i = 0; i < rawTokens.length; i++) {
			if (!isRedirectOp(rawTokens[i]!)) continue
			const dst = rawTokens[i + 1]
			if (dst === undefined || isNullSink(dst) || dst.startsWith("&")) continue
			const resolved = resolveToken(dst)
			if (resolved === null) continue
			const hit = matchRules([resolved], "Edit", rules, cwd, cwdFor, platform)
			if (hit) return { deny: hit, flagAsk }
		}
	}
	return { deny: null, flagAsk }
}

export function checkBashDenyScan(
	command: string,
	cwd: string,
	rules: PermissionRule[],
	platform: Platform = process.platform,
): { deny: BashDenyHit | null; flagAsk: BashFlagEscalation | null } {
	if (!command || !command.trim()) return { deny: null, flagAsk: null }
	return scanBashDeny(command, cwd, rules, platform)
}

export function checkBashDenyHit(
	command: string,
	cwd: string,
	rules: PermissionRule[],
	platform: Platform = process.platform,
): BashDenyHit | null {
	if (!command || !command.trim()) return null
	if (!rules.some((r) => r.behavior === "deny")) return null
	return scanBashDeny(command, cwd, rules, platform).deny
}

function matchRules(
	paths: string[],
	ccTool: "Read" | "Edit",
	rules: PermissionRule[],
	cwd: string,
	targetCwd: string,
	platform: Platform,
): BashDenyHit | null {
	// One symlink resolution per path, shared by every rule (A7).
	const realOf = new Map(paths.map((p) => [p, realpathNearestExisting(resolveAbs(p, targetCwd, platform), platform)]))
	for (const rule of rules) {
		if (rule.behavior !== "deny") continue
		if (rule.ruleValue.toolName !== ccTool) continue
		for (const p of paths) {
			if (pathToolMatchesRuleContent(ccTool, p, rule.ruleValue.ruleContent, cwd, targetCwd, platform, realOf.get(p))) {
				return {
					path: p,
					rule: `${rule.ruleValue.toolName}(${rule.ruleValue.ruleContent ?? ""})`,
					source: rule.source,
				}
			}
		}
	}
	return null
}
