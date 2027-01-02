
import {
	bashCommandMatchesRuleContent,
	suggestBashAllowRule,
} from "./bash-permission-match.ts"
import {
	pathToolMatchesRuleContent,
	suggestPathAllowRule,
} from "./path-permission-match.ts"
import {
	permissionRuleValueFromString,
	permissionRuleValueToString,
	type PermissionRuleValue,
} from "./permission-rule-parser.ts"
import { expandUserPath, realpathNearestExisting } from "./path-safety.ts"
import { familyRuleMentions, familyVerdictFor, hasSessionGrant, matchFamily } from "./rule-families.ts"
import { ruleValueText } from "../../lib/rule-text.ts"
import path from "node:path"

export type PermissionBehavior = "allow" | "deny" | "ask"

export type PermissionRuleSource = "global" | "project" | "local"

export interface PermissionRule {
	source: PermissionRuleSource
	behavior: PermissionBehavior
	ruleValue: PermissionRuleValue
}

export type PermissionVerdict =
	| { behavior: "deny"; rule: string; source: PermissionRuleSource }
	| { behavior: "ask"; rule: string; source: PermissionRuleSource }
	| { behavior: "allow"; rule: string; source: PermissionRuleSource }
	| { behavior: "passthrough" }

export interface PermissionsConfig {
	allow?: string[]
	deny?: string[]
	ask?: string[]
}

const PI_TO_CC_TOOL: Record<string, string> = {
	bash: "Bash",
	powershell: "Bash",
	read: "Read",
	grep: "Read",
	find: "Read",
	ls: "Read",
	edit: "Edit",
	write: "Write",
}

export function mapPiToolToCcTool(toolName: string): string | null {
	return PI_TO_CC_TOOL[toolName] ?? null
}

export function rulesFromPermissionsConfig(
	config: PermissionsConfig,
	source: PermissionRuleSource,
): PermissionRule[] {
	const rules: PermissionRule[] = []
	for (const behavior of ["deny", "ask", "allow"] as PermissionBehavior[]) {
		const list = config[behavior]
		if (!list) continue
		for (const ruleString of list) {
			rules.push({
				source,
				behavior,
				ruleValue: permissionRuleValueFromString(ruleString),
			})
		}
	}
	return rules
}

export function mergePermissionRules(
	...ruleSets: PermissionRule[][]
): PermissionRule[] {
	const seen = new Set<string>()
	const merged: PermissionRule[] = []
	for (const set of ruleSets) {
		for (const rule of set) {
			const key = `${rule.behavior}:${permissionRuleValueToString(rule.ruleValue)}`
			if (seen.has(key)) continue
			seen.add(key)
			merged.push(rule)
		}
	}
	return merged
}

function ruleMatchesToolCall(
	rule: PermissionRule,
	toolName: string,
	input: Record<string, unknown>,
	cwd: string,
	opts?: { allowHardening?: boolean; realTargetPath?: string },
): boolean {
	const ccTool = mapPiToolToCcTool(toolName)
	if (!ccTool) return false
	if (rule.ruleValue.toolName !== ccTool) return false

	if (ccTool === "Bash") {
		const cmd = String(input.command ?? "")
		return bashCommandMatchesRuleContent(
			cmd,
			rule.ruleValue.ruleContent,
			rule.behavior,
			{ cwd, ...(opts?.allowHardening !== undefined ? { allowHardening: opts.allowHardening } : {}) },
		)
	}

	const pathStr = String(input.path ?? "")
	if (!pathStr && rule.ruleValue.ruleContent !== undefined) {
		return false
	}
	if (ccTool !== "Read" && ccTool !== "Edit" && ccTool !== "Write") return false

	// The symlink-resolved spelling is shared by every rule of this call (A7).
	const realTargetPath = opts?.realTargetPath ?? realpathOnce(pathStr, cwd)
	return pathToolMatchesRuleContent(
		ccTool,
		pathStr,
		rule.ruleValue.ruleContent,
		cwd,
		cwd,
		process.platform,
		realTargetPath,
	)
}

function realpathOnce(pathStr: string, cwd: string): string | undefined {
	if (!pathStr) return undefined
	const expanded = expandUserPath(pathStr)
	const absolute = path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(cwd, expanded)
	return realpathNearestExisting(absolute)
}

export function evaluateToolPermission(
	toolName: string,
	input: Record<string, unknown>,
	cwd: string,
	rules: PermissionRule[],
	opts?: { allowHardening?: boolean },
): PermissionVerdict {
	const ccTool = mapPiToolToCcTool(toolName)
	if (!ccTool) {
		const familyResult = familyVerdictFor(toolName, input, rules)
		if (familyResult) {
			const { family, canonicalId } = familyResult.match;
			if (familyResult.verdict === "deny") {
				const matched = familyRuleMentions(rules, family, canonicalId, "deny");
				return {
					behavior: "deny",
					rule: matched ? ruleValueText(matched) : canonicalId,
					source: matched ? matched.source : "global",
				}
			}
			if (familyResult.verdict === "allow" || hasSessionGrant(canonicalId)) {
				return { behavior: "allow", rule: canonicalId, source: "global" }
			}
			return {
				behavior: "ask",
				rule: canonicalId,
				source: "global",
			}
		}
		return { behavior: "passthrough" }
	}

	const callOpts = realTargetOpts(opts, toolName, input, cwd)
	for (const behavior of ["deny", "ask", "allow"] as PermissionBehavior[]) {
		for (const rule of rules) {
			if (rule.behavior !== behavior) continue
			if (!ruleMatchesToolCall(rule, toolName, input, cwd, callOpts)) continue
			return {
				behavior,
				rule: permissionRuleValueToString(rule.ruleValue),
				source: rule.source,
			}
		}
	}

	return { behavior: "passthrough" }
}

// One realpath per tool call, not per rule; only path tools need it.
function realTargetOpts(
	opts: { allowHardening?: boolean } | undefined,
	toolName: string,
	input: Record<string, unknown>,
	cwd: string,
): { allowHardening?: boolean; realTargetPath?: string } | undefined {
	const ccTool = mapPiToolToCcTool(toolName)
	if (ccTool !== "Read" && ccTool !== "Edit" && ccTool !== "Write") return opts
	return { ...opts, realTargetPath: realpathOnce(String(input.path ?? ""), cwd) }
}

export function suggestAllowRuleForToolCall(
	toolName: string,
	input: Record<string, unknown>,
	cwd: string,
): string {
	const match = matchFamily(toolName, input)
	if (match) return match.family.suggestAllowRule(match.canonicalId)
	const ccTool = mapPiToolToCcTool(toolName)
	if (ccTool === "Bash") {
		return suggestBashAllowRule(String(input.command ?? ""))
	}
	const pathStr = String(input.path ?? "")
	if (ccTool === "Read") return suggestPathAllowRule("Read", pathStr, cwd)
	if (ccTool === "Edit") return suggestPathAllowRule("Edit", pathStr, cwd)
	if (ccTool === "Write") return suggestPathAllowRule("Write", pathStr, cwd)
	return ccTool ?? toolName
}

export function formatMergedRulesForDisplay(rules: PermissionRule[]): string {
	const lines: string[] = []
	for (const behavior of ["deny", "ask", "allow"] as PermissionBehavior[]) {
		const subset = rules.filter((r) => r.behavior === behavior)
		if (!subset.length) continue
		lines.push(`${behavior}:`)
		for (const r of subset) {
			lines.push(
				`  [${r.source}] ${permissionRuleValueToString(r.ruleValue)}`,
			)
		}
	}
	return lines.length ? lines.join("\n") : "(no permission rules configured)"
}
