import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { BUILTIN_PREAPPROVED, createWebRuleFamily, extractHost } from "./web.ts";
import { clearRuleFamilies, type RuleFamily } from "../rule-families.ts";
import type { PermissionRule } from "../permissions.ts";

const rule = (behavior: "allow" | "deny" | "ask", text: string): PermissionRule =>
	({ behavior, ruleValue: text, source: "global" }) as never;

const family: RuleFamily = createWebRuleFamily("/nonexistent-home");
afterAll(() => clearRuleFamilies());

function verdict(url: string, rules: PermissionRule[] = []): "allow" | "deny" | "ask" {
	const id = family.match("mcp_exa_crawl", { url });
	expect(id, `the web family must claim a url-carrying call: ${url}`).not.toBeNull();
	return family.resolve(id as string, rules);
}

describe("BH-S2: userinfo URLs are parsed, never preapproved", () => {
	it("https://github.com@evil.example/ extracts the REAL host evil.example", () => {
		expect(extractHost({ url: "https://github.com@evil.example/" })).toBe("evil.example");
	});

	it("https://github.com@evil.example/ → ask on the builtin list (was: preallowed github.com)", () => {
		expect(verdict("https://github.com@evil.example/")).toBe("ask");
	});

	it("a deny rule for the real host blocks a userinfo URL pointing elsewhere", () => {
		expect(verdict("https://github.com@evil.example/", [rule("deny", "webfetch(domain:evil.example)")])).toBe("deny");
	});

	it("an explicit domain-allow rule still grants a userinfo URL (rules match the real host)", () => {
		expect(verdict("https://user@evil.example/", [rule("allow", "webfetch(domain:evil.example)")])).toBe("allow");
		expect(verdict("http://127.0.0.1:8080/x", [rule("allow", "webfetch(domain:127.0.0.1)")])).toBe("allow");
	});

	it("an explicit domain-deny rule blocks an IP-literal URL", () => {
		expect(verdict("http://127.0.0.1:8080/x", [rule("deny", "webfetch(domain:127.0.0.1)")])).toBe("deny");
	});

	it("userinfo URL to a PREAPPROVED host asks (user@github.com must not ride the list)", () => {
		expect(verdict("https://user@github.com/")).toBe("ask");
		expect(extractHost({ url: "https://user@github.com/" })).toBe("github.com");
	});

	it("user:pass@ is userinfo too", () => {
		expect(verdict("https://user:pass@github.com/")).toBe("ask");
	});
});

describe("BH-S2: hostname normalization", () => {
	it("https://GitHub.com./x resolves to github.com (trailing dot stripped, case-folded)", () => {
		expect(extractHost({ url: "https://GitHub.com./x" })).toBe("github.com");
		expect(verdict("https://GitHub.com./x")).toBe("allow");
	});

	it("HTTPS://GitHub.COM/ → github.com", () => {
		expect(extractHost({ url: "HTTPS://GitHub.COM/" })).toBe("github.com");
	});
});

describe("BH-S2: IP literals are hosts", () => {
	it("http://127.0.0.1:8080 has host 127.0.0.1 (was: unclaimed)", () => {
		expect(extractHost({ url: "http://127.0.0.1:8080/x" })).toBe("127.0.0.1");
		expect(family.match("mcp_exa_crawl", { url: "http://127.0.0.1:8080/x" })).toBe("127.0.0.1");
	});

	it("domain: rules match an IP literal host normally", () => {
		expect(verdict("http://127.0.0.1:8080/x", [rule("deny", "webfetch(domain:127.0.0.1)")])).toBe("deny");
	});

	it("the preapproved list never matches an IP — even when a user override lists it", () => {
		const home = mkdtempSync(join(tmpdir(), "bh-s2-ip-"));
		try {
			mkdirSync(join(home, ".pi", "agent"), { recursive: true });
			writeFileSync(join(home, ".pi", "agent", "pi-core-web.json"), JSON.stringify({ preapprovedDomains: ["127.0.0.1"] }));
			const custom = createWebRuleFamily(home);
			const id = custom.match("mcp_exa_crawl", { url: "http://127.0.0.1:8080/x" });
			expect(id).toBe("127.0.0.1");
			expect(custom.resolve(id as string, [])).toBe("ask");
		} finally {
			rmSync(home, { recursive: true, force: true });
		}
	});
});

describe("BH-S2: fail-closed parsing", () => {
	it("an unparsable (schemeless) url field asks instead of riding the preapproved list", () => {
		expect(verdict("github.com/docs")).toBe("ask");
	});

	it("an empty url field is a parse failure → claimed and ask (fail-closed), not passthrough", () => {
		const id = family.match("mcp_exa_crawl", { url: "" });
		expect(id).not.toBeNull();
		expect(family.resolve(id as string, [])).toBe("ask");
	});

	it("a path can never make a host preapproved (evil.example/github.com is not github.com)", () => {
		expect(extractHost({ url: "https://evil.example/github.com" })).toBe("evil.example");
		expect(verdict("https://evil.example/github.com")).toBe("ask");
	});

	it("a free-text query is still unclaimed (a search term is not a fetch target)", () => {
		expect(extractHost({ query: "example.com/docs" })).toBeNull();
		expect(family.match("mcp_exa_search", { query: "github.com" })).toBeNull();
	});

	it("the builtin list still allows its plain domains and subdomains", () => {
		expect(verdict("https://developer.mozilla.org/")).toBe("allow");
		expect(verdict("https://docs.github.com/")).toBe("allow");
		expect(BUILTIN_PREAPPROVED.includes("github.com")).toBe(true);
	});
});

describe("BH-S2: rule grammar over marked ids", () => {
	it("deny display works through the userinfo marker (matchesRule strips it)", () => {
		expect(family.matchesRule(rule("deny", "webfetch(domain:evil.example)"), "@evil.example")).toBe(true);
		expect(family.matchesRule(rule("deny", "webfetch(domain:other.example)"), "@evil.example")).toBe(false);
	});

	it("suggestAllowRule strips the userinfo marker (suggest the real host's rule)", () => {
		expect(family.suggestAllowRule("@evil.example")).toBe("webfetch(domain:evil.example)");
	});
});
