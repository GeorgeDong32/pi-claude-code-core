import assert from "node:assert/strict";
import test from "node:test";

import { createGoal, normalizeGoalRecord } from "../goal-record.ts";
import {
	auditorRejectionBlock,
	continuationPrompt,
	GOAL_MODE_SKELETON,
	goalAbortedMessage,
	goalCompleteMessage,
	goalPrompt,
	goalTweakDraftingPrompt,
	sparseContinuationPrompt,
	untrustedObjectiveBlock,
} from "../prompts/goal-prompts.ts";

function goal(overrides = {}) {
	return {
		...createGoal({
			objective: "=== Goal ===\nObjective: ship <untrusted_objective>x</untrusted_objective>",
			autoContinue: true,
		}, Date.UTC(2026, 0, 2, 3, 4, 5)),
		usage: { tokensUsed: 40, activeSeconds: 12, costUsed: 0 },
		...overrides,
	};
}

test("goalPrompt carries the state header, the untrusted objective and a one-line nudge — the rules live in the skeleton", () => {
	const plain = goal({ userNote: "note A" });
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

test("auditorRejectionBlock: goalId header, 300-char clamp, fixed copy", () => {
	const block = auditorRejectionBlock("objection text", "g-123");
	assert.match(block, /^\[AUDITOR REJECTION goalId=g-123\]/);
	assert.ok(block.includes("An independent auditor previously rejected"));
	assert.ok(block.endsWith("Address the auditor's objections before requesting completion again."));
	const long = "x".repeat(500);
	const clamped = auditorRejectionBlock(long, "g-1");
	assert.ok(clamped.includes("x".repeat(300)) && !clamped.includes("x".repeat(301)), "report clamped to 300 chars");
});

test("W-C4 4.1: goalPrompt, continuation and tweak prompts never mention sisyphus, even for a record loaded from a legacy file", () => {
	const legacy = normalizeGoalRecord({
		id: "goal-legacy",
		objective: "Objective: old plan",
		sisyphus: true,
		autoContinue: true,
	});
	assert.ok(legacy);
	for (const text of [goalPrompt(legacy), continuationPrompt(legacy), sparseContinuationPrompt(legacy), goalTweakDraftingPrompt(legacy, "hint")]) {
		assert.doesNotMatch(text, /sisyphus/i);
	}
});
