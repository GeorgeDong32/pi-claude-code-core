import { describe, expect, it } from "vitest";
import { clearCoreGlobals, restoreCoreGlobals, snapshotCoreGlobals } from "../contracts/fake-host.ts";
import { CORE_DECLARED_TOOL_NAMES } from "../../lib/core-internal-tools.ts";
import { loadCoreToolDefinitions, schemaOf } from "../../scripts/tool-usage-audit.mjs";
import { createBashToolDefinition, createEditToolDefinition } from "@earendil-works/pi-coding-agent";

const RESIDENT = ["TaskOutput", "TaskStop", "bash", "edit", "obs_recall"];
const OVERRIDES = ["bash", "edit", "write"];
const CODEMODE_ONLY = [
	"TaskList",
	"abort_goal",
	"apply_goal_tweak",
	"get_goal",
	"goal_question",
	"goal_questionnaire",
	"pause_goal",
	"pi_review_report",
	"plan_ready",
	"propose_goal_draft",
	"session_recall",
	"update_goal",
];

async function definitions() {
	const globals = snapshotCoreGlobals();
	clearCoreGlobals();
	try {
		return await loadCoreToolDefinitions();
	} finally {
		restoreCoreGlobals(globals);
	}
}

describe("tool surface slimming (spec 2026-12-10-tool-surface-slimming)", () => {
	describe("Feature 1: 工具表瘦身与 Prefix Cache 恒定", () => {
		it("Scenario 1.1 — the resident core tools are exactly bash, edit, TaskOutput, obs_recall and TaskStop; write is not overridden; every other core tool is codemode-only", async () => {
			const defs = await definitions();
			const resident = defs.filter((d) => d.activeAtFactory && d.exposure !== "codemode").map((d) => d.name).sort();
			expect(resident).toEqual(RESIDENT);
			expect(defs.some((d) => d.name === "write")).toBe(false);
			const codemode = defs.filter((d) => d.exposure === "codemode").map((d) => d.name).sort();
			expect(codemode).toEqual([...CODEMODE_ONLY].sort());
			const registered = defs.map((d) => d.name).filter((name) => !OVERRIDES.includes(name)).sort();
			expect(registered).toEqual([...CORE_DECLARED_TOOL_NAMES].sort());
			expect(defs.some((d) => d.name === "create_goal")).toBe(false);
			for (const name of CODEMODE_ONLY) {
				expect(defs.find((d) => d.name === name)!.activeAtFactory, `${name} is not activated`).toBe(false);
			}
		});

		it.todo("Scenario 1.2 — token budget gate: net ≤ 500 estTok, total ≤ 1,120, per-tool caps (TOOL-BUDGET-01, lands with Batch 3)");

		it("the audit yardstick still prices the pi builtins core overrides at the spec's baseline (bash 148, edit 363)", () => {
			const cwd = process.cwd();
			expect(schemaOf(createBashToolDefinition(cwd)).estTokens).toBe(148);
			expect(schemaOf(createEditToolDefinition(cwd)).estTokens).toBe(363);
		});
	});
});
