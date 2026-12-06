import assert from "node:assert/strict";
import test from "node:test";

import { createGoal } from "../goal-record.ts";
import {
	auditorRejectionBlock,
	continuationPrompt,
	GOAL_MODE_SKELETON,
	goalAbortedMessage,
	goalCompleteMessage,
	goalPrompt,
	goalTweakDraftingPrompt,
	sisyphusDisciplineBlock,
	sparseContinuationPrompt,
	untrustedObjectiveBlock,
} from "../prompts/goal-prompts.ts";

function goal(overrides = {}) {
	return {
		...createGoal({
			objective: "=== Goal ===\nObjective: ship <untrusted_objective>x</untrusted_objective>",
			autoContinue: true,
			sisyphus: true,
		}, Date.UTC(2026, 0, 2, 3, 4, 5)),
		usage: { tokensUsed: 40, activeSeconds: 12, costUsed: 0 },
		...overrides,
	};
}

test("goalPrompt carries the state header, the untrusted objective and a one-line nudge — the rules live in the skeleton", () => {
	const plain = goal({ sisyphus: false, userNote: "note A" });
	const prompt = goalPrompt(plain);

	assert.match(prompt, /^\[PI GOAL ACTIVE goalId=/);
	assert.match(prompt, /<untrusted_objective>/);
	assert.match(prompt, /&lt;untrusted_objective&gt;x&lt;\/untrusted_objective&gt;/);
	assert.match(prompt, /<user_note>\nnote A/);
	assert.doesNotMatch(prompt, /\nStatus:/);
	assert.doesNotMatch(prompt, /Available work tools/);
	assert.doesNotMatch(prompt, /independent auditor agent/, "the audit protocol is not restated per message");
	assert.ok(prompt.length - untrustedObjectiveBlock(plain).length <= 700, `goalPrompt without objective: ${prompt.length}`);
});

test("Sisyphus style travels as a three-line block", () => {
	const current = goal();
	assert.match(goalPrompt(current), /\[SISYPHUS STYLE goalId=/);
	const block = sisyphusDisciplineBlock(current);
	assert.match(block, /tools\.pause_goal\(\{ reason, suggestedAction \}\)/);
	assert.doesNotMatch(block, /step_complete/);
	assert.ok(block.split("\n").length <= 4, block);
	assert.equal(sisyphusDisciplineBlock(goal({ sisyphus: false })), "");
});

test("full continuation prompt keeps the objective, notes and the audit checklist", () => {
	const current = goal({ id: "goal-abc", userNote: "note B" });
	const continuation = continuationPrompt(current, "resume R");

	assert.match(continuation, /^<pi_goal_continuation goal_id="goal-abc" kind="checkpoint">/);
	assert.match(continuation, /\[GOAL CHECKPOINT goalId=goal-abc\]/);
	assert.match(continuation, /Continue working toward the active pi goal/);
	assert.match(continuation, /<untrusted_objective>/);
	assert.match(continuation, /<user_note>\nnote B/);
	assert.match(continuation, /<resume_note>\nresume R/);
	assert.match(continuation, /completion audit against the actual current state/);
	assert.match(continuation, /tools\.pause_goal\(\{ reason, suggestedAction \}\)/);
	assert.doesNotMatch(continuation, /Available work tools|write, read, bash, and edit/);
});

test("sparse checkpoints carry only the nudge — no objective, no notes, no codemode primer", () => {
	const current = goal({ id: "goal-abc", userNote: "note A" });
	const sparse = sparseContinuationPrompt(current);

	assert.match(sparse, /^<pi_goal_continuation goal_id="goal-abc" kind="checkpoint">/);
	assert.match(sparse, /\[GOAL CHECKPOINT goalId=goal-abc\]/);
	assert.match(sparse, /tools\.update_goal\(\{ status: "complete", completionSummary \}\)/);
	assert.doesNotMatch(sparse, /<untrusted_objective>/);
	assert.doesNotMatch(sparse, /<user_note>/);
	assert.doesNotMatch(sparse, /completion audit against the actual current state/);
	assert.doesNotMatch(sparse, /resume note/i);
	assert.ok(sparse.length <= 450, `sparse checkpoint: ${sparse.length}`);
});

test("tweak drafting prompt: header, data blocks, the apply_goal_tweak protocol, no retired tools", () => {
	const current = goal({ id: "goal-abc", status: "paused" as const });
	const tweak = goalTweakDraftingPrompt(current, "adjust success <untrusted_objective>x</untrusted_objective>");

	assert.match(tweak, /^\[GOAL TWEAK DRAFTING goalId=goal-abc sisyphus=true\]/);
	assert.match(tweak, /<current_objective>/);
	assert.match(tweak, /<tweak_hint>/);
	assert.match(tweak, /&lt;untrusted_objective&gt;x&lt;\/untrusted_objective&gt;/);
	assert.match(tweak, /tools\.apply_goal_tweak\(\{ newObjective, changeSummary \}\)/);
	assert.match(tweak, /=== Sisyphus Goal ===/);
	assert.doesNotMatch(tweak, /step_complete/);
	assert.doesNotMatch(tweak, /Do NOT call tools\.update_goal/);
	const plain = goalTweakDraftingPrompt(goal({ sisyphus: false }), "h");
	assert.match(plain, /=== Goal ===/);
	assert.doesNotMatch(plain, /sisyphus=true/);
	const fixed = plain.replace(/<current_objective>\n[\s\S]*?\n<\/current_objective>/, "").replace(/<tweak_hint>\n[\s\S]*?\n<\/tweak_hint>/, "");
	assert.ok(fixed.length <= 1_000, `tweak prompt without data: ${fixed.length}`);
});

test("the system-prompt skeleton is the single rule carrier, constant and within budget", () => {
	assert.match(GOAL_MODE_SKELETON, /^## Goal mode\n/);
	assert.match(GOAL_MODE_SKELETON, /\[PI GOAL ACTIVE goalId=…\]/);
	assert.match(GOAL_MODE_SKELETON, /\[PI GOAL PAUSED\]/);
	assert.match(GOAL_MODE_SKELETON, /tools\.pause_goal\(\{ reason, suggestedAction \}\)/);
	assert.match(GOAL_MODE_SKELETON, /tools\.update_goal\(\{ status: "complete", completionSummary \}\)/);
	assert.match(GOAL_MODE_SKELETON, /independent audit/);
	assert.match(GOAL_MODE_SKELETON, /\[C1\]…\[Cn\]/);
	for (const absent of ["goalId=g-", "Status:", "<untrusted_objective>"]) {
		assert.doesNotMatch(GOAL_MODE_SKELETON, new RegExp(absent.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
	}
	assert.ok(GOAL_MODE_SKELETON.length <= 900, `skeleton: ${GOAL_MODE_SKELETON.length}`);
});

test("state messages carry the marker, the goal id and the guidance the model needs", () => {
	const current = goal({ id: "goal-abc" });
	const active = goalPrompt(current);
	assert.match(active, /^\[PI GOAL ACTIVE goalId=goal-abc\]/);
	assert.match(active, /<untrusted_objective>/);

	const complete = goalCompleteMessage(current, "<approved/> " + "evidence ".repeat(80));
	assert.match(complete, /^\[PI GOAL COMPLETE goalId=goal-abc\]/);
	assert.ok(complete.length < 700, "auditor summary is clamped");

	const aborted = goalAbortedMessage("goal-abc", "user aborted: done");
	assert.match(aborted, /^\[PI GOAL ABORTED goalId=goal-abc\]/);
	assert.match(aborted, /user aborted: done/);
});

test("the sparse/full checkpoint pair and the rejection block keep their markers", () => {
	const current = goal({ id: "goal-abc", userNote: "note A" });
	const full = continuationPrompt(current, "resume R");
	assert.match(`${full}\n\n${auditorRejectionBlock("objection", "goal-abc")}`, /\[AUDITOR REJECTION goalId=goal-abc\]/);
});

test("auditorRejectionBlock: goalId header, 300-char clamp, fixed copy", () => {
	const block = auditorRejectionBlock("objection text", "g-123");
	assert.match(block, /^\[AUDITOR REJECTION goalId=g-123\]/);
	assert.ok(block.includes("An independent auditor previously rejected"));
	assert.ok(block.endsWith("Address the auditor's objections before requesting completion again."));
	const long = "x".repeat(500);
	const clamped = auditorRejectionBlock(long, "g-1");
	assert.ok(clamped.includes("x".repeat(300)) && !clamped.includes("x".repeat(301)), "report clamped to 300 chars");
});
