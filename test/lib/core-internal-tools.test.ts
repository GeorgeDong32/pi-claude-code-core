import { describe, expect, it } from "vitest";
import {
	CORE_DECLARED_TOOL_NAMES,
	CORE_INTERNAL_TOOL_NAMES,
	CORE_ONLY_CODEMODE_ID,
	canonicalCoreToolId,
	canonicalizeCoreToolCall,
	isCoreOnlyCodemodeScript,
} from "../../lib/core-internal-tools.ts";

describe("core-internal tool names", () => {
	it("covers the goal lifecycle, recall, review and task-listing tools; excludes the plan and override ones", () => {
		for (const name of ["get_goal", "propose_goal_draft", "update_goal", "pause_goal", "abort_goal", "apply_goal_tweak", "goal_question", "goal_questionnaire", "session_recall", "obs_recall", "pi_review_report", "TaskList"]) {
			expect(CORE_INTERNAL_TOOL_NAMES.has(name), name).toBe(true);
		}
		for (const name of ["plan_ready", "bash", "write", "codemode"]) {
			expect(CORE_INTERNAL_TOOL_NAMES.has(name), name).toBe(false);
		}
		expect(canonicalCoreToolId("update_goal")).toBe("Core(update_goal)");
		expect(canonicalCoreToolId("bash")).toBeNull();
	});
});

describe("core declared tool names", () => {
	it("is every tool core registers: the internal set plus the plan and resident bg tools", () => {
		for (const name of CORE_INTERNAL_TOOL_NAMES) expect(CORE_DECLARED_TOOL_NAMES.has(name)).toBe(true);
		for (const name of ["plan_ready", "TaskOutput", "TaskStop"]) {
			expect(CORE_DECLARED_TOOL_NAMES.has(name)).toBe(true);
		}
		expect(CORE_DECLARED_TOOL_NAMES.has("create_goal")).toBe(false);
		expect(CORE_DECLARED_TOOL_NAMES.has("bash")).toBe(false);
		expect(CORE_DECLARED_TOOL_NAMES.has("contact_supervisor")).toBe(false);
	});
});

describe("isCoreOnlyCodemodeScript", () => {
	it("accepts scripts that only name allowlisted tools", () => {
		const good = [
			'await tools.update_goal({ status: "complete", completionSummary: "done" })',
			'const g = await tools.get_goal({});\nif (g) await tools.pause_goal({ reason: "blocked" });',
			// Prose and escapes inside string literals are argument text, not code.
			'// runs bash later\nawait tools.abort_goal({ reason: "npm test via bash is fine" })',
			'await tools.abort_goal({ reason: "uses tools.bash, this, import and \\u0041 in a string" })',
			'await tools.update_goal({ completionSummary: "[C1] done\\n[C2] this covers tools and models" })',
			'return await tools.propose_goal_draft({ objective: "=== Goal ===\\nObjective: ship this\\nSuccess criteria: tests pass" })',
			'return await tools.pi_review_report({ runId: "r1", workflowReturn: { reviewers: [{ notes: "line\\nbreak \\"quoted\\" C:\\\\tmp \\/ ok" }] } })',
			"const note = `tools.bash is ${ \"this \" + 'import' } text`; return await tools.update_goal({ status: \"complete\", completionSummary: note })",
			'const a = `x ${ `inner ${ "tools" }` } y`; return await tools.get_goal({})',
			'return /* tools.bash this */ await tools.get_goal({}) // image({ prompt: "x" })',
			'const re = /\\d+[/"]/; return re.test((await tools.get_goal({})) ? "1" : "x")',
			'const half = a / b / 2; return await tools.get_goal({})',
			'const ratio = a\n  / b; return await tools.get_goal({})',
			'typeof /x/.test("x"); return await tools.get_goal({})',
			'await tools.update_goal({ status: "complete" }); return `done ${1 / 2} \\u0041`',
			'<!-- tools.bash\nreturn await tools.get_goal({})',
			'await tools.get_goal({});\n  --> tools.bash\nreturn 1',
			'x?.return / 2; await tools.get_goal({})',
			'if ("a" in /re/) return await tools.get_goal({})',
			'throw new Error(`a ${b?.c / 2}`)',
			// Escapes inside template text: the escaped character is not a delimiter.
			"return await tools.propose_goal_draft({ objective: `a \\`b\\` c` })",
			"const s = `a\\${tools.bash({})}`; return await tools.get_goal({})",
			"const s = `x\\`}`; const y = `tools.bash ${await tools.get_goal({})}`; return y",
			// CR, LS and PS are line terminators too; LS and PS may sit inside a string.
			"x = 1\r--> tools.bash({})",
			"const s = \"a\u2028b\"; return await tools.get_goal({})",
		];
		for (const code of good) expect(isCoreOnlyCodemodeScript(code), String(code)).toBe(true);
	});

	it("rejects anything that can reach a non-allowlisted tool, discovery, the models or escapes", () => {
		const bad = [
			'await tools.bash({ command: "rm -rf /" })',
			'await tools["bash"]({ command: "x" })',
			"const t = tools; await t.bash({})",
			"const { bash } = tools; await bash({})",
			"const t = Object.values(tools)[0]; await t({})",
			'const found = await searchTools("exa"); await found[0]({ query: "x" })',
			'await tools.describeTool("bash")',
			'await describeNamespace("tools")',
			"const names = ALL_TOOLS;",
			'await models.classify({ text: "x" })',
			'await image({ prompt: "x" })',
			"const t = globalThis.tools; await t.bash({})",
			"const name = Reflect.get(tools, 'bash')",
			"const f = Function('return tools')(); await f.bash({})",
			"await eval('tools.bash')({})",
			'await import("./x.ts")',
			"const require = 1;",
			'const t\\u006fols = tools; await t\\u006fols.bash({})',
			'await globalThis["to" + "ols"].bash({ command: "x" })',
			'await eval("t" + "ools").bash({ command: "x" })',
			'(0).constructor.constructor("return glo" + "balThis.to" + "ols")().bash({ command: "x" })',
			'await globalThis["mo" + "dels"].classify({ text: "x" })',
			'await gl\\u006fbalThis["\\u0074ools"].bash({ command: "x" })',
			"[].filter.constructor('return tools')().bash({})",
			// The sandbox globals are reachable through `this` (the script is a sloppy-mode arrow body).
			'const t = this["to" + "ols"]; await t.bash({ command: "x" })',
			'const i = this["im" + "age"]; await tools.update_goal({ status: "complete" }); i({ prompt: "x" })',
			"const g = (() => this)(); g.tools.bash({})",
			// Hiding code behind quotes: comments, regexes and templates are lexed the way JS does.
			'// "\nimage({ prompt: "x" })',
			'/* " */ const i = this["im" + "age"]; i({})',
			'const r = /"/; await tools.bash({ command: "x" })',
			'const re = /\\//; await tools.bash({ command: "x" })',
			"const s = `x${this[`y`].tools}z`;",
			'const s = `tools.bash ${tools[`x`].bash({})}`;',
			// A `/` that could be a regex or a division, and anything unterminated, is not core-only.
			'if ((x)) /"/.test(s); await tools.bash({ command: "x" })',
			'const ratio = (a + b) / 2; await tools.get_goal({})',
			'x = {} / 2; await tools.get_goal({})',
			'x++ / 2; await tools.get_goal({})',
			'await tools.get_goal({}); const s = "abc',
			'await tools.get_goal({}); /* never closed',
			'await tools.get_goal({}); const t = `never closed',
			'await tools.get_goal({}); const r = /never closed',
			"await tools.get_goal({}); const x = 'unterminated\n'",
			"x-- > tools.bash({})",
			// An escaped backtick must not close the template and turn real code into template text.
			"`a\\` ; ` ; tools.bash({}); //`",
			"`a\\`${` ; tools.bash({}); //`",
			// A line comment ends at the first line terminator, whichever it is.
			"// c\rtools.bash({})",
			"// c\u2028tools.bash({})",
			"// c\u2029tools.bash({})",
			"x = y\v--> tools.bash({})",
			// Property names may be reserved words and `of`, `yield`, `await` may be identifiers:
			// those `/` are not classified by guessing.
			'x.return / 2; await tools.bash({}); y = 3 / 4',
			'x?.in / 2; await tools.bash({}); y = 3 / 4',
			'x = of / 2; await tools.bash({}); y = 3 / 4',
			'yield = 1; x = yield / 2; await tools.bash({}); y = 3 / 4',
			'function f() { return await / 2; } await tools.bash({}); y = 3 / 4',
			'x = a\n  / b; await tools.bash({})',
			'throw await / 1',
			"for (const x of /'/[models]) {}",
		];
		for (const code of bad) {
			expect(isCoreOnlyCodemodeScript(code), String(code)).toBe(false);
		}
	});

	it("fails closed on inputs that are not a non-empty string", () => {
		for (const code of ["", "   ", undefined, 42, null, {}]) {
			expect(isCoreOnlyCodemodeScript(code), String(code)).toBe(false);
		}
	});
});

describe("canonicalizeCoreToolCall", () => {
	it("maps direct tools and core-only codemode scripts to Core() ids, everything else to null", () => {
		expect(canonicalizeCoreToolCall("update_goal", {})).toBe("Core(update_goal)");
		expect(canonicalizeCoreToolCall("bash", { command: "ls" })).toBeNull();
		expect(canonicalizeCoreToolCall("codemode", { code: "await tools.update_goal({})" })).toBe(CORE_ONLY_CODEMODE_ID);
		expect(canonicalizeCoreToolCall("codemode", { code: "await tools.bash({})" })).toBeNull();
		expect(canonicalizeCoreToolCall("codemode", {})).toBeNull();
	});
});
