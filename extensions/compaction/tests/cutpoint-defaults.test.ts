import assert from "node:assert/strict";
import { test } from "node:test";

import { selectCut, suffixTokenSums, type CutpointParams } from "../cutpoint.ts";
import { bestBoundarySignal, GENERIC_SIGNALS } from "../signals/generic.ts";
import { runClosedSignal } from "../signals/rex-flow.ts";
import { gitCommitSignal, goalStepSignal, verifiedSignal } from "../signals/long-task.ts";
import { DEFAULT_COMPACTION_CORE_SETTINGS } from "../settings.ts";
import { assistantEntry, goalEventEntry, toolCallEntry, toolResultFor, userEntry } from "./helpers.ts";
import type { ProjectedEntry } from "../types.ts";

const SIGNALS = [...GENERIC_SIGNALS, runClosedSignal, goalStepSignal, gitCommitSignal, verifiedSignal];

/** The controller's own path: the settings object's camelCase weights, passed through untouched. */
function defaults(over: Partial<CutpointParams> = {}): CutpointParams {
	return {
		keepRecentTokens: 1,
		keepSlackTokens: 1e9,
		feasibility: { feasible: true, effectiveSummaryTokens: 0, expectedGrowth: 0, tailMax: 1e9, neededTn: 0 },
		weights: DEFAULT_COMPACTION_CORE_SETTINGS.weights as unknown as Record<string, number>,
		lambda: 0,
		idleGapMs: 600_000,
		signals: SIGNALS,
		...over,
	};
}

function cutOf(entries: ProjectedEntry[], over: Partial<CutpointParams> = {}) {
	const result = selectCut(entries, defaults(over));
	assert.ok(result.status === "ok" || result.status === "native-equivalent", JSON.stringify(result));
	return result.cut;
}

test("§3.1 default weights reach every signal through the settings keys", () => {
	const commit = toolCallEntry(["bash", { command: "git commit -m x" }]);
	const entries = [userEntry("go"), commit, toolResultFor(commit, "exit code: 0")];
	const fired = bestBoundarySignal(SIGNALS, { entries, index: 2, idleGapMs: 600_000 }, DEFAULT_COMPACTION_CORE_SETTINGS.weights as never);
	assert.deepEqual(fired, { name: "git-commit", weight: 60 });
	const legacy = bestBoundarySignal(SIGNALS, { entries, index: 2, idleGapMs: 600_000 }, { "git-commit": 60 });
	assert.deepEqual(legacy, { name: "git-commit", weight: 60 });
});

test("§3.1 user boundary cuts before the user message so the latest request stays in the tail", () => {
	const entries = [userEntry("first request"), assistantEntry("reply"), userEntry("LATEST REQUEST"), assistantEntry("later")];
	const cut = cutOf(entries);
	assert.equal(cut.boundaryClass, "user");
	assert.equal(cut.firstKeptEntryIndex, 2);
	assert.equal(cut.isSplitTurn, false);
	assert.equal(entries[cut.firstKeptEntryIndex]!.messages[0]!.role, "user");
});

test("§3.1 a run closing wins over the user boundary that follows it", () => {
	const run = toolCallEntry(["bash", { command: "rex-flow wait" }]);
	const entries = [userEntry("go"), run, toolResultFor(run, "run-done\nexit code: 0"), assistantEntry("all done"), userEntry("next"), assistantEntry("later")];
	const cut = cutOf(entries);
	assert.equal(cut.boundaryClass, "run-closed");
	assert.equal(cut.firstKeptEntryIndex, 4);
	const narrated = [userEntry("go"), assistantEntry("the run-done marker is mentioned here"), userEntry("next"), assistantEntry("later")];
	assert.equal(cutOf(narrated).boundaryClass, "user");
});

test("§3.1 goal step: only complete / aborted events are a boundary; checkpoints are not", () => {
	const done = [userEntry("go"), assistantEntry("reply"), goalEventEntry("complete"), userEntry("continue"), assistantEntry("later")];
	assert.equal(cutOf(done).boundaryClass, "goal-step");
	const checkpoint = [userEntry("go"), assistantEntry("reply"), goalEventEntry("checkpoint"), userEntry("continue"), assistantEntry("later")];
	assert.equal(cutOf(checkpoint).boundaryClass, "user");
	const aborted = [userEntry("go"), assistantEntry("reply"), goalEventEntry("aborted"), userEntry("continue")];
	assert.equal(cutOf(aborted).boundaryClass, "goal-step");
});

test("§3.1 git commit and verified fire after the last tool result of the call, multi-tool calls included", () => {
	const commit = toolCallEntry(["bash", { command: "git -C /r commit -m x" }]);
	assert.equal(cutOf([userEntry("go"), commit, toolResultFor(commit, "exit code: 0"), assistantEntry("later")]).boundaryClass, "git-commit");
	const failed = [userEntry("go"), commit, toolResultFor(commit, "nothing to commit, working tree clean", 0, "2026-11-09T10:00:02Z", true), assistantEntry("later")];
	assert.equal(cutOf(failed).boundaryClass, "tool-turn");

	const test = toolCallEntry(["bash", { command: "pnpm run check" }]);
	assert.equal(cutOf([userEntry("go"), test, toolResultFor(test, "exit code: 0\n✓ ok"), assistantEntry("later")]).boundaryClass, "verified");

	const multi = toolCallEntry(["bash", { command: "pnpm test" }], ["bash", { command: "cat /x" }]);
	const first = toolResultFor(multi, "exit code: 0\n✓ ok", 0);
	const second = toolResultFor(multi, "contents", 1);
	const entries = [userEntry("go"), multi, first, second, assistantEntry("later")];
	assert.equal(cutOf(entries).boundaryClass, "verified");
	assert.equal(cutOf(entries).firstKeptEntryIndex, 4);
	assert.notEqual(cutOf([...entries, assistantEntry("end")]).firstKeptEntryIndex, 2);

	const failedTest = [userEntry("go"), test, toolResultFor(test, "FAIL test/x.test.ts", 0, "2026-11-09T10:00:02Z", true), assistantEntry("later")];
	assert.equal(cutOf(failedTest).boundaryClass, "tool-turn");
});

test("§3.1 idle gap, plain turn and tool turn keep their places", () => {
	const gap = [userEntry("go"), assistantEntry("reply"), assistantEntry("much later", { timestamp: "2026-11-09T12:00:00Z" })];
	assert.equal(cutOf(gap).boundaryClass, "idle-gap");
	const plain = [userEntry("go"), assistantEntry("reply"), toolCallEntry(["read", { path: "/x" }])];
	assert.equal(cutOf(plain).boundaryClass, "plain-turn");
	const read = toolCallEntry(["read", { path: "/x" }]);
	const tool = [userEntry("go"), read, toolResultFor(read, "x"), assistantEntry("later")];
	const cut = cutOf(tool);
	assert.equal(cut.boundaryClass, "tool-turn");
	assert.equal(cut.firstKeptEntryIndex, 3);
});

test("§3.1 the latest user request survives any default-settings cut over random sessions", () => {
	for (let seed = 1; seed <= 300; seed += 1) {
		const entries: ProjectedEntry[] = [];
		if (seed % 2 === 0) entries.push(assistantEntry("earlier"));
		for (let i = 0; i < 6; i += 1) {
			entries.push(userEntry(`request ${i} ` + "y".repeat(400 * (1 + (seed % 3)))));
			entries.push(assistantEntry("reply " + "z".repeat(400 * (1 + ((seed + i) % 4)))));
			if ((seed + i) % 3 === 0) {
				const call = toolCallEntry(["bash", { command: (seed + i) % 6 === 0 ? "git commit -m x" : "ls" }]);
				entries.push(call, toolResultFor(call, "exit code: 0"));
			}
		}
		const suffix = suffixTokenSums(entries);
		const result = selectCut(entries, defaults({ keepRecentTokens: 120, keepSlackTokens: 400 }));
		assert.ok(result.status !== "infeasible", `seed ${seed}: infeasible`);
		const cut = result.cut;
		let lastUser = -1;
		for (let i = 0; i < entries.length; i += 1) if (entries[i]!.messages[0]?.role === "user") lastUser = i;
		if (result.status === "ok") {
			// After a user message is a last resort: only when it is the sole position fitting the tail window, and then the split-turn path keeps the request.
			assert.ok(cut.firstKeptEntryIndex <= lastUser || cut.isSplitTurn, `seed ${seed}: cut ${cut.firstKeptEntryIndex} after last user ${lastUser}`);
			assert.ok(cut.tailTokens >= 120 && cut.tailTokens <= 520, `seed ${seed}: tail ${cut.tailTokens} outside [120, 520]`);
		}
		assert.equal(cut.tailTokens, suffix[cut.firstKeptEntryIndex]);
	}
});
