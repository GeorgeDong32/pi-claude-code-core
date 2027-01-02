// Ported from Claude Code permissionRuleParser.ts (subset).
import { diag } from "../../lib/diag.ts"
import { remember } from "../../lib/bounded-map.ts"

export interface PermissionRuleValue {
	toolName: string
	ruleContent?: string
}

const WHITESPACE_WARNED_LIMIT = 64
const whitespaceWarned = new Map<string, true>()

// A rule with surrounding whitespace is used trimmed; the user hears about
// it once per distinct rule, because otherwise the rule silently never fires.
function trimmedRuleString(ruleString: string): string {
	const trimmed = ruleString.trim()
	if (trimmed !== ruleString && !whitespaceWarned.has(ruleString)) {
		remember(whitespaceWarned, ruleString, true, WHITESPACE_WARNED_LIMIT)
		diag.warn(`[permission-rules] rule "${ruleString}" has leading/trailing whitespace; using "${trimmed}"`)
	}
	return trimmed
}

export function escapeRuleContent(content: string): string {
	return content
		.replace(/\\/g, "\\\\")
		.replace(/\(/g, "\\(")
		.replace(/\)/g, "\\)")
}

export function unescapeRuleContent(content: string): string {
	return content
		.replace(/\\\(/g, "(")
		.replace(/\\\)/g, ")")
		.replace(/\\\\/g, "\\")
}

function findFirstUnescapedChar(str: string, char: string): number {
	for (let i = 0; i < str.length; i++) {
		if (str[i] === char) {
			let backslashCount = 0
			for (let j = i - 1; j >= 0 && str[j] === "\\"; j--) {
				backslashCount++
			}
			if (backslashCount % 2 === 0) return i
		}
	}
	return -1
}

function findLastUnescapedChar(str: string, char: string): number {
	for (let i = str.length - 1; i >= 0; i--) {
		if (str[i] === char) {
			let backslashCount = 0
			for (let j = i - 1; j >= 0 && str[j] === "\\"; j--) {
				backslashCount++
			}
			if (backslashCount % 2 === 0) return i
		}
	}
	return -1
}

export function permissionRuleValueFromString(
	ruleString: string,
): PermissionRuleValue {
	ruleString = trimmedRuleString(ruleString)
	const openParenIndex = findFirstUnescapedChar(ruleString, "(")
	if (openParenIndex === -1) {
		return { toolName: ruleString.trim() }
	}

	const closeParenIndex = findLastUnescapedChar(ruleString, ")")
	if (closeParenIndex === -1 || closeParenIndex <= openParenIndex) {
		return { toolName: ruleString.trim() }
	}

	if (closeParenIndex !== ruleString.length - 1) {
		return { toolName: ruleString.trim() }
	}

	const toolName = ruleString.substring(0, openParenIndex).trim()
	const rawContent = ruleString.substring(openParenIndex + 1, closeParenIndex)

	if (!toolName) {
		return { toolName: ruleString.trim() }
	}

	if (rawContent === "" || rawContent === "*") {
		return { toolName }
	}

	return {
		toolName,
		ruleContent: unescapeRuleContent(rawContent),
	}
}

export function permissionRuleValueToString(
	ruleValue: PermissionRuleValue,
): string {
	if (!ruleValue.ruleContent) {
		return ruleValue.toolName
	}
	return `${ruleValue.toolName}(${escapeRuleContent(ruleValue.ruleContent)})`
}
