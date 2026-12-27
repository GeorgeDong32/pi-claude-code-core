import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { commitPositionOf } from "../signals/commit-position.ts";
import { commitSucceeded, isGitCommitCommand, isTestCommand, owningToolCall, testPassed, toolResultInfo } from "../signals/commands.ts";
import { assistantEntry, compactionEntry, nextId, toolResultMessage, userEntry } from "./helpers.ts";
import type { ProjectedEntry } from "../types.ts";

function entryWith(message: AgentMessage): ProjectedEntry {
	return { sourceEntry: { type: "message", id: nextId("a"), parentId: null, timestamp: "2026-11-09T10:00:01Z", message } as never, messages: [message] };
}

function calls(...specs: Array<[name: string, args: Record<string, unknown>]>): ProjectedEntry {
	const content: Array<Record<string, unknown>> = specs.map(([name, arguments_]) => ({ type: "toolCall", id: nextId("call"), name, arguments: arguments_ }));
	return entryWith({ role: "assistant", content } as unknown as AgentMessage);
}

function result(of: ProjectedEntry, output: string, index = 0, isError = false): ProjectedEntry {
	const callId = ((of.messages[0] as { content?: unknown }).content as Array<{ id?: string }>)[index]!.id!;
	return entryWith(toolResultMessage(callId, output, isError));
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
	assert.equal(commitPositionOf([userEntry("go"), commit, result(commit, "[main abc123] x\n 2 files changed, 3 insertions(+)")]), "git-commit");
	assert.equal(commitPositionOf([userEntry("go"), commit, result(commit, "nothing to commit, working tree clean", 0, true)]), "forced");
	assert.equal(commitPositionOf([userEntry("go"), commit, result(commit, "[main abc123] fix: failed login error")]), "git-commit", "a commit whose subject says failed/error is a commit");
	const check = calls(["bash", { command: "pnpm run check" }]);
	assert.equal(commitPositionOf([userEntry("go"), check, result(check, "Tests  1120 passed (1120)")]), "verified");
	assert.equal(commitPositionOf([userEntry("go"), check, result(check, "error TS2322: ...", 0, true)]), "forced");
	assert.equal(commitPositionOf([userEntry("go"), check, result(check, "test result: ok. 12 passed; 0 failed; 0 ignored")]), "verified", "0 failed is a pass");
	assert.equal(commitPositionOf([userEntry("go"), check, result(check, "Tests  1 failed | 20 passed (21)", 0, false)]), "forced", "a masked failure (pipe, ; echo) still fails");
	assert.equal(commitPositionOf([userEntry("go"), check, result(check, "ℹ pass 39", 0, true)]), "forced", "isError wins over passing-looking output");
	const edit = calls(["edit", { path: "/a.ts", then_run: { command: "tsc" } }]);
	assert.equal(commitPositionOf([userEntry("go"), edit, result(edit, "(no output)")]), "verified");
	const two = calls(["bash", { command: "git commit -m y" }], ["bash", { command: "pnpm test" }]);
	assert.equal(commitPositionOf([userEntry("go"), two, result(two, "(no output)", 0)]), "forced");
	assert.equal(commitPositionOf([userEntry("go"), two, result(two, "(no output)", 0), result(two, "ok", 1)]), "git-commit");
	const onlyFirst = [two, result(two, "(no output)", 0)] as ProjectedEntry[];
	assert.equal(owningToolCall(onlyFirst, 1)?.isLastResult, false);
	// pi interleaves state-only and custom entries between tool results; they must not hide the owning call.
	const interleaved = [two, { sourceEntry: { type: "custom_message", id: nextId("m"), parentId: null, timestamp: "", customType: "pi-bg-shell" } as never, messages: [] }, result(two, "ok", 0), result(two, "ok", 1)] as ProjectedEntry[];
	assert.equal(commitPositionOf(interleaved), "git-commit");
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
	const info = (text: string, isError = false) => toolResultInfo(toolResultMessage("c", text, isError))!;
	assert.equal(toolResultInfo(result(calls(["bash", { command: "true" }]), "body").messages[0])?.id !== undefined, true, "the id lives on the message, not in a content block");
	assert.ok(testPassed(info("Tests  3 passed (3)")));
	assert.ok(testPassed(info("all good", false)));
	assert.ok(!testPassed(info("Tests  1 failed | 3 passed (4)")));
	assert.ok(!testPassed(info("all good", true)));
	assert.ok(testPassed(info("✖ 43 problems (0 errors, 43 warnings)")), "eslint warnings-only summary is a pass");
	assert.ok(!testPassed(info("✖ commit position never fires (3.1ms)")), "a failing test mark is a fail");
	assert.ok(commitSucceeded(info("[main abc] fix: handle error")));
	assert.ok(!commitSucceeded(info("Nothing changed.")));
	assert.ok(!commitSucceeded(info("[main abc] x", true)));
});
