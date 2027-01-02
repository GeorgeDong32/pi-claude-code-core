// Ported from Claude Code shellRuleMatching.ts.
export type ShellPermissionRule =
	| { type: "exact"; command: string }
	| { type: "prefix"; prefix: string }
	| { type: "wildcard"; pattern: string }

export function permissionRuleExtractPrefix(
	permissionRule: string,
): string | null {
	const match = permissionRule.match(/^(.+):\*$/)
	return match?.[1] ?? null
}

export function hasWildcards(pattern: string): boolean {
	if (pattern.endsWith(":*")) return false
	for (let i = 0; i < pattern.length; i++) {
		if (pattern[i] === "*") {
			let backslashCount = 0
			for (let j = i - 1; j >= 0 && pattern[j] === "\\"; j--) {
				backslashCount++
			}
			if (backslashCount % 2 === 0) return true
		}
	}
	return false
}

type WildcardSegment = { kind: "lit"; text: string } | { kind: "star" }

function parseWildcardSegments(trimmedPattern: string): WildcardSegment[] {
	const segments: WildcardSegment[] = []
	let lit = ""
	const flush = () => {
		if (lit) segments.push({ kind: "lit", text: lit })
		lit = ""
	}
	for (let i = 0; i < trimmedPattern.length; i++) {
		const char = trimmedPattern[i]!
		if (char === "\\" && i + 1 < trimmedPattern.length) {
			lit += trimmedPattern[i + 1]!
			i++
			continue
		}
		if (char === "*") {
			if (lit) {
				flush()
				segments.push({ kind: "star" })
			} else if (segments.at(-1)?.kind !== "star") {
				segments.push({ kind: "star" })
			}
			continue
		}
		lit += char
	}
	flush()
	return segments
}

// Reachable command positions after each segment, as a bitmap: a literal
// advances every position where it occurs, a star reaches every position from
// the smallest one onward. Linear in command length per segment, no backtracking.
function segmentsMatch(segments: WildcardSegment[], command: string): boolean {
	let reachable = new Uint8Array(command.length + 1)
	reachable[0] = 1
	for (const segment of segments) {
		const next = new Uint8Array(command.length + 1)
		if (segment.kind === "star") {
			let from = 0
			while (from <= command.length && !reachable[from]) from++
			next.fill(1, from)
		} else {
			const { text } = segment
			for (let p = 0; p + text.length <= command.length; p++) {
				if (reachable[p] && command.startsWith(text, p)) next[p + text.length] = 1
			}
		}
		reachable = next
	}
	return reachable[command.length] === 1
}

export function matchWildcardPattern(
	pattern: string,
	command: string,
	caseInsensitive = false,
): boolean {
	const trimmedPattern = caseInsensitive ? pattern.trim().toLowerCase() : pattern.trim()
	const subject = caseInsensitive ? command.toLowerCase() : command
	const segments = parseWildcardSegments(trimmedPattern)
	const last = segments.at(-1)
	const beforeLast = segments.at(-2)
	const singleTrailingStar =
		segments.filter((s) => s.kind === "star").length === 1 &&
		last?.kind === "star" &&
		beforeLast?.kind === "lit" &&
		beforeLast.text.endsWith(" ")
	if (!singleTrailingStar) return segmentsMatch(segments, subject)
	const head: WildcardSegment[] = []
	for (const segment of segments.slice(0, -2)) head.push(segment)
	const stem = beforeLast.text.slice(0, -1)
	if (stem) head.push({ kind: "lit", text: stem })
	return segmentsMatch(head, subject) || segmentsMatch(segments, subject)
}

export function parsePermissionRule(
	permissionRule: string,
): ShellPermissionRule {
	const prefix = permissionRuleExtractPrefix(permissionRule)
	if (prefix !== null) {
		return { type: "prefix", prefix }
	}
	if (hasWildcards(permissionRule)) {
		return { type: "wildcard", pattern: permissionRule }
	}
	return { type: "exact", command: permissionRule }
}

export function matchShellRule(
	rule: ShellPermissionRule,
	command: string,
	matchMode: "exact" | "prefix",
): boolean {
	const cmd = command.trim()
	if (!cmd) return false

	switch (rule.type) {
		case "exact":
			return rule.command === cmd
		case "prefix": {
			if (matchMode === "exact") {
				return rule.prefix === cmd
			}
			if (cmd === rule.prefix) return true
			if (cmd.startsWith(rule.prefix + " ")) return true
			const xargsPrefix = "xargs " + rule.prefix
			if (cmd === xargsPrefix) return true
			return cmd.startsWith(xargsPrefix + " ")
		}
		case "wildcard":
			if (matchMode === "exact") return false
			return matchWildcardPattern(rule.pattern, cmd)
	}
}
