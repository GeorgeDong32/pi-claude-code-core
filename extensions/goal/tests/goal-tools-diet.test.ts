import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import goalExtension from "../goal.ts";
import type { GoalCommands } from "../goal-commands.ts";
import { FakeHost } from "../../../test/contracts/fake-host.ts";
import { writeActiveGoalFile } from "../storage/goal-files.ts";
import { createGoal } from "../goal-record.ts";
import { resetCoreBusForTests } from "../../bus.ts";
import { buildPausedByAgentGoal, validateDraftingInterview, validateNoDraftingPhase } from "../goal-policy.ts";
import { goalPrompt, continuationPrompt, sparseContinuationPrompt, goalTweakDraftingPrompt, pausedGoalPrompt, GOAL_MODE_SKELETON } from "../prompts/goal-prompts.ts";
import { PROPOSE_DRAFT_TOOL_NAME, QUESTION_TOOL_NAME } from "../goal-tool-names.ts";

const CODEMODE_TOOLS = ["get_goal", PROPOSE_DRAFT_TOOL_NAME, "update_goal", "pause_goal", "abort_goal", "apply_goal_tweak", "goal_question", "goal_questionnaire"];

type ToolDef = { name: string; description?: string; parameters?: unknown; promptSnippet?: string; promptGuidelines?: string[]; exposure?: string };
const cost = (t: ToolDef) =>
	(t.description?.length ?? 0)
	+ JSON.stringify(t.parameters ?? {}).length
	+ (t.promptGuidelines ?? []).join("").length
	+ (t.promptSnippet?.length ?? 0);
const declared = (host: FakeHost) => [...(host.activeToolsCalls.at(-1) ?? [])].sort().join(",");

function setup(cwd?: string) {
	resetCoreBusForTests();
	const dir = cwd ?? mkdtempSync(path.join(tmpdir(), "pi-goal-diet-"));
	const host = new FakeHost();
	let commands: GoalCommands | undefined;
	goalExtension(host.asPi(), { onCommands: (c: GoalCommands) => { commands = c; } });
	const ctx = host.makeCtx({ cwd: dir, ui: true });
	return { host, ctx, cwd: dir, commands: commands!, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

async function command(f: ReturnType<typeof setup>, name: string, args: string): Promise<void> {
	await f.host.commands.get(name)!(args, f.ctx as never);
}

test("exposure: all eight goal tools are codemode-exposed with one-line descriptions and no prompt metadata (spec 2026-12-10 T1.3)", () => {
	const f = setup();
	try {
		for (const name of CODEMODE_TOOLS) {
			const tool = f.host.tools.get(name) as ToolDef | undefined;
			assert.ok(tool, `${name} registered`);
			assert.equal(tool.exposure, "codemode", name);
			assert.ok((tool.description?.length ?? 0) <= 140, `${name} description one line`);
			assert.equal(tool.promptSnippet, undefined, `${name} carries no promptSnippet`);
			assert.equal(tool.promptGuidelines, undefined, `${name} carries no promptGuidelines`);
		}
		assert.equal(f.host.tools.get("create_goal"), undefined, "create_goal is gone");
	} finally {
		f.cleanup();
	}
});

test("cost caps: the drafting pair stays slim (its description and schema ride the codemode catalog)", () => {
	const f = setup();
	try {
		const propose = cost(f.host.tools.get(PROPOSE_DRAFT_TOOL_NAME) as ToolDef);
		const get = cost(f.host.tools.get("get_goal") as ToolDef);
		assert.ok(propose <= 900, `propose_goal_draft ${propose} > 900`);
		assert.ok(get <= 400, `get_goal ${get} > 400`);
		assert.equal((f.host.tools.get(PROPOSE_DRAFT_TOOL_NAME) as { parameters?: { properties?: Record<string, unknown> } }).parameters?.properties?.draftId, undefined, "deprecated draftId removed");
	} finally {
		f.cleanup();
	}
});

test("declared set: identical with no goal, after a draft start, with an active goal, paused, resumed, in a tweak interview and after clear", async () => {
	const f = setup();
	try {
		const factory = declared(f.host);
		for (const name of CODEMODE_TOOLS) assert.ok(!factory.includes(name), `${name} never declared`);
		assert.ok(factory.includes("read") && factory.includes("bash") && factory.includes("edit") && factory.includes("write"), "the work tools stay declared");

		await f.host.fire("session_start", { reason: "new" }, f.ctx);
		assert.equal(declared(f.host), factory, "session_start");
		await command(f, "goal", "fix the bug");
		assert.equal(declared(f.host), factory, "draft start");
		await command(f, "goal", "clear start over");

		writeActiveGoalFile({ cwd: f.cwd }, createGoal({ objective: "=== Goal ===\nObjective: ship the decoder", autoContinue: true }, Date.UTC(2026, 10, 27)));
		await f.host.fire("session_start", { reason: "new" }, f.ctx);
		assert.equal(declared(f.host), factory, "active goal focused");
		await command(f, "goal", "pause waiting on a credential");
		assert.equal(declared(f.host), factory, "paused");
		await command(f, "goal", "resume");
		assert.equal(declared(f.host), factory, "resumed");
		await f.commands.startGoalTweakDrafting("narrow the scope", f.ctx as never);
		assert.equal(declared(f.host), factory, "tweak interview");
		await command(f, "goal", "clear done here");
		assert.equal(declared(f.host), factory, "cleared");
	} finally {
		f.cleanup();
	}
});

test("gates: lifecycle verbs are refused during a drafting interview and allowed outside one", async () => {
	const phaseNone = { confirmationIntent: null, tweakDraftingFor: null };
	assert.equal(validateNoDraftingPhase(phaseNone, "update_goal").ok, true);
	assert.equal(validateNoDraftingPhase({ confirmationIntent: {}, tweakDraftingFor: null }, "pause_goal").ok, false);
	const tweak = validateNoDraftingPhase({ confirmationIntent: null, tweakDraftingFor: "g1" }, "abort_goal");
	assert.equal(tweak.ok, false);
	assert.ok(!tweak.ok && /goal tweak drafting interview/.test(tweak.message));

	const f = setup();
	try {
		await f.host.fire("session_start", { reason: "new" }, f.ctx);
		await command(f, "goal", "fix the bug");
		const update = f.host.tools.get("update_goal")!;
		const out = (await update.execute("t1", { status: "complete", completionSummary: "x" }, undefined, undefined, f.ctx)) as { content: Array<{ text: string }> };
		assert.match(out.content[0]!.text, /update_goal REJECTED: a goal confirmation is in progress/);
		const pause = f.host.tools.get("pause_goal")!;
		const paused = (await pause.execute("t2", { reason: "blocked" }, undefined, undefined, f.ctx)) as { content: Array<{ text: string }> };
		assert.match(paused.content[0]!.text, /pause_goal REJECTED/);
	} finally {
		f.cleanup();
	}
});

test("gates: the question tools answer only inside a goal interview", async () => {
	assert.equal(validateDraftingInterview({ confirmationIntent: null, tweakDraftingFor: null, focusedId: null }, "goal_question").ok, false);
	assert.equal(validateDraftingInterview({ confirmationIntent: { focus: "goal" }, tweakDraftingFor: null, focusedId: null }, "goal_questionnaire").ok, true);
	assert.equal(validateDraftingInterview({ confirmationIntent: null, tweakDraftingFor: "g1", focusedId: "g1" }, "goal_question").ok, true);
	assert.equal(validateDraftingInterview({ confirmationIntent: null, tweakDraftingFor: "g1", focusedId: "g2" }, "goal_question").ok, false, "a tweak interview for another goal does not carry over");

	const f = setup();
	const headless = f.host.makeCtx({ cwd: f.cwd, ui: false });
	try {
		await f.host.fire("session_start", { reason: "new" }, headless);
		const question = f.host.tools.get(QUESTION_TOOL_NAME)!;
		const outside = (await question.execute("q1", { question: "Which scope?" }, undefined, undefined, headless)) as { content: Array<{ text: string }> };
		assert.match(outside.content[0]!.text, /goal_question REJECTED: no goal interview is in progress/);
		await command(f, "goal", "fix the bug");
		const inside = (await question.execute("q2", { question: "Which scope?" }, undefined, undefined, headless)) as { content: Array<{ text: string }> };
		assert.doesNotMatch(inside.content[0]!.text, /REJECTED/);
	} finally {
		f.cleanup();
	}
});

test("get_goal: the action hint offers pause only while the goal is active", async () => {
	const f = setup();
	try {
		const base = createGoal({ objective: "=== Goal ===\nObjective: ship the decoder", autoContinue: true }, Date.UTC(2026, 10, 27));
		writeActiveGoalFile({ cwd: f.cwd }, buildPausedByAgentGoal(base, { reason: "waiting on a credential", suggestedAction: "Set TOKEN and /goal-resume", updatedAt: new Date().toISOString() }));
		await f.host.fire("session_start", { reason: "new" }, f.ctx);
		const out = (await f.host.tools.get("get_goal")!.execute("g1", {}, undefined, undefined, f.ctx)) as { content: Array<{ text: string }> };
		assert.match(out.content[0]!.text, /tools\.update_goal/);
		assert.doesNotMatch(out.content[0]!.text, /pause_goal/, "pause is refused on a paused goal, so the hint must not offer it");
	} finally {
		f.cleanup();
	}
});

test("prompts: the skeleton names the codemode call form once; injected texts use the tools. form and never bare names", () => {
	const goal = createGoal({ objective: "=== Goal ===\nObjective: ship it", autoContinue: true }, Date.UTC(2026, 10, 27)) as never;
	assert.match(GOAL_MODE_SKELETON, /codemode/);
	assert.match(GOAL_MODE_SKELETON, /tools\.(update_goal|pause_goal|apply_goal_tweak)/);
	for (const text of [goalPrompt(goal), continuationPrompt(goal), sparseContinuationPrompt(goal), goalTweakDraftingPrompt(goal as never, "hint"), pausedGoalPrompt(goal as never, ["- paused because: x"], "")]) {
		assert.doesNotMatch(text, /codemode/, "the primer is not restated per message");
		for (const tool of ["update_goal", "pause_goal", "abort_goal", "apply_goal_tweak"]) {
			assert.doesNotMatch(text, new RegExp(`(?<![\\w.])${tool}\\(`), `no bare ${tool}( call form`);
		}
	}
	assert.match(continuationPrompt(goal), /tools\.update_goal\(/);
	assert.match(sparseContinuationPrompt(goal), /tools\.update_goal\(/);
	assert.match(goalTweakDraftingPrompt(goal as never, "hint"), /tools\.apply_goal_tweak\(/);
	assert.match(pausedGoalPrompt(goal as never, [], ""), /tools\.update_goal\(/);
});
