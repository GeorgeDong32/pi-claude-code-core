import { describe, expect, it } from "vitest"
import { pathMatchesRulePattern } from "./path-permission-match.ts"
import { evaluateToolPermission, type PermissionRule } from "./permissions.ts"
import { permissionRuleValueFromString } from "./permission-rule-parser.ts"

describe("path-permission-match", () => {
	const cwd = "/home/user/project"

	it("matches exact relative path", () => {
		expect(pathMatchesRulePattern(".env", "./.env", cwd)).toBe(true)
	})

	it("matches glob patterns", () => {
		expect(pathMatchesRulePattern(".git/config", "./.git/**", cwd)).toBe(
			true,
		)
	})

	it("matches home path pattern", () => {
		expect(pathMatchesRulePattern("~/.zshrc", "~/.zshrc", cwd)).toBe(true)
	})
})

describe("BH-S1: single-star glob semantics", () => {
	const cwd = "/home/user/project"

	it("deny/ask/allow kinds route through the same matcher (kind wiring)", () => {
		const rules: PermissionRule[] = [
			{ source: "global", behavior: "deny", ruleValue: permissionRuleValueFromString("Read(./.env.*)") },
			{ source: "global", behavior: "ask", ruleValue: permissionRuleValueFromString("Read(./secrets.*)") },
			{ source: "global", behavior: "allow", ruleValue: permissionRuleValueFromString("Read(./logs/*.txt)") },
		]
		expect(evaluateToolPermission("read", { path: "./.env.local" }, cwd, rules)).toMatchObject({ behavior: "deny" })
		expect(evaluateToolPermission("read", { path: "./secrets.key" }, cwd, rules)).toMatchObject({ behavior: "ask" })
		expect(evaluateToolPermission("read", { path: "./logs/build.txt" }, cwd, rules)).toMatchObject({ behavior: "allow" })
		expect(evaluateToolPermission("read", { path: "./a/.env.local" }, cwd, rules)).toMatchObject({ behavior: "passthrough" })
	})

	it("single * matches within one segment, not across directories", () => {
		expect(pathMatchesRulePattern("./.env.local", "./.env.*", cwd)).toBe(true)
		expect(pathMatchesRulePattern("./a/.env.local", "./.env.*", cwd)).toBe(false)
		expect(pathMatchesRulePattern("./a/.env.local", "./**/.env.*", cwd)).toBe(true)
		expect(pathMatchesRulePattern("~/.ssh/id_rsa", "~/.ssh/*", cwd)).toBe(true)
		expect(pathMatchesRulePattern("~/.ssh/sub/id_rsa", "~/.ssh/*", cwd)).toBe(false)
	})

	it("other regex metacharacters in literals stay escaped", () => {
		expect(pathMatchesRulePattern("./envXlocal", "./.env.*", cwd)).toBe(false)
		expect(pathMatchesRulePattern("./a(1).txt", "./a(1).txt", cwd)).toBe(true)
		expect(pathMatchesRulePattern("./a1.txt", "./a(1).txt", cwd)).toBe(false)
		expect(pathMatchesRulePattern("./x+[1].md", "./x+[1].md", cwd)).toBe(true)
	})

	it("existing ** semantics unchanged (regression guard)", () => {
		expect(pathMatchesRulePattern(".git/config", "./.git/**", cwd)).toBe(true)
		expect(pathMatchesRulePattern(".git/hooks/pre-commit", "./.git/**", cwd)).toBe(true)
		expect(pathMatchesRulePattern(".gitconfig", "./.git/**", cwd)).toBe(false)
	})
})

describe("pathMatchesRulePattern on win32 (explicit platform)", () => {
	const cwd = "C:\\Work\\Repo";

	it("folds case and separators for literal rules", () => {
		expect(pathMatchesRulePattern("c:\\work\\repo\\.ENV", "./.env", cwd, cwd, "win32")).toBe(true);
		expect(pathMatchesRulePattern("C:/Work/Repo/src/a.ts", "./src", cwd, cwd, "win32")).toBe(true);
		expect(pathMatchesRulePattern("c:\\work\\repo\\.env.local", "./.env", cwd, cwd, "win32")).toBe(false);
		expect(pathMatchesRulePattern("c:\\work\\repo-evil\\.env", "./.env", cwd, cwd, "win32")).toBe(false);
	});

	it("globs are case-insensitive on win32 and stay case-sensitive on posix", () => {
		expect(pathMatchesRulePattern("c:\\work\\repo\\SRC\\Deep\\a.ts", "./src/**", cwd, cwd, "win32")).toBe(true);
		expect(pathMatchesRulePattern("/work/repo/SRC/a.ts", "./src/**", "/work/repo", "/work/repo", "linux")).toBe(false);
		expect(pathMatchesRulePattern("/work/repo/src/a.ts", "./src/**", "/work/repo", "/work/repo", "linux")).toBe(true);
	});

	it("home-relative rules accept ~\\ on win32", () => {
		process.env.HOME = "C:\\Users\\Alice";
		try {
			expect(pathMatchesRulePattern("c:\\users\\alice\\.ssh\\id_rsa", "~/.ssh/**", cwd, cwd, "win32")).toBe(true);
			expect(pathMatchesRulePattern("c:\\users\\alice\\.ssh\\id_rsa", "~\\.ssh\\**", cwd, cwd, "win32")).toBe(true);
		} finally {
			delete process.env.HOME;
		}
	});
});
