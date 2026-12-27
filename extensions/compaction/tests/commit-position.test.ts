import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { commitPositionOf } from "../signals/commit-position.ts";
import { isGitCommitCommand, isTestCommand, owningToolCall, testPassed } from "../signals/commands.ts";
import { assistantEntry, compactionEntry, nextId, userEntry } from "./helpers.ts";
import type { ProjectedEntry } from "../types.ts";

function entryWith(message: AgentMessage): ProjectedEntry {
	return { sourceEntry: { type: "message", id: nextId("a"), parentId: null, timestamp: "2026-11-09T10:00:01Z", message } as never, messages: [message] };
}

function calls(...specs: Array<[name: string, args: Record<string, unknown>]>): ProjectedEntry {
	const content: Array<Record<string, unknown>> = specs.map(([name, arguments_]) => ({ type: "toolCall", id: nextId("call"), name, arguments: arguments_ }));
	return entryWith({ role: "assistant", content } as unknown as AgentMessage);
}

function result(of: ProjectedEntry, output: string, index = 0): ProjectedEntry {
	const callId = ((of.messages[0] as { content?: unknown }).content as Array<{ id?: string }>)[index]!.id;
	return entryWith({ role: "toolResult", content: [{ type: "toolResult", toolCallId: callId, output }] } as unknown as AgentMessage);
}

function goalEvent(kind: string): ProjectedEntry {
	const message = { role: "custom", customType: "pi-goal-event", content: "goal event", details: { kind } } as unknown as AgentMessage;
	return { sourceEntry: { type: "custom_message", id: nextId("g"), parentId: null, timestamp: "2026-11-09T10:00:03Z", customType: "pi-goal-event", details: { kind } } as never, messages: [message] };
}

test("§5.1 commit position: a finished turn, a pending user message and a mid-loop tail classify as task-end / task-end / forced", () => {
	assert.equal(commitPositionOf([userEntry("go"), assistantEntry("done")]), "task-end");
	assert.equal(commitPositionOf([assistantEntry("done"), userEntry("next")]), "task-end");
	assert.equal(commitPositionOf([userEntry("go"), assistantEntry("", { toolCalls: 1 })]), "forced");
	assert.equal(commitPositionOf([assistantEntry("x"), compactionEntry()]), "forced");
});

test("§5.1 commit position: the last tool result of a committing or passing call is git-commit / verified; anything less is forced", () => {
	const commit = calls(["bash", { command: "git -C /repo commit -m x" }]);
	assert.equal(commitPositionOf([userEntry("go"), commit, result(commit, "exit code: 0\n[main abc123] x")]), "git-commit");
	assert.equal(commitPositionOf([userEntry("go"), commit, result(commit, "exit code: 1\nnothing to commit")]), "forced");
	const check = calls(["bash", { command: "pnpm run check" }]);
	assert.equal(commitPositionOf([userEntry("go"), check, result(check, "exit code: 0\n✓ 3 passed")]), "verified");
	assert.equal(commitPositionOf([userEntry("go"), check, result(check, "exit code: 1\nerror TS2322")]), "forced");
	const edit = calls(["edit", { path: "/a.ts", then_run: { command: "tsc" } }]);
	assert.equal(commitPositionOf([userEntry("go"), edit, result(edit, "exit code: 0")]), "verified");
	const two = calls(["bash", { command: "git commit -m y" }], ["bash", { command: "pnpm test" }]);
	assert.equal(commitPositionOf([userEntry("go"), two, result(two, "exit code: 0", 0)]), "forced");
	assert.equal(commitPositionOf([userEntry("go"), two, result(two, "exit code: 0", 0), result(two, "exit code: 0", 1)]), "git-commit");
	const onlyFirst = [two, result(two, "exit code: 0", 0)] as ProjectedEntry[];
	assert.equal(owningToolCall(onlyFirst, 1)?.isLastResult, false);
});

test("§5.1 commit position: goal completion and run-done replies are run-goal-step", () => {
	assert.equal(commitPositionOf([assistantEntry("done"), goalEvent("complete")]), "run-goal-step");
	assert.equal(commitPositionOf([assistantEntry("done"), goalEvent("aborted")]), "run-goal-step");
	assert.equal(commitPositionOf([goalEvent("checkpoint"), assistantEntry("step done")]), "task-end");
	const reply = assistantEntry("summary of the run\nrun-done");
	assert.equal(commitPositionOf([userEntry("go"), reply]), "run-goal-step");
});

test("§3.1 command recognition: git -C / jj commit / pnpm run check / tsc / then_run", () => {
	assert.ok(isGitCommitCommand('cd /r && git -C "/r dir" commit -m "x"'));
	assert.ok(isGitCommitCommand("jj commit -m x"));
	assert.ok(!isGitCommitCommand("git status"));
	assert.ok(isTestCommand("pnpm test"));
	assert.ok(isTestCommand("pnpm run check"));
	assert.ok(isTestCommand("pnpm exec tsc --noEmit"));
	assert.ok(isTestCommand("npx tsc -b"));
	assert.ok(!isTestCommand("pnpm run build"));
	assert.ok(testPassed("exit code: 0\nall good"));
	assert.ok(!testPassed("exit code: 0\n1 failed"));
});
