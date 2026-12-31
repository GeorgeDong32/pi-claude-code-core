import { afterEach, describe, expect, it } from "vitest";
import * as fc from "fast-check";

import { canonicalizeMcpShape } from "../../lib/mcp-shape.ts";
import { ruleValueText } from "../../lib/rule-text.ts";
import { evaluateToolPermission, type PermissionRule } from "../../extensions/modes/permissions.ts";
import { permissionRuleValueFromString } from "../../extensions/modes/permission-rule-parser.ts";
import { createMcpRuleFamily } from "../../extensions/modes/families/mcp/family.ts";
import { createWebRuleFamily } from "../../extensions/modes/families/web.ts";
import { clearRuleFamilies, matchFamily } from "../../extensions/modes/rule-families.ts";

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const rule = (behavior: "allow" | "deny" | "ask", ruleValue: string, source: "global" | "project" = "global"): PermissionRule =>
	({ behavior, ruleValue: permissionRuleValueFromString(ruleValue), source }) as PermissionRule;

const toolName = fc.oneof(
	fc.constantFrom("mcp__exa__search", "mcp_exa_search", "mcp", "webfetch", "read", "bash", "mcp_x", "mcp__a__b__c"),
	fc.string({ maxLength: 24 }).filter((s) => s.length > 0 && !s.includes(" ")),
);
const inputArb = fc.option(fc.record({ tool: fc.constantFrom("webfetch", "search", "exa_search") }), { nil: undefined });
const servers = fc.array(fc.constantFrom("exa", "github", "webfetch"), { maxLength: 3 }).map((list) => new Set(list));

afterEach(() => clearRuleFamilies());

describe("mcp shape properties", () => {
	it("canonicalizeMcpShape reaches a fixed point by its second application", () => {
		fc.assert(
			fc.property(toolName, inputArb, servers, (name, input, knownServers) => {
				const canon = canonicalizeMcpShape(name, input ?? {}, knownServers);
				if (canon === null) return;
				expect(canon).toMatch(/^mcp_/);
				expect(canon).not.toMatch(LONE_SURROGATE);
				const canon2 = canonicalizeMcpShape(canon, {}, knownServers);
				if (canon2 === null) return;
				expect(canonicalizeMcpShape(canon2, {}, knownServers)).toBe(canon2);
			}),
			{ numRuns: 400, seed: 20270101 },
		);
	});

	it("single-level native mcp names collapse to mcp_server_tool", () => {
		const part = fc.tuple(
			fc.array(fc.constantFrom("a", "B", "7", "-", "_"), { minLength: 1, maxLength: 8 }),
			fc.array(fc.constantFrom("c", "D", "9", "-"), { minLength: 1, maxLength: 8 }),
		).map(([s, t]) => ({ server: s.join(""), tool: t.join("") })).filter(({ server }) => server.length > 0 && !server.startsWith("_") && !server.endsWith("_") && !server.includes("__"));
		fc.assert(
			fc.property(part, ({ server, tool }) => {
				expect(canonicalizeMcpShape(`mcp__${server}__${tool}`, {}, new Set())).toBe(`mcp_${server}_${tool}`);
				expect(canonicalizeMcpShape(`mcp_${server}_${tool}`, {}, new Set())).toBe(`mcp_${server}_${tool}`);
			}),
			{ numRuns: 200, seed: 20270101 },
		);
	});

	it("the input.tool proxy target overrides only the mcp tool name", () => {
		const proxyTargets = ["webfetch", "search", "exa_search"] as const;
		fc.assert(
			fc.property(fc.constantFrom(...proxyTargets), toolName, (proxyTarget, name) => {
				for (const knownServers of [new Set<string>(), new Set(["exa"])]) {
					const withProxy = canonicalizeMcpShape(name, { tool: proxyTarget }, knownServers);
					const withoutProxy = canonicalizeMcpShape(name, {}, knownServers);
					if (name === "mcp") expect(withProxy).toBe(canonicalizeMcpShape(proxyTarget, {}, knownServers));
					else expect(withProxy).toBe(withoutProxy);
				}
			}),
			{ numRuns: 200, seed: 20270101 },
		);
	});

	it("web is registered before mcp and claims URL-carrying mcp calls first", () => {
		const web = createWebRuleFamily("/nonexistent-home");
		const mcp = createMcpRuleFamily({ knownServers: ["exa"] });
		const hosts = fc.constantFrom("example.com", "docs.python.org", "GitHub.com.", "sub.evil.example", "127.0.0.1", "xn--80ak6aa92e.test");
		fc.assert(
			fc.property(hosts, fc.constantFrom("http", "https"), (host, scheme) => {
				const input = { url: `${scheme}://${host}/search?q=漢`, tool: "search" };
				const claimed: ReturnType<typeof matchFamily> = matchFamily("mcp__exa__search", input);
				expect(claimed, "the first registered family (web) must claim URL-carrying calls").not.toBeNull();
				expect(claimed!.family.id).toBe("web");
				expect(mcp.match("mcp__exa__search", input)).toMatch(/^mcp_exa_/);
				expect(web.match("mcp__exa__search", input)).not.toBeNull();
			}),
			{ numRuns: 100, seed: 20270101 },
		);
	});

	it("mcp resolve is order-independent and an exact deny always wins", () => {
		const candidates = [
			rule("deny", "mcp_exa_search", "project"),
			rule("ask", "mcp_exa_*"),
			rule("allow", "mcp_*"),
			rule("allow", "mcp_exa_search", "project"),
			rule("ask", "mcp_exa_crawl"),
		];
		fc.assert(
			fc.property(fc.shuffledSubarray(candidates, { minLength: 1, maxLength: candidates.length }), fc.constantFrom("mcp_exa_search", "mcp_exa_unknown"), (rules, canonicalId) => {
				const family = createMcpRuleFamily({ knownServers: ["exa"] });
				const verdict = family.resolve(canonicalId, rules);
				for (const order of permutations(rules)) {
					expect(family.resolve(canonicalId, order)).toBe(verdict);
				}
				const exactDeny = rules.find((r) => r.behavior === "deny" && ruleValueText(r) === canonicalId);
				if (exactDeny !== undefined) expect(verdict).toBe("deny");
			}),
			{ numRuns: 300, seed: 20270101 },
		);
	});
});

describe("CC tool deny precedence properties", () => {
	const bashDeny = rule("deny", "Bash(rm:*)", "project");
	const bashAsk = rule("ask", "Bash(rm:*)");
	const bashAllow = rule("allow", "Bash(rm:*)");
	const pathDeny = rule("deny", "Read(.env)", "project");
	const pathAllow = rule("allow", "Read(**)");
	const pathAsk = rule("ask", "Read(.env)");

	it("a matching deny rule beats ask/allow for the same call, in any order", () => {
		const callArb = fc.oneof(
			fc.constant({ toolName: "bash", input: { command: "rm -rf /tmp/x" }, denier: bashDeny, others: [bashAsk, bashAllow] } as const),
			fc.constant({ toolName: "read", input: { path: "/proj/.env" }, denier: pathDeny, others: [pathAsk, pathAllow] } as const),
		);
		fc.assert(
			fc.property(callArb, fc.constantFrom(true, false), (call, reversed) => {
				const rules = reversed ? [call.denier, ...call.others] : [...call.others, call.denier];
				const verdict = evaluateToolPermission(call.toolName, call.input, "/proj", rules);
				expect(verdict.behavior).toBe("deny");
				for (const order of permutations(rules)) {
					expect(evaluateToolPermission(call.toolName, call.input, "/proj", order).behavior).toBe("deny");
				}
			}),
			{ numRuns: 50, seed: 20270101 },
		);
	});

	it("without a matching deny rule the verdict is never deny", () => {
		const innocents = [
			{ toolName: "read", input: { path: "/proj/notes.md" } },
			{ toolName: "bash", input: { command: "cat notes.md" } },
			{ toolName: "edit", input: { path: "/proj/notes.md" } },
			{ toolName: "write", input: { path: "/proj/out.txt" } },
		] as const;
		fc.assert(
			fc.property(fc.constantFrom(...innocents), (call) => {
				const verdict = evaluateToolPermission(call.toolName, call.input, "/proj", [bashDeny, pathDeny]);
				expect(verdict.behavior).not.toBe("deny");
			}),
			{ numRuns: 50, seed: 20270101 },
		);
	});
});

function permutations<T>(items: T[]): T[][] {
	if (items.length <= 1) return [items];
	const out: T[][] = [];
	for (let i = 0; i < items.length; i++) {
		for (const rest of permutations([...items.slice(0, i), ...items.slice(i + 1)])) out.push([items[i]!, ...rest]);
	}
	return out;
}
