import assert from "node:assert/strict";
import test from "node:test";

import {
	buildGoalRunningNotification,
	displayObjectiveTitle,
	footerStatus,
	formatDuration,
	formatDurationWords,
	formatTokenValue,
	isQuestionLikeToolName,
	statusLabel,
	truncateText,
	type GoalDisplayRecordLike,
} from "../goal-core.ts";

test("displayObjectiveTitle strips goal block boilerplate", () => {
	assert.equal(
		displayObjectiveTitle("=== Goal ===\nObjective: Build tests first\nSuccess criteria: pass"),
		"Build tests first",
	);
	assert.equal(
		displayObjectiveTitle("=== Sisyphus Goal ===\n目标：严格执行三步\nSteps:\n1. x"),
		"严格执行三步",
	);
	assert.equal(displayObjectiveTitle("Just a plain objective"), "Just a plain objective");
});

test("formatters preserve existing compact duration/token/status behavior", () => {
	assert.equal(formatDuration(-10), "0s");
	assert.equal(formatDuration(65), "1m05s");
	assert.equal(formatDuration(3661), "1h01m01s");
	assert.equal(formatTokenValue(999), "999 tokens");
	assert.equal(formatTokenValue(1200), "1.2K (1,200) tokens");
	assert.equal(formatTokenValue(12000), "12K (12,000) tokens");
	assert.equal(formatTokenValue(2_500_000), "2.5M (2,500,000) tokens");
	assert.equal(truncateText(" a\n b\t c ", 20), "a b c");
	assert.equal(truncateText("abcdefghij", 8), "abcde...");
});

test("goal display helpers derive labels and footer", () => {
	const goal: GoalDisplayRecordLike = {
		objective: "=== Goal ===\nObjective: Build test scaffolding and split helpers",
		status: "active",
		autoContinue: true,
		usage: { activeSeconds: 125, tokensUsed: 4_500, costUsed: 0 },
		sisyphus: false,
	};
	assert.equal(statusLabel(goal), "running");
	assert.match(footerStatus(goal), /^goal: running \[2m05s 4.5K\] - === Goal === Objective:/);

	assert.equal(statusLabel({ ...goal, sisyphus: true }), "sisyphus running");
	assert.equal(statusLabel({ ...goal, status: "paused", stopReason: "agent" }), "paused (agent)");
});

test("isQuestionLikeToolName allows dialogue tools but not workhorse tools", () => {
	for (const name of ["goal_question", "goal_questionnaire", "question", "questionnaire", "ask_user", "clarify_scope", "confirm_choice"]) {
		assert.equal(isQuestionLikeToolName(name), true, name);
	}
	for (const name of ["bash", "read", "grep", "write", "edit", "step_complete", "pause_goal"]) {
		assert.equal(isQuestionLikeToolName(name), false, name);
	}
});

test("formatDurationWords renders spoken-style durations at every scale", () => {
	assert.equal(formatDurationWords(0), "less than a minute");
	assert.equal(formatDurationWords(59), "less than a minute");
	assert.equal(formatDurationWords(60), "1 minute");
	assert.equal(formatDurationWords(125), "2 minutes");
	assert.equal(formatDurationWords(3600), "1 hour");
	assert.equal(formatDurationWords(3725), "1 hour 2 minutes");
	assert.equal(formatDurationWords(86400), "1 day");
	assert.equal(formatDurationWords(97200), "1 day 3 hours");
});

test("buildGoalRunningNotification is a one-line ack that does not duplicate the widget", () => {
	assert.equal(
		buildGoalRunningNotification({
			objective: "=== Goal ===\nObjective: 研究 pi-goal 的 compact 行为\nSuccess criteria: answer",
			sisyphus: false,
			autoContinue: true,
		}),
		"Goal set · auto-continue on",
	);
	assert.equal(
		buildGoalRunningNotification({
			objective: "=== Sisyphus Goal ===\nObjective: Ship safely",
			sisyphus: true,
			autoContinue: false,
		}),
		"Sisyphus goal set · manual mode",
	);
});
