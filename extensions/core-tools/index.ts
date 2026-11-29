import { ruleMatchesId, ruleValueText } from "../../lib/rule-text.ts";
import { canonicalizeCoreToolCall } from "../../lib/core-internal-tools.ts";
import type { PermissionRule } from "../modes/permissions.ts";
import { registerRuleFamily, type RuleFamily } from "../modes/rule-families.ts";

export type CoreVerdict = "deny" | "allow" | "ask";

export function resolveCoreVerdict(canonicalId: string, rules: PermissionRule[]): CoreVerdict {
	let verdict: CoreVerdict = "allow";
	for (const rule of rules) {
		if (!ruleMatchesId(ruleValueText(rule), canonicalId)) continue;
		if (rule.behavior === "deny") return "deny";
		if (rule.behavior === "ask") verdict = "ask";
	}
	return verdict;
}

export function createCoreRuleFamily(): RuleFamily {
	const family: RuleFamily = {
		id: "core-internal",
		match(toolName, input) {
			return canonicalizeCoreToolCall(toolName, input ?? {});
		},
		resolve(canonicalId, rules) {
			return resolveCoreVerdict(canonicalId, rules);
		},
		suggestAllowRule(canonicalId) {
			return canonicalId;
		},
		matchesRule(rule, canonicalId) {
			return ruleMatchesId(ruleValueText(rule), canonicalId);
		},
	};
	registerRuleFamily(family);
	return family;
}

export default function coreToolsExtension(): void {
	createCoreRuleFamily();
}
