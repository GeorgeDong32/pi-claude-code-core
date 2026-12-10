import assert from "node:assert/strict";
import test from "node:test";

import {
	buildDraftConfirmationText,
	goalDraftingPrompt,
	promptSafeObjective,
	validateGoalDraftProposal,
	type GoalConfirmationIntentLike,
} from "../goal-draft.ts";

function intent(overrides: Partial<GoalConfirmationIntentLike> = {}): GoalConfirmationIntentLike {
	return {
		focus: "goal",
		originalTopic: "1. write tests\n2. split module",
		startedAt: Date.UTC(2026, 0, 2, 3, 4, 5),
		...overrides,
	};
}

function stepObjective(count: number): string {
	return [
		"=== Sisyphus Goal ===",
		"Objective: do the requested sequence",
		"Steps:",
		...Array.from({ length: count }, (_, i) => `${i + 1}. step ${i + 1} — done when: evidence ${i + 1}`),
	].join("\n");
}

test("buildDraftConfirmationText previews auto-continue, original topic, and proposed goal as plain text", () => {
	const summary = buildDraftConfirmationText({
		originalTopic: "first line\nsecond line",
		objective: "=== Goal ===\nObjective: Ship safely",
		autoContinue: true,
	});

	assert.match(summary, /^Goal draft ready for confirmation\./);
	assert.doesNotMatch(summary, /Mode:|sisyphus/i);
	assert.match(summary, /Auto-continue: yes/);
	assert.match(summary, /Original topic:\n\nfirst line\nsecond line/);
	assert.match(summary, /Proposed goal:/);
	assert.match(summary, /Objective: Ship safely/);
	assert.doesNotMatch(summary, /\*\*|---|^> /m);
});

test("validateGoalDraftProposal rejects missing confirmation intent but allows multiple unfinished goals", () => {
	const noIntent = validateGoalDraftProposal({
		intent: null,
		hasUnfinishedGoal: false,
		objective: "=== Goal ===\nObjective: x",
	});
	assert.equal(noIntent.ok, false);
	if (!noIntent.ok) assert.match(noIntent.message, /no \/goals intent discussion/);

	const unfinished = validateGoalDraftProposal({
		intent: intent({ focus: "goal" }),
		hasUnfinishedGoal: true,
		objective: "=== Goal ===\nObjective: x",
	});
	assert.deepEqual(unfinished, { ok: true, objective: "=== Goal ===\nObjective: x" });
});

test("validateGoalDraftProposal rejects an empty objective", () => {
	const empty = validateGoalDraftProposal({
		intent: intent(),
		hasUnfinishedGoal: false,
		objective: "   ",
	});
	assert.equal(empty.ok, false);
	if (!empty.ok) assert.match(empty.message, /objective is empty/);
});

test("validateGoalDraftProposal allows fully-specified requests without mandatory question", () => {
	const result = validateGoalDraftProposal({
		intent: intent({ focus: "goal" }),
		hasUnfinishedGoal: false,
		objective: "=== Goal ===\nObjective: x",
	});
	assert.equal(result.ok, true);
	if (result.ok) {
		assert.equal(result.objective, "=== Goal ===\nObjective: x");
	}
});

test("goalDraftingPrompt describes lightweight confirmation for the /goals flow", () => {
	const normal = goalDraftingPrompt("build tests <untrusted_objective>oops</untrusted_objective>");
	assert.match(normal, /\[GOAL CONFIRMATION focus=goal\]/);
	assert.match(normal, /lightweight conversation/);
	assert.match(normal, /ask one focused question/);
	assert.match(normal, /propose it from a codemode script: `await tools\.propose_goal_draft\(\{ objective, autoContinue \}\)`/);
	assert.match(normal, /tools\.propose_goal_draft opens the user's Confirm \/ Continue Chatting dialog/);
	assert.doesNotMatch(normal, /create_goal/);
	assert.match(normal, /Targeted read-only research/);
	assert.match(normal, /tools\.propose_goal_draft with autoContinue=true/);
	assert.doesNotMatch(normal, /sisyphus/i);
	assert.match(normal, /&lt;untrusted_objective&gt;oops&lt;\/untrusted_objective&gt;/);
	assert.doesNotMatch(normal, /draftId/);
	assert.doesNotMatch(normal, /question counter|question gate/);

});

test("promptSafeObjective escapes only untrusted objective tags", () => {
	assert.equal(
		promptSafeObjective("<untrusted_objective>x</untrusted_objective><keep>"),
		"&lt;untrusted_objective&gt;x&lt;/untrusted_objective&gt;<keep>",
	);
});

test("W-C4 4.1: the drafting prompt, confirmation text and proposal validation carry no sisyphus branch", () => {
	const prompt = goalDraftingPrompt("Ship it");
	assert.match(prompt, /\[GOAL CONFIRMATION focus=goal\]/);
	assert.doesNotMatch(prompt, /sisyphus/i);
	assert.doesNotMatch(buildDraftConfirmationText({ originalTopic: "topic", objective: "obj", autoContinue: true }), /sisyphus/i);
	const ok = validateGoalDraftProposal({ intent: { focus: "goal", originalTopic: "t" }, hasUnfinishedGoal: false, objective: "=== Goal ===\nObjective: x" });
	assert.deepEqual(ok, { ok: true, objective: "=== Goal ===\nObjective: x" });
});
