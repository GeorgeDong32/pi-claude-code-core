import { describe, expect, it } from "vitest";
import { createBashToolDefinition, createEditToolDefinition } from "@earendil-works/pi-coding-agent";
import { clearCoreGlobals, FakeHost, restoreCoreGlobals, snapshotCoreGlobals } from "../contracts/fake-host.ts";
import { CORE_DECLARED_TOOL_NAMES } from "../../lib/core-internal-tools.ts";
import coreExtension from "../../extensions/index.ts";
import { loadCoreToolDefinitions, schemaOf } from "../../scripts/tool-usage-audit.mjs";

const RESIDENT = ["TaskOutput", "TaskStop", "bash", "edit", "obs_recall"];
const OVERRIDES = ["bash", "edit"];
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
	"loop_create",
	"loop_delete",
	"loop_list",
];
const TOOL_CAPS = { bash: 288, TaskOutput: 120, TaskStop: 50, edit: 453, obs_recall: 115 } as const;
const NET_CAPS = { bash: 140, edit: 90 } as const;
const TOTAL_CAP = 1_120;
const NET_TOTAL_CAP = 500;

type RawTool = { name: string; description?: string; promptSnippet?: string; promptGuidelines?: string[]; exposure?: string };

async function definitions() {
	const globals = snapshotCoreGlobals();
	clearCoreGlobals();
	try {
		return await loadCoreToolDefinitions();
	} finally {
		restoreCoreGlobals(globals);
	}
}

async function rawDefinitions(): Promise<RawTool[]> {
	const globals = snapshotCoreGlobals();
	clearCoreGlobals();
	try {
		const host = new FakeHost();
		await coreExtension(host.asPi() as never);
		return [...host.tools.values()] as unknown as RawTool[];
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

			const raw = await rawDefinitions();
			expect(raw.some((tool) => tool.name === "write")).toBe(false);
			for (const name of ["plan_ready", "pi_review_report", "get_goal", "propose_goal_draft", "TaskList", "loop_create", "loop_list", "loop_delete"]) {
				const tool = raw.find((t) => t.name === name)!;
				expect(tool.exposure, name).toBe("codemode");
				expect(tool.promptSnippet, `${name} carries no promptSnippet`).toBeUndefined();
				expect(tool.promptGuidelines, `${name} carries no promptGuidelines`).toBeUndefined();
			}
		});

		it("Scenario 1.2 — token budget gate: per-tool caps, net ≤ 500 and total ≤ 1,120 estTok by the audit yardstick (TOOL-BUDGET-01)", async () => {
			const defs = await definitions();
			const byName = new Map(defs.map((d) => [d.name, d]));
			const est = (name: string) => byName.get(name)!.estTokens;
			for (const [name, cap] of Object.entries(TOOL_CAPS)) {
				expect(est(name), `${name} ≤ ${cap} estTok`).toBeLessThanOrEqual(cap);
			}
			const cwd = process.cwd();
			const builtin = { bash: schemaOf(createBashToolDefinition(cwd)).estTokens, edit: schemaOf(createEditToolDefinition(cwd)).estTokens };
			for (const name of ["bash", "edit"] as const) {
				expect(est(name) - builtin[name], `${name} net ≤ ${NET_CAPS[name]}`).toBeLessThanOrEqual(NET_CAPS[name]);
			}
			const total = RESIDENT.reduce((sum, name) => sum + est(name), 0);
			expect(total, "resident total").toBeLessThanOrEqual(TOTAL_CAP);
			const net = total - builtin.bash - builtin.edit;
			expect(net, "core net over the pi builtins").toBeLessThanOrEqual(NET_TOTAL_CAP);
		});

		it("the audit yardstick still prices the pi builtins core overrides at the spec's baseline (bash 148, edit 363)", () => {
			const cwd = process.cwd();
			expect(schemaOf(createBashToolDefinition(cwd)).estTokens).toBe(148);
			expect(schemaOf(createEditToolDefinition(cwd)).estTokens).toBe(363);
		});
	});
});
