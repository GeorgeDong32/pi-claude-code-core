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
		expect(isCoreOnlyCodemodeScript('await tools.update_goal({ status: "complete", completionSummary: "done" })')).toBe(true);
		expect(isCoreOnlyCodemodeScript('const g = await tools.get_goal({});\nif (g) await tools.pause_goal({ reason: "blocked" });')).toBe(true);
		// Other tools mentioned in prose do not count; `tools.<name>` always does.
		expect(isCoreOnlyCodemodeScript('// runs bash later\nawait tools.abort_goal({ reason: "npm test via bash is fine" })')).toBe(true);
		expect(isCoreOnlyCodemodeScript('await tools.abort_goal({ reason: "uses tools.bash in a string" })')).toBe(false);
		expect(isCoreOnlyCodemodeScript('await tools.update_goal({ completionSummary: "ran npm test via bash" })')).toBe(true);
	});

	it("rejects anything that can reach a non-allowlisted tool, discovery, the models or escapes", () => {
		const bad = [
			'await tools.bash({ command: "rm -rf /" })',
			'await tools["bash"]({ command: "x" })',
			"const t = tools; await t.bash({})",
			"const { bash } = tools; await bash({})",
			"const t = Object.values(tools)[0]; await t({})",
			'const found = await searchTools("exa"); await found[0]({ query: "x" })',
			"await tools.describeTool(\"bash\")",
			"await describeNamespace(\"tools\")",
			"const names = ALL_TOOLS;",
			"await models.classify({ text: \"x\" })",
			"await image({ prompt: \"x\" })",
			"const t = globalThis.tools; await t.bash({})",
			"const name = Reflect.get(tools, 'bash')",
			"const f = Function('return tools')(); await f.bash({})",
			"await eval('tools.bash')({})",
			'await import("./x.ts")',
			'const require = 1;',
			'const t\\u006fols = tools; await t\\u006fols.bash({})',
			'await globalThis["to" + "ols"].bash({ command: "x" })',
			'await eval("t" + "ools").bash({ command: "x" })',
			'(0).constructor.constructor("return glo" + "balThis.to" + "ols")().bash({ command: "x" })',
			'await globalThis["mo" + "dels"].classify({ text: "x" })',
			'await gl\\u006fbalThis["\\u0074ools"].bash({ command: "x" })',
			"[].filter.constructor('return tools')().bash({})",
			'await tools.update_goal({ completionSummary: "line\\nbreak" })',
			"",
			"   ",
			undefined,
			42,
		];
		for (const code of bad) {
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
