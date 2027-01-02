import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { performance } from "node:perf_hooks"
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { bashCommandMatchesRuleContent, stripOutputRedirections } from "./bash-permission-match.ts"
import { isAutoApprovableBash, isSafeCommand } from "./bash-analysis.ts"
import { checkBashDenyHit, checkBashProtectedWrite, checkBashWriteTargets } from "./bash-path-check.ts"
import { matchWildcardPattern, matchShellRule, parsePermissionRule } from "./shell-rule-matching.ts"
import { pathMatchesRulePattern } from "./path-permission-match.ts"
import { matchAutoRules } from "./auto-rule-match.ts"
import { isDangerousBashPermission } from "./dangerous-permissions.ts"
import { permissionRuleValueFromString } from "./permission-rule-parser.ts"
import { setDiagSinkForTest } from "../../lib/diag.ts"
import type { PermissionRule } from "./permissions.ts"
import { canonicalizeMcpTool, createMcpRuleFamily, resolveMcpVerdict } from "./families/mcp/family.ts"
import { createWebRuleFamily } from "./families/web.ts"
import { clearRuleFamilies } from "./rule-families.ts"

const CWD = "/w"
const rule = (behavior: "allow" | "deny" | "ask", text: string): PermissionRule =>
	({ behavior, ruleValue: text, source: "global" }) as never
const denyRule = (text: string): PermissionRule =>
	({ source: "global", behavior: "deny", ruleValue: permissionRuleValueFromString(text) })

describe("A1: quote-aware stripOutputRedirections", () => {
	it("leaves redirection-looking text inside single and double quotes alone", () => {
		expect(stripOutputRedirections("echo 'a > b'")).toBe("echo 'a > b'")
		expect(stripOutputRedirections('echo "a > b"')).toBe('echo "a > b"')
		expect(stripOutputRedirections("echo 'a 2> b'")).toBe("echo 'a 2> b'")
		expect(stripOutputRedirections("awk '$1>0' f")).toBe("awk '$1>0' f")
	})
	it('a double-quoted \\" does not close the quote', () => {
		expect(stripOutputRedirections('echo "a\\"> b" > out.txt')).toBe('echo "a\\"> b"')
	})
	it("strips >, >>, N>, &>, &>> and N>&M outside quotes (glued and spaced)", () => {
		expect(stripOutputRedirections("git status > out.txt")).toBe("git status")
		expect(stripOutputRedirections("git status >out.txt")).toBe("git status")
		expect(stripOutputRedirections("git status >>out.txt")).toBe("git status")
		expect(stripOutputRedirections("git status 2>err.log")).toBe("git status")
		expect(stripOutputRedirections("git status 2>/dev/null")).toBe("git status")
		expect(stripOutputRedirections("git status &>all.log")).toBe("git status")
		expect(stripOutputRedirections("git status &>>all.log")).toBe("git status")
		expect(stripOutputRedirections("git status 2>&1")).toBe("git status")
		expect(stripOutputRedirections("git status >&2")).toBe("git status")
	})
	it("consumes a quoted target whole, spaces included", () => {
		expect(stripOutputRedirections('git status > "~/.ssh/authorized keys 2"')).toBe("git status")
		expect(stripOutputRedirections("git status > 'a b c'")).toBe("git status")
		expect(stripOutputRedirections('git status >"a b"')).toBe("git status")
	})
	it("never eats a closing ) or backtick of a substitution", () => {
		expect(stripOutputRedirections("echo $(rm -rf / >/dev/null)")).toBe("echo $(rm -rf /)")
		expect(stripOutputRedirections("echo `rm -rf / >/dev/null`")).toBe("echo `rm -rf /`")
		expect(stripOutputRedirections("echo $(rm -rf / > /tmp/x) && ls")).toBe("echo $(rm -rf /) && ls")
	})
	it("digits glued to a word are not an fd; a standalone digit is", () => {
		expect(stripOutputRedirections("echo a2>file")).toBe("echo a2")
		expect(stripOutputRedirections("echo 2>file")).toBe("echo")
	})
	it("an unquoted target ends at a separator and keeps the rest of the chain", () => {
		expect(stripOutputRedirections("cmd > a > b")).toBe("cmd")
		expect(stripOutputRedirections("cmd >file;ls")).toBe("cmd;ls")
		expect(stripOutputRedirections("cmd > file && ls")).toBe("cmd && ls")
	})
	it("deny sees the inner rm of echo \"$(rm -rf / >/dev/null)\" and backticks", () => {
		expect(bashCommandMatchesRuleContent('echo "$(rm -rf / >/dev/null)"', "rm:*", "deny")).toBe(true)
		expect(bashCommandMatchesRuleContent("echo `rm -rf / >/dev/null`", "rm:*", "deny")).toBe(true)
		expect(bashCommandMatchesRuleContent("echo $(rm -rf / >/dev/null)", "rm:*", "deny")).toBe(true)
	})
	it("exact rules match the raw command and its stripped form", () => {
		expect(bashCommandMatchesRuleContent("echo hi > x", "echo hi > x", "allow")).toBe(true)
		expect(bashCommandMatchesRuleContent("echo hi > x", "echo hi", "allow")).toBe(true)
		expect(bashCommandMatchesRuleContent("echo hi > x", "echo hi > x", "deny")).toBe(true)
		expect(bashCommandMatchesRuleContent("awk '$1>0' f", "awk '$1>0' f", "allow")).toBe(true)
		expect(bashCommandMatchesRuleContent("awk '$1>0' f", "awk '$1>0' f", "deny")).toBe(true)
	})
	it("the raw command is tried for exact rules only, never for prefix rules", () => {
		expect(bashCommandMatchesRuleContent("echo hi > x", "echo hi", "allow")).toBe(true)
		expect(bashCommandMatchesRuleContent("echo hi > x", "echo h", "allow")).toBe(false)
	})
})

describe("A2: hasNestedShellExecution single-quote closing", () => {
	it("a backslash does not keep a single quote open", () => {
		expect(isSafeCommand("echo 'a\\' $(python3 -c 'import os')")).toBe(false)
		expect(isSafeCommand("echo 'a\\' `python3 -c 'import os'`")).toBe(false)
		expect(isAutoApprovableBash("echo 'a\\' $(python3 -c 'import os')")).toBe(false)
	})
	it("a single quote inside double quotes stays literal", () => {
		expect(isSafeCommand('echo "it\'s"')).toBe(true)
	})
})

describe("A3: quote/escape handling in tokenizeSegment and maskQuotedSpans", () => {
	it('\\" inside double quotes does not hide a protected redirect target', () => {
		expect(checkBashProtectedWrite('echo "a\\"" > ~/.pi/agent/settings.json', CWD)).toMatchObject({ kind: "host-settings-file" })
		expect(checkBashProtectedWrite("echo 'a'\\''b' > ~/.pi/agent/settings.json", CWD)).toMatchObject({ kind: "host-settings-file" })
	})
	it("the same forms no longer hide a sensitive write target", () => {
		expect(checkBashWriteTargets('cat .env "a\\"" > ~/.ssh/authorized_keys', CWD)).toMatchObject({ path: "~/.ssh/authorized_keys", kind: "redirect" })
		expect(checkBashWriteTargets("cat .env 'a'\\''b' > ~/.ssh/authorized_keys", CWD)).toMatchObject({ path: "~/.ssh/authorized_keys", kind: "redirect" })
	})
	it("path deny rules are not bypassed by the same forms", () => {
		const rules = [denyRule("Edit(~/.ssh/**)"), denyRule("Read(.env)")]
		expect(checkBashDenyHit('cat .env "a\\"" > ~/.ssh/authorized_keys', CWD, rules)).not.toBeNull()
		expect(checkBashDenyHit("cat .env 'a'\\''b' > ~/.ssh/authorized_keys", CWD, rules)).not.toBeNull()
		expect(checkBashDenyHit("cat .env 'a'\\''b'", CWD, rules)).toMatchObject({ rule: "Read(.env)" })
	})
	it("an unterminated quote still hides the rest (bash would not run a redirect either)", () => {
		expect(checkBashProtectedWrite("echo 'a\\'' > ~/.pi/agent/settings.json", CWD)).toBeNull()
	})
})

describe("A4: allow-side env stripping is strict AND allowlisted; order is env then wrapper", () => {
	it("non-allowlisted env vars are never stripped on the allow side", () => {
		expect(bashCommandMatchesRuleContent("DOCKER_HOST=evil docker ps", "docker ps:*", "allow")).toBe(false)
		expect(bashCommandMatchesRuleContent("DOCKER_HOST=evil docker ps", "docker ps:*", "deny")).toBe(true)
	})
	it("a subscripted or expanded assignment is not stripped on the allow side", () => {
		expect(bashCommandMatchesRuleContent("NODE_ENV[$(id)]=1 ls", "ls:*", "allow")).toBe(false)
		expect(bashCommandMatchesRuleContent("NODE_ENV='a b' ls", "ls:*", "allow")).toBe(false)
	})
	it("the deny side keeps the wide env pattern", () => {
		expect(bashCommandMatchesRuleContent("NODE_ENV[$(id)]=1 rm -rf /", "rm:*", "deny")).toBe(true)
		expect(bashCommandMatchesRuleContent("FOO='a b' rm -rf /", "rm:*", "deny")).toBe(true)
	})
	it("allowlisted plain values strip; env then wrapper, never wrapper then env", () => {
		expect(bashCommandMatchesRuleContent("NODE_ENV=production ls", "ls:*", "allow")).toBe(true)
		expect(bashCommandMatchesRuleContent("NODE_ENV=prod timeout 5 ls", "ls:*", "allow")).toBe(true)
		expect(bashCommandMatchesRuleContent("timeout 5 NODE_ENV=prod ls", "ls:*", "allow")).toBe(false)
		expect(bashCommandMatchesRuleContent("nohup NODE_ENV=prod ls", "ls:*", "allow")).toBe(false)
		expect(bashCommandMatchesRuleContent("time NODE_ENV=prod ls", "ls:*", "allow")).toBe(false)
	})
})

describe("A5: recursive subcommand extraction and deny-side prefix stripping", () => {
	const rm = "rm:*"
	it("nested $(), double-quoted substitutions and process substitution", () => {
		expect(bashCommandMatchesRuleContent("echo $(echo $(rm -rf /))", rm, "deny")).toBe(true)
		expect(bashCommandMatchesRuleContent('echo "$(rm -rf /)"', rm, "deny")).toBe(true)
		expect(bashCommandMatchesRuleContent("echo \"`rm -rf /`\"", rm, "deny")).toBe(true)
		expect(bashCommandMatchesRuleContent("cat <(rm -rf /)", rm, "deny")).toBe(true)
		expect(bashCommandMatchesRuleContent("cat >(rm -rf /)", rm, "deny")).toBe(true)
		expect(bashCommandMatchesRuleContent("echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(rm -rf /)))))))))))))))", rm, "deny")).toBe(true)
	})
	it("single quotes are literal: nothing inside runs", () => {
		expect(bashCommandMatchesRuleContent("echo '$(rm -rf /)'", rm, "deny")).toBe(false)
		expect(bashCommandMatchesRuleContent("echo '$(rm -rf /)' $(rm -rf /)", rm, "deny")).toBe(true)
	})
	it("groups, negation, control-flow keywords and word-0 escapes", () => {
		for (const cmd of [
			"(rm -rf /)",
			"{ rm -rf /; }",
			"! rm -rf /",
			"if true; then rm -rf /; fi",
			"for i in a; do rm -rf /; done",
			"while true; do rm -rf /; done",
			"until false; do rm -rf /; done",
			"else rm -rf /",
			"\\rm -rf /",
			"command rm -rf /",
			"builtin rm -rf /",
			"if cd /x; then command \\rm -rf /; fi",
		]) {
			expect(bashCommandMatchesRuleContent(cmd, rm, "deny"), cmd).toBe(true)
		}
	})
	it("a prefix allow rule still refuses every one of those forms", () => {
		for (const cmd of ["(npm test)", "{ npm test; }", "! npm test", "then npm test", "\\npm test", "command npm test"]) {
			expect(bashCommandMatchesRuleContent(cmd, "npm test:*", "allow", { allowHardening: false }), cmd).toBe(false)
		}
	})
})

describe("A6: web and mcp rule families", () => {
	beforeEach(() => clearRuleFamilies())
	afterEach(() => clearRuleFamilies())

	it("web: a CC-cased or trailing-dot domain rule is honoured", () => {
		const family = createWebRuleFamily("/nonexistent-home")
		expect(family.resolve("github.com", [rule("deny", "WebFetch(domain:github.com)")])).toBe("deny")
		expect(family.resolve("github.com", [rule("deny", "webfetch(domain:GitHub.COM.)")])).toBe("deny")
		expect(family.resolve("api.github.com", [rule("ask", "WEBFETCH(domain:github.com)")])).toBe("ask")
		expect(family.resolve("github.com", [rule("deny", "WebFetch(domain:notgithub.com)")])).toBe("allow")
	})

	it("mcp: deny always wins; otherwise the higher tier, then ask over allow", () => {
		expect(resolveMcpVerdict("mcp_exa_search", [rule("deny", "mcp_*"), rule("allow", "mcp_exa_search")])).toBe("deny")
		expect(resolveMcpVerdict("mcp_exa_search", [rule("allow", "mcp_*"), rule("deny", "mcp_exa_*")])).toBe("deny")
		expect(resolveMcpVerdict("mcp_exa_search", [rule("allow", "mcp_exa_*"), rule("ask", "mcp_exa_search")])).toBe("ask")
		expect(resolveMcpVerdict("mcp_exa_search", [rule("ask", "mcp_exa_*"), rule("allow", "mcp_exa_search")])).toBe("allow")
		expect(resolveMcpVerdict("mcp_exa_search", [rule("allow", "mcp_exa_search"), rule("ask", "mcp_exa_search")])).toBe("ask")
		expect(resolveMcpVerdict("mcp_exa_search", [rule("ask", "mcp_*"), rule("allow", "mcp_exa_search")])).toBe("allow")
	})

	it("mcp: CC mcp__server__tool / mcp__server__* / mcp__server rules work", () => {
		expect(resolveMcpVerdict("mcp_exa_search", [rule("deny", "mcp__exa__search")])).toBe("deny")
		expect(resolveMcpVerdict("mcp_exa_search", [rule("deny", "mcp__exa__*")])).toBe("deny")
		expect(resolveMcpVerdict("mcp_exa_search", [rule("deny", "mcp__exa")])).toBe("deny")
		expect(resolveMcpVerdict("mcp_exa_search", [rule("deny", "mcp__exa"), rule("allow", "mcp_exa_search")])).toBe("deny")
		expect(resolveMcpVerdict("mcp_exa_search", [rule("deny", "mcp__other")])).toBe("ask")
		expect(resolveMcpVerdict("mcp_exa_search", [rule("deny", "mcp__exa__other")])).toBe("ask")
		expect(resolveMcpVerdict("mcp_exa_search", [rule("allow", "mcp__exa__*"), rule("deny", "mcp__exa__search")])).toBe("deny")
	})

	it("mcp: a legacy mcp_foo_* rule never reaches a tool of server foo_bar", () => {
		const family = createMcpRuleFamily()
		const id = family.match("mcp__foo_bar__tool", {})
		expect(id).toBe("mcp_foo_bar_tool")
		expect(family.resolve(id as string, [rule("allow", "mcp_foo_*")])).toBe("ask")
		expect(family.resolve(id as string, [rule("deny", "mcp_foo_*")])).toBe("ask")
		expect(family.resolve(id as string, [rule("allow", "mcp_foo_bar_*")])).toBe("allow")
		expect(family.resolve(id as string, [rule("allow", "mcp__foo_bar__*")])).toBe("allow")
		expect(family.resolve(id as string, [rule("deny", "mcp__foo__*")])).toBe("ask")
		expect(family.resolve(id as string, [rule("allow", "mcp_foo_bar_tool")])).toBe("allow")
	})

	it("mcp: canonicalize learns the server boundary; direct names with an underscore server work", () => {
		expect(canonicalizeMcpTool("mcp__foo_bar__tool", {})).toBe("mcp_foo_bar_tool")
		expect(canonicalizeMcpTool("mcp__a__b__c", {})).toBe("mcp_a_b__c")
		expect(canonicalizeMcpTool("foo_bar_tool", {}, new Set(["foo_bar"]))).toBe("mcp_foo_bar_tool")
	})
})

describe("A7: wildcard matcher without ReDoS; path glob hardening", () => {
	it("six wildcards over an 83+ char command finish well under 10ms (hit and miss)", () => {
		const pattern = "* * * * * * end"
		const command = `${"a ".repeat(40)}end`
		expect(command.length).toBeGreaterThanOrEqual(83)
		const started = performance.now()
		const hit = matchWildcardPattern(pattern, command)
		const miss = matchWildcardPattern(pattern, `${command}x`)
		const elapsed = performance.now() - started
		expect(hit).toBe(true)
		expect(miss).toBe(false)
		expect(elapsed).toBeLessThan(10)
	})
	it("wildcard semantics are unchanged", () => {
		expect(matchWildcardPattern("* install", "npm install")).toBe(true)
		expect(matchWildcardPattern("*install", "npm install")).toBe(true)
		expect(matchWildcardPattern("npm run *", "npm run")).toBe(true)
		expect(matchWildcardPattern("npm run *", "npm run test")).toBe(true)
		expect(matchWildcardPattern("npm run *", "npm runx")).toBe(false)
		expect(matchWildcardPattern("git * status", "git status")).toBe(false)
		expect(matchWildcardPattern("git * status", "git a b status")).toBe(true)
		expect(matchWildcardPattern("\\*", "*")).toBe(true)
		expect(matchWildcardPattern("\\*", "x")).toBe(false)
		expect(matchWildcardPattern("a\\\\b", "a\\b")).toBe(true)
		expect(matchWildcardPattern("*", "a\nb")).toBe(true)
		expect(matchWildcardPattern("npm RUN *", "npm run test")).toBe(false)
		expect(matchWildcardPattern("npm RUN *", "npm run test", true)).toBe(true)
	})
	it("matchShellRule has no allowCompound parameter", () => {
		expect(matchShellRule(parsePermissionRule("git:*"), "git status", "prefix")).toBe(true)
		expect(matchShellRule(parsePermissionRule("git:*"), "github", "prefix")).toBe(false)
	})
	it("/**/ matches zero directories; ** at the end crosses separators; runs of stars merge", () => {
		expect(pathMatchesRulePattern("/a/b", "/a/**/b", CWD)).toBe(true)
		expect(pathMatchesRulePattern("/a/x/y/b", "/a/**/b", CWD)).toBe(true)
		expect(pathMatchesRulePattern("/a/b", "/a/***/b", CWD)).toBe(true)
		expect(pathMatchesRulePattern("a\nb", "**", CWD)).toBe(true)
		expect(pathMatchesRulePattern("./a/.env.local", "./**/.env.*", CWD)).toBe(true)
		expect(pathMatchesRulePattern("./a/.env.local", "./.env.*", CWD)).toBe(false)
	})
	it("**/.env hits the cwd root .env (the CC-equivalent any-depth form)", () => {
		expect(pathMatchesRulePattern(".env", "**/.env", CWD)).toBe(true)
		expect(pathMatchesRulePattern("src/.env", "**/.env", CWD)).toBe(true)
		expect(pathMatchesRulePattern("src/x/.env", "**/.env", CWD)).toBe(true)
		expect(pathMatchesRulePattern(".env.local", "**/.env", CWD)).toBe(false)
	})
	it("a symlinked target matches through its real path", () => {
		const root = mkdtempSync(join(tmpdir(), "a7-real-"))
		try {
			mkdirSync(join(root, "real"))
			symlinkSync(join(root, "real"), join(root, "link"))
			// macOS tmp lives behind a /var -> /private/var link, so the rule is written on the real spelling
			const realRoot = realpathSync(root)
			expect(pathMatchesRulePattern(join(root, "link", "x.txt"), `${realRoot}/real/**`, CWD)).toBe(true)
			expect(pathMatchesRulePattern(join(root, "link", "new", "x.txt"), `${realRoot}/real/**`, CWD)).toBe(true)
			expect(pathMatchesRulePattern(join(root, "real", "x.txt"), `${realRoot}/link/**`, CWD)).toBe(false)
			expect(pathMatchesRulePattern(join(root, "elsewhere", "x.txt"), `${realRoot}/real/**`, CWD)).toBe(false)
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})
})

describe("A8: sed/find/exclude, auto-rule allow, dangerous rules, parser trim", () => {
	it("sed -n with any w command or an in-place flag is not safe", () => {
		for (const cmd of [
			"sed -n 'w tmp.txt' f",
			"sed -n '1w ../x' f",
			"sed -n 's/a/b/w out' f",
			"sed -n -i 's/a/b/' f",
			"sed -n --in-place 's/a/b/' f",
			"sed -ni",
			"sed -n -i.bak 's/a/b/' f",
			"sed -n -e 's/a/b/' -i f",
		]) {
			expect(isSafeCommand(cmd), cmd).toBe(false)
			expect(isAutoApprovableBash(cmd), cmd).toBe(false)
		}
		expect(isSafeCommand("sed -n '1,5p' file.txt")).toBe(true)
		expect(isSafeCommand("sed -n 's/a/b/gp' file.txt")).toBe(true)
		expect(isSafeCommand("sed -n -e 's/a/b/' -e 's/c/d/' f")).toBe(true)
		expect(isSafeCommand("sed -n -E 's/a(b)?/x/' f")).toBe(true)
		expect(isSafeCommand("sed -n 's/word x/y/' f")).toBe(true)
	})
	it("find write actions are destructive", () => {
		for (const flag of ["-ok", "-okdir", "-fprint", "-fprint0", "-fprintf", "-fls"]) {
			expect(isSafeCommand(`find . ${flag} /tmp/x`), flag).toBe(false)
		}
		expect(isSafeCommand("find . -type f")).toBe(true)
	})
	it("auto-approvable excludes are case-insensitive", () => {
		expect(isAutoApprovableBash("make --FORCE")).toBe(false)
		expect(isAutoApprovableBash("cp --FORCE a b")).toBe(false)
		expect(isAutoApprovableBash("make")).toBe(true)
	})
	it("auto-rule allow: exact or trailing * at a word boundary, never substring, never a bare *", () => {
		expect(matchAutoRules("npm test", ["npm test"], []).allowMatched).toBe(true)
		expect(matchAutoRules("npm test -- --fg", ["npm test"], []).allowMatched).toBe(false)
		expect(matchAutoRules("npm test -- --fg", ["npm test*"], []).allowMatched).toBe(true)
		expect(matchAutoRules("npm testx", ["npm test*"], []).allowMatched).toBe(false)
		expect(matchAutoRules("npm test:x", ["npm test*"], []).allowMatched).toBe(true)
		expect(matchAutoRules("rm -rf /", ["rm -rf"], []).allowMatched).toBe(false)
		expect(matchAutoRules("anything at all", ["*"], []).allowMatched).toBe(false)
		expect(matchAutoRules("git status -sb", ["git status*"], []).allowMatched).toBe(true)
	})
	it("auto-rule soft_deny keeps substring semantics", () => {
		expect(matchAutoRules("rm -rf /", [], ["rm -rf"]).softDenyMatched).toBe(true)
		expect(matchAutoRules("git reset --hard", [], ["git reset"]).softDenyMatched).toBe(true)
	})
	it("Bash(**) and wrapper rules are dangerous", () => {
		for (const content of ["**", "***", "timeout:*", "nohup *", "nice:*", "time:*", "stdbuf:*"]) {
			expect(isDangerousBashPermission("Bash", content), content).toBe(true)
		}
		expect(isDangerousBashPermission("Bash", "npm run test *")).toBe(false)
	})
	it("the rule parser trims and warns once about surrounding whitespace", () => {
		const lines: string[] = []
		const previous = setDiagSinkForTest((level, message) => lines.push(`${level}:${message}`))
		try {
			expect(permissionRuleValueFromString(" Bash(npm run test) ")).toEqual({ toolName: "Bash", ruleContent: "npm run test" })
			permissionRuleValueFromString(" Bash(npm run test) ")
			permissionRuleValueFromString("Read")
			expect(lines.filter((l) => l.startsWith("warn:"))).toHaveLength(1)
			expect(lines[0]).toContain("Bash(npm run test)")
		} finally {
			setDiagSinkForTest(previous)
		}
	})
})

describe("B1: the fallback adapter is pushed only when a snapshot was actually published", () => {
	it("refreshWorkingMessage calls onSnapshot only on a real publish", async () => {
		const { createStatsPresenter } = await import("./stats-presenter.ts")
		const { FakeHost } = await import("../../test/contracts/fake-host.ts")
		const { resetCoreBusForTests } = await import("../bus.ts")
		resetCoreBusForTests()
		const onSnapshot = vi.fn()
		let publishResult = false
		const presenter = createStatsPresenter({
			getFallbackAdapter: () => ({ onSnapshot }) as never,
			publishCapability: () => publishResult,
		})
		const ctx = new FakeHost().makeCtx({ cwd: CWD, ui: true }) as never
		presenter.refreshWorkingMessage(ctx)
		presenter.refreshWorkingMessage(ctx)
		expect(onSnapshot).not.toHaveBeenCalled()
		publishResult = true
		presenter.refreshWorkingMessage(ctx)
		expect(onSnapshot).toHaveBeenCalledTimes(1)
		publishResult = false
		presenter.refreshWorkingMessage(ctx)
		expect(onSnapshot).toHaveBeenCalledTimes(1)
		resetCoreBusForTests()
	})
})
