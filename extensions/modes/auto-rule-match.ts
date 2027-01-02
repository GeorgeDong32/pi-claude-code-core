
import { splitShellSegments } from "./bash-analysis.ts"

// soft_deny bullets keep the substring semantics they always had.
function softDenyPatternMatches(command: string, pattern: string): boolean {
	const trimmed = command.trim()
	const p = pattern.trim()
	if (trimmed === p) return true
	if (p.endsWith("*")) {
		const prefix = p.slice(0, -1).trim()
		return trimmed.startsWith(prefix)
	}
	return trimmed.includes(p)
}

// An allow bullet is the exact segment, or a trailing `*` that must stop at a
// word boundary; a bare `*` allows nothing.
function allowPatternMatches(command: string, pattern: string): boolean {
	const trimmed = command.trim()
	const p = pattern.trim()
	if (!trimmed || p === "*") return false
	if (trimmed === p) return true
	if (!p.endsWith("*")) return false
	const prefix = p.slice(0, -1).trim()
	if (!prefix || !trimmed.startsWith(prefix)) return false
	const next = trimmed[prefix.length]
	return next === undefined || !/[A-Za-z0-9_]/.test(next)
}

const NESTED_SHELL_PATTERNS: RegExp[] = [/`/, /\$\(/, /\$\{/, /<\(/, />\(/]

export interface AutoRuleMatch {
	allowMatched: boolean
	softDenyMatched: boolean
}

export function matchAutoRules(
	command: string,
	allow: readonly string[] | undefined,
	softDeny: readonly string[] | undefined,
): AutoRuleMatch {
	if (!command || !command.trim()) {
		return { allowMatched: false, softDenyMatched: false }
	}
	const segments = splitShellSegments(command)
	if (segments.length === 0) {
		return { allowMatched: false, softDenyMatched: false }
	}
	const softDenyMatched =
		!!softDeny?.length && segments.some((seg) => softDeny.some((p) => softDenyPatternMatches(seg, p)))
	const allowMatched =
		!!allow?.length &&
		!NESTED_SHELL_PATTERNS.some((p) => p.test(command)) &&
		segments.every((seg) => allow.some((p) => allowPatternMatches(seg, p)))
	return { allowMatched, softDenyMatched }
}
