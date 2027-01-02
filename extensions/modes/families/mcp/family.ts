import { canonicalizeMcpShape, firstSegmentServerOf, mcpRuleScope, serverOfCanonicalId } from "../../../../lib/mcp-shape.js";
import { ruleValueText } from "../../../../lib/rule-text.js";
import type { PermissionRule } from "../../permissions.ts";
import { registerRuleFamily, type RuleFamily } from "../../rule-families.ts";

export { directKnownServersFromEnv } from "../../../../lib/mcp-shape.js";

export function canonicalizeMcpTool(
	toolName: string,
	input: Record<string, unknown>,
	knownServers: ReadonlySet<string> = new Set(),
): string | null {
	return canonicalizeMcpShape(toolName, input, knownServers);
}

type McpVerdict = "deny" | "allow" | "ask";

// 3 exact tool, 2 server-wide, 1 every server, 0 no match.
function matchTier(ruleText: string, canonicalId: string): number {
	if (ruleText === canonicalId) return 3;
	const idServer = (serverOfCanonicalId(canonicalId) ?? firstSegmentServerOf(canonicalId)).toLowerCase();
	const scope = mcpRuleScope(ruleText, idServer);
	if (!scope) return 0;
	if (scope.server === "*") return 1;
	if (scope.server !== idServer) return 0;
	if (scope.tool === "*") return 2;
	const idTool = canonicalId.slice("mcp_".length + idServer.length + 1);
	return scope.tool === idTool ? 3 : 0;
}

export function mcpRuleMentionsId(ruleText: string, canonicalId: string): boolean {
	return matchTier(ruleText, canonicalId) > 0;
}

function ruleMentions(rule: PermissionRule, canonicalId: string): boolean {
	return mcpRuleMentionsId(ruleValueText(rule), canonicalId);
}

// Any deny wins outright; without one the most specific rule decides, and
// at equal specificity ask outranks allow.
export function resolveMcpVerdict(canonicalId: string, rules: PermissionRule[]): McpVerdict {
	let denied = false;
	let best: { tier: number; behavior: McpVerdict } | null = null;
	for (const rule of rules) {
		if (rule.behavior !== "deny" && rule.behavior !== "ask" && rule.behavior !== "allow") continue;
		const tier = matchTier(ruleValueText(rule), canonicalId);
		if (tier === 0) continue;
		if (rule.behavior === "deny") {
			denied = true;
			continue;
		}
		if (!best || tier > best.tier || (tier === best.tier && rule.behavior === "ask")) {
			best = { tier, behavior: rule.behavior };
		}
	}
	if (denied) return "deny";
	return best?.behavior ?? "ask";
}

export function createMcpRuleFamily(options?: { knownServers?: string[] }): RuleFamily {
	const knownServers = new Set((options?.knownServers ?? []).map((s) => s.toLowerCase()));
	const family: RuleFamily = {
		id: "mcp",
		match(toolName, input) {
			return canonicalizeMcpTool(toolName, input ?? {}, knownServers);
		},
		resolve(canonicalId, rules) {
			return resolveMcpVerdict(canonicalId, rules);
		},
		suggestAllowRule(canonicalId) {
			const server = serverOfCanonicalId(canonicalId) ?? firstSegmentServerOf(canonicalId);
			return server && canonicalId !== `mcp_${server}` ? `mcp_${server}_*` : canonicalId;
		},
		matchesRule(rule, canonicalId) {
			return ruleMentions(rule, canonicalId);
		},
	};
	registerRuleFamily(family);
	return family;
}
