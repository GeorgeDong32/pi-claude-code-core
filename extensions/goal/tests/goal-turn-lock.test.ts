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
import { coreBus, resetCoreBusForTests } from "../../bus.ts";
import { PROPOSE_DRAFT_TOOL_NAME, QUESTION_TOOL_NAME } from "../goal-tool-names.ts";

interface ToolCallEvent {
	type: "tool_call";
	toolCallId: string;
	toolName: string;
	input: Record<string, unknown>;
	parentToolCallId?: string;
}

function setupWithPi(patch?: (pi: Record<string, unknown>) => void) {
	resetCoreBusForTests();
	const cwd = mkdtempSync(path.join(tmpdir(), "pi-goal-lock-"));
	const host = new FakeHost();
	const pi = host.asPi() as Record<string, unknown>;
	patch?.(pi);
	goalExtension(pi as never);
	const ctx = host.makeCtx({ cwd, ui: true });
	return { cwd, host, ctx, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
}

async function setupActiveGoal(opts: { auditor?: unknown } = {}) {
	resetCoreBusForTests();
	const cwd = mkdtempSync(path.join(tmpdir(), "pi-goal-lock-"));
	const host = new FakeHost();
	let commands: GoalCommands | undefined;
	goalExtension(host.asPi(), { ...(opts.auditor ? { auditor: opts.auditor as never } : {}), onCommands: (c: GoalCommands) => { commands = c; } } as never);
	const ctx = host.makeCtx({ cwd, ui: true, idle: true });
	const cleanup = () => rmSync(cwd, { recursive: true, force: true });
	writeActiveGoalFile({ cwd }, createGoal({ objective: "=== Goal ===\nObjective: ship the decoder", autoContinue: true }, Date.UTC(2026, 9, 8)));
	await host.fire("session_start", { reason: "new" }, ctx);
	await host.fire("turn_start", {}, ctx);
	const f = { cwd, host, ctx, cleanup, commands: commands! };
	const busGoal = coreBus().snapshot().goal;
	assert.equal(busGoal.active, true, "fixture must reach an active focused goal");
	return f;
}

function toolCall(f: { host: FakeHost; ctx: Record<string, unknown> }, toolName: string, input: Record<string, unknown> = {}, extra: Partial<ToolCallEvent> = {}): Promise<unknown> {
	return f.host.fire(
		"tool_call",
		{ type: "tool_call", toolCallId: `c-${toolName}-${Math.random().toString(36).slice(2, 7)}`, toolName, input, ...extra },
		f.ctx,
	);
}

function isBlocked(result: unknown): boolean {
	return !!result && typeof result === "object" && (result as { block?: boolean }).block === true;
}

test("L6 (CORE-05): a throwing sendMessage resets confirmationIntent and restores the non-drafting tool set", async () => {
	const f = setupWithPi((pi) => {
		pi.sendMessage = () => {
			throw new Error("simulated send failure");
		};
	});
	try {
		await f.host.commands.get("goal")!("fix the bug", f.ctx as never);
		const busMsgs = (coreBus().snapshot().notifications ?? []).map((n) => n.msg);
		assert.ok(
			[...f.host.notifications, ...busMsgs].some((n) => n.includes("Could not start")),
			"failure notice must be surfaced",
		);
		const last = f.host.activeToolsCalls[f.host.activeToolsCalls.length - 1]!;
		assert.ok(!last.includes(QUESTION_TOOL_NAME), `goal_question must not stay active after a failed draft start (got: ${last.join(",")})`);
		assert.ok(!last.includes(PROPOSE_DRAFT_TOOL_NAME), "propose_goal_draft is codemode-only: never in the declared set");
	} finally {
		f.cleanup();
	}
});

test("L6 control: a SUCCESSFUL draft start leaves the declared tool set unchanged (goal tools diet: question tools are codemode-exposed)", async () => {
	const f = setupWithPi();
	try {
		const before = [...(f.host.activeToolsCalls.at(-1) ?? [])].sort().join(",");
		await f.host.commands.get("goal")!("fix the bug", f.ctx as never);
		const last = f.host.activeToolsCalls[f.host.activeToolsCalls.length - 1]!;
		assert.equal([...last].sort().join(","), before, "a draft start must not move the declared tool list (prefix stability)");
		assert.equal((f.host.tools.get(QUESTION_TOOL_NAME) as { exposure?: string } | undefined)?.exposure, "codemode");
	} finally {
		f.cleanup();
	}
});

test("L1 (D3=A): obs_recall then edit in the same turn — edit is NOT blocked", async () => {
	const f = await setupActiveGoal();
	try {
		assert.equal(await toolCall(f, "obs_recall", { id: "obs-1" }), undefined, "obs_recall passes");
		assert.equal(isBlocked(await toolCall(f, "edit", { path: "a.ts", oldString: "x", newString: "y" })), false, "edit after obs_recall must pass");
	} finally {
		f.cleanup();
	}
});

test("L2 (D3=A): subagent / MCP / codemode and nested read do not lock the turn", async () => {
	const f = await setupActiveGoal();
	try {
		for (const [tool, input, extra] of [
			["subagent", { prompt: "scout" }, {}],
			["mcp__exa__search", { query: "q" }, {}],
			["codemode", { script: "ls" }, {}],
			["read", { path: "notes.txt" }, { parentToolCallId: "c-codemode-1" }],
		] as const) {
			assert.equal(await toolCall(f, tool, input, extra), undefined, `${tool} passes`);
			assert.equal(
				isBlocked(await toolCall(f, "edit", { path: "a.ts", oldString: "x", newString: "y" })),
				false,
				`edit after ${tool} (parentToolCallId=${extra.parentToolCallId ?? "-"}) must pass`,
			);
		}
	} finally {
		f.cleanup();
	}
});

test("L3a: pause_goal SUCCESS locks the turn (edit blocked, get_goal still allowed)", async () => {
	const f = await setupActiveGoal();
	try {
		await f.host.tools.get("pause_goal")!.execute("t-pause", { reason: "missing credentials" }, undefined, undefined, f.ctx as never);
		assert.equal(isBlocked(await toolCall(f, "edit", { path: "a.ts", oldString: "x", newString: "y" })), true, "edit after pause_goal must be blocked");
		assert.equal(await toolCall(f, "get_goal"), undefined, "get_goal stays available after the stop");
	} finally {
		f.cleanup();
	}
});

test("L3a-codemode: after the stop only a codemode script that reaches nothing but get_goal passes", async () => {
	const f = await setupActiveGoal();
	try {
		await f.host.tools.get("pause_goal")!.execute("t-pause", { reason: "missing credentials" }, undefined, undefined, f.ctx as never);
		assert.equal(isBlocked(await toolCall(f, "codemode", { code: "return await tools.get_goal({})" })), false, "a get_goal-only script stays available after the stop");
		assert.equal(isBlocked(await toolCall(f, "codemode", { code: 'return await tools.get_goal({ note: "line\\nbreak" })' })), false, "string escapes inside the argument do not fail the core-only test");
		assert.equal(isBlocked(await toolCall(f, "codemode", { code: "await tools.get_goal({}); await tools.edit({ path: 'a.ts' })" })), true, "a script that also reaches a work tool is blocked");
		assert.equal(isBlocked(await toolCall(f, "codemode", { code: "return await tools.update_goal({ status: 'complete' })" })), true, "the lifecycle verbs stay blocked");
	} finally {
		f.cleanup();
	}
});

test("L3a-neg: a FAILED pause_goal (empty reason) does not lock the turn", async () => {
	const f = await setupActiveGoal();
	try {
		await assert.rejects(
			() => f.host.tools.get("pause_goal")!.execute("t-pause2", { reason: "  " }, undefined, undefined, f.ctx as never),
			/pause_goal requires a non-empty reason/,
		);
		assert.equal(isBlocked(await toolCall(f, "edit", { path: "a.ts", oldString: "x", newString: "y" })), false, "failed pause must not lock the turn");
	} finally {
		f.cleanup();
	}
});

test("L3b: abort_goal SUCCESS locks the turn", async () => {
	const f = await setupActiveGoal();
	try {
		await f.host.tools.get("abort_goal")!.execute("t-abort", { reason: "user abandoned it" }, undefined, undefined, f.ctx as never);
		assert.equal(isBlocked(await toolCall(f, "edit", { path: "a.ts", oldString: "x", newString: "y" })), true, "edit after abort_goal must be blocked");
		assert.equal(await toolCall(f, "get_goal"), undefined, "get_goal stays available after the stop");
	} finally {
		f.cleanup();
	}
});

test("L3c: apply_goal_tweak SUCCESS (after a tweak drafting interview) locks the turn", async () => {
	const f = await setupActiveGoal();
	try {
		await f.commands.startGoalTweakDrafting("", f.ctx as never);
		const res = await f.host.tools.get("apply_goal_tweak")!.execute(
			"t-tweak",
			{ newObjective: "=== Goal ===\nObjective: ship the decoder v2", changeSummary: "scope narrowed" },
			undefined,
			undefined,
			f.ctx as never,
		);
		assert.ok(res, "apply_goal_tweak executes");
		assert.equal(isBlocked(await toolCall(f, "edit", { path: "a.ts", oldString: "x", newString: "y" })), true, "edit after apply_goal_tweak must be blocked");
		assert.equal(await toolCall(f, "get_goal"), undefined, "get_goal stays available after the stop");
	} finally {
		f.cleanup();
	}
});

test("L3d: update_goal=complete with an APPROVED audit locks the turn", async () => {
	const f = await setupActiveGoal({
		auditor: async () => ({ approved: true, disapproved: false, output: "<approved/>", model: "fake-auditor" }),
	});
	try {
		const res = (await f.host.tools.get("update_goal")!.execute("t-complete", { status: "complete", completionSummary: "shipped" }, undefined, undefined, f.ctx as never)) as { terminate?: boolean };
		assert.equal(res.terminate, true, "approved completion terminates the run");
		assert.equal(isBlocked(await toolCall(f, "edit", { path: "a.ts", oldString: "x", newString: "y" })), true, "edit after approved complete must be blocked");
		assert.equal(await toolCall(f, "get_goal"), undefined, "get_goal stays available after the stop");
	} finally {
		f.cleanup();
	}
});

test("L3d-neg: update_goal=complete with a REJECTED audit does not lock the turn", async () => {
	const f = await setupActiveGoal({
		auditor: async () => ({ approved: false, disapproved: true, output: "<disapproved/>", model: "fake-auditor" }),
	});
	try {
		const res = (await f.host.tools.get("update_goal")!.execute("t-complete2", { status: "complete", completionSummary: "not really" }, undefined, undefined, f.ctx as never)) as { content: Array<{ type: string; text: string }> };
		assert.ok(res.content[0]!.text.length > 0 && !/"terminate"|archived/i.test(res.content[0]!.text), "rejection text returned, goal stays open");
		assert.equal(isBlocked(await toolCall(f, "edit", { path: "a.ts", oldString: "x", newString: "y" })), false, "rejected audit must not lock the turn");
	} finally {
		f.cleanup();
	}
});

test("L4: turn_start resets the stop lock", async () => {
	const f = await setupActiveGoal();
	try {
		await f.host.tools.get("pause_goal")!.execute("t-pause3", { reason: "blocked" }, undefined, undefined, f.ctx as never);
		assert.equal(isBlocked(await toolCall(f, "edit", { path: "a.ts", oldString: "x", newString: "y" })), true, "locked right after pause");
		await f.host.fire("turn_start", {}, f.ctx);
		assert.equal(isBlocked(await toolCall(f, "edit", { path: "a.ts", oldString: "x", newString: "y" })), false, "next turn's edit passes again");
	} finally {
		f.cleanup();
	}
});

test("L5a (G3): bash echo is progress-neutral — no nudge reset, no stop lock, following edit passes", async () => {
	const f = await setupActiveGoal();
	try {
		await toolCall(f, "get_goal");
		await toolCall(f, "get_goal");
		const first = (await f.host.tools.get("get_goal")!.execute("g1", {}, undefined, undefined, f.ctx as never)) as { content: Array<{ type: string; text: string }> };
		assert.ok(first.content[0]!.text.includes("[NUDGE]"), "counter at 2 shows the nudge");
		assert.equal(await toolCall(f, "bash", { command: "echo hi" }), undefined, "echo bash passes");
		const second = (await f.host.tools.get("get_goal")!.execute("g2", {}, undefined, undefined, f.ctx as never)) as { content: Array<{ type: string; text: string }> };
		assert.ok(second.content[0]!.text.includes("[NUDGE]"), "echo bash must NOT reset the get_goal reminder counter");
		assert.equal(isBlocked(await toolCall(f, "edit", { path: "a.ts", oldString: "x", newString: "y" })), false, "edit after echo bash passes (no stop lock)");
	} finally {
		f.cleanup();
	}
});

test("L5b (G3): read of .pi/goals/ is progress-neutral — no nudge reset, no stop lock", async () => {
	const f = await setupActiveGoal();
	try {
		await toolCall(f, "get_goal");
		await toolCall(f, "get_goal");
		await toolCall(f, "read", { path: ".pi/goals/x.md" });
		const after = (await f.host.tools.get("get_goal")!.execute("g3", {}, undefined, undefined, f.ctx as never)) as { content: Array<{ type: string; text: string }> };
		assert.ok(after.content[0]!.text.includes("[NUDGE]"), "goal-file read must NOT reset the get_goal reminder counter");
		assert.equal(isBlocked(await toolCall(f, "edit", { path: "a.ts", oldString: "x", newString: "y" })), false, "edit after goal-file read passes (no stop lock)");
	} finally {
		f.cleanup();
	}
});

test("L7 (D3=A): a run that only called obs_recall still queues an agent_end continuation", async () => {
	const f = await setupActiveGoal();
	try {
		await toolCall(f, "obs_recall", { id: "obs-7" });
		await f.host.fire("turn_end", { message: { role: "assistant", content: [{ type: "text", text: "recalled context" }] } }, f.ctx);
		await f.host.fire("agent_end", { messages: [] }, f.ctx);
		const nudgeDeadline = Date.now() + 2000;
		while (f.host.sentMessages.filter((m) => m.message.customType === "pi-goal-event").length === 0 && Date.now() < nudgeDeadline) await new Promise((r) => setTimeout(r, 5));
		const followUps = f.host.sentMessages.filter((m) => m.message.customType === "pi-goal-event");
		assert.ok(followUps.length >= 1, "agent_end continuation must still fire (loop rhythm unchanged by D3=A)");
	} finally {
		f.cleanup();
	}
});
