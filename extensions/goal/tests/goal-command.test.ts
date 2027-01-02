import assert from "node:assert/strict";
import test from "node:test";

import { coreBus, resetCoreBusForTests } from "../../bus.ts";
import { createGoalCommands } from "../goal-commands.ts";
import type { GoalLifecycle } from "../goal-lifecycle.ts";
import type { GoalRecord } from "../goal-record.ts";
import { createCorePanelRegistry, registerCorePanelCommand } from "../../core-panel.ts";
import { LOOP_MUTEX_MESSAGE } from "../../../lib/session-exclusivity.ts";

type Def = { handler: (args: string, ctx: unknown) => Promise<void>; getArgumentCompletions?: (prefix: string) => Array<{ value: string }> };

function harness(opts: { goal: "none" | "paused" | "active"; loop?: boolean }) {
	resetCoreBusForTests();
	const calls: string[] = [];
	const sent: Array<{ customType: string; details?: { kind?: string; objective?: string } }> = [];
	const goal = opts.goal === "none" ? null : ({ id: "g1", objective: "ship it", status: opts.goal, autoContinue: opts.goal === "active" } as unknown as GoalRecord);
	const lifecycle = {
		focused: () => goal,
		focusedId: goal ? "g1" : null,
		pool: new Map(),
		get isDrafting() {
			return false;
		},
		confirmationIntent: null,
		handle: (e: { tag: string; kind?: string; topic?: string }) => {
			calls.push(`handle:${e.tag}${e.kind ? `:${e.kind}` : ""}${e.topic ? `:${e.topic}` : ""}`);
		},
		resume: () => calls.push("resume"),
		terminate: (kind: string, _ctx: unknown, o?: { note?: string }) => {
			calls.push(`terminate:${kind}${o?.note ? `:${o.note}` : ""}`);
			return { record: goal };
		},
	} as unknown as GoalLifecycle;
	const defs = new Map<string, Def>();
	const pi = {
		registerCommand: (name: string, def: Def) => void defs.set(name, def),
		sendMessage: (message: { customType: string; details?: { kind?: string; objective?: string } }) => sent.push(message),
	} as never;
	const corePanel = createCorePanelRegistry();
	createGoalCommands(pi, {
		lifecycle,
		isLoopOccupying: () => opts.loop === true,
		reconcileFocusedGoalFromDisk: () => true,
		syncGoalPromptFromDisk: () => false,
		persist: () => {},
		syncGoalTools: () => {},
		updateUI: () => {},
		openGoals: () => (goal ? [goal] : []) as GoalRecord[],
		goalForDisplay: () => goal as GoalRecord | null,
		clearContinuationState: () => calls.push("clear-continuation"),
		clearActiveAccounting: () => calls.push("clear-accounting"),
		armFocusedContinuation: () => calls.push("arm"),
		queueContinuation: (_ctx: unknown, force?: boolean) => calls.push(`queue:${force}`),
		pauseActiveGoal: (_ctx: unknown, note?: string) => calls.push(`pause:${note ?? ""}`),
		setPendingResumeNote: (note: string | null) => calls.push(`resume-note:${note ?? ""}`),
		resetErrorStreak: () => calls.push("reset-streak"),
	}, corePanel);
	const goalCommands = [...defs.keys()];
	registerCorePanelCommand(pi, corePanel);
	const ctx = { cwd: "/tmp", hasUI: false, ui: {}, isIdle: () => true } as never;
	const notes = () => {
		const queue = (coreBus().snapshot().notifications ?? []) as ReadonlyArray<{ msg: string; level: string }>;
		resetCoreBusForTests();
		return queue.map((n) => `${n.level}:${n.msg}`);
	};
	return { defs, goalCommands, calls, sent, ctx, notes, goal };
}

test("/goal is the only top-level command the goal module registers; goal-settings lives under /core", () => {
	const h = harness({ goal: "none" });
	assert.deepEqual(h.goalCommands, ["goal"]);
	const core = h.defs.get("core");
	assert.ok(core);
	assert.deepEqual(core.getArgumentCompletions?.("").map((c) => c.value), ["goal-settings"]);
});

test("/goal <topic> starts the drafting discussion and sends the goal event", async () => {
	const h = harness({ goal: "none" });
	await h.defs.get("goal")!.handler("  ship the decoder  ", h.ctx);
	assert.deepEqual(h.calls, ["clear-continuation", "clear-accounting", "handle:draft-start:goal:ship the decoder"]);
	assert.equal(h.sent.length, 1);
	assert.equal(h.sent[0]!.customType, "pi-goal-event");
	assert.equal(h.sent[0]!.details?.kind, "drafting");
	assert.equal(h.sent[0]!.details?.objective, "ship the decoder");
	assert.match(h.notes().at(-1) ?? "", /Goal intent discussion started: ship the decoder/);
});

test("/goal pause [note] pauses the focused goal and carries the note", async () => {
	const h = harness({ goal: "active" });
	await h.defs.get("goal")!.handler("pause", h.ctx);
	assert.deepEqual(h.calls, ["pause:"]);
	h.calls.length = 0;
	await h.defs.get("goal")!.handler("pause waiting for the API key", h.ctx);
	assert.deepEqual(h.calls, ["pause:waiting for the API key"]);
});

test("/goal resume [note] resumes a paused goal; a running loop refuses it", async () => {
	const h = harness({ goal: "paused" });
	await h.defs.get("goal")!.handler("resume keep going", h.ctx);
	assert.deepEqual(h.calls, ["reset-streak", "resume", "resume-note:keep going", "queue:true"]);
	assert.match(h.notes().at(-1) ?? "", /Goal resumed \(note attached to the next checkpoint\)\./);
	const blocked = harness({ goal: "paused", loop: true });
	await blocked.defs.get("goal")!.handler("resume", blocked.ctx);
	assert.deepEqual(blocked.calls, []);
	assert.deepEqual(blocked.notes(), [`warning:${LOOP_MUTEX_MESSAGE}`]);
});

test("/goal clear [note] terminates with kind clear and carries the note", async () => {
	const h = harness({ goal: "paused" });
	await h.defs.get("goal")!.handler("clear not needed any more", h.ctx);
	assert.deepEqual(h.calls, ["terminate:clear:not needed any more", "handle:draft-applied:goal"]);
	assert.match(h.notes().at(-1) ?? "", /Goal cleared and archived\./);
});

test("bare /goal shows the status; with no goal it points at /goal <topic>", async () => {
	const h = harness({ goal: "none" });
	await h.defs.get("goal")!.handler("", h.ctx);
	assert.deepEqual(h.calls, []);
	assert.match(h.notes().at(-1) ?? "", /No goal is set\. Use \/goal <topic>/);
});

test("/goal completes pause, resume and clear as its first token", () => {
	const h = harness({ goal: "none" });
	const complete = h.defs.get("goal")!.getArgumentCompletions!;
	assert.deepEqual(complete("").map((c) => c.value), ["pause", "resume", "clear"]);
	assert.deepEqual(complete("c").map((c) => c.value), ["clear"]);
});
