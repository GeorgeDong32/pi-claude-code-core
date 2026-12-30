import assert from "node:assert/strict";
import test from "node:test";

import { coreBus, resetCoreBusForTests } from "../../bus.ts";
import { createGoalCommands } from "../../goal/goal-commands.ts";
import type { GoalLifecycle } from "../../goal/goal-lifecycle.ts";
import { isGoalOccupyingSession, isLoopOccupyingSession, LOOP_MUTEX_MESSAGE, GOAL_MUTEX_MESSAGE } from "../../../lib/session-exclusivity.ts";
import { createLoopScheduler } from "../scheduler.ts";
import { ManualClock, makeCtx, freshRegistry } from "./support/harness.ts";
import type { CoreSnapshot } from "../../../types/index.d.mts";

function snap(partial: Partial<CoreSnapshot>): CoreSnapshot {
	return {
		version: 2,
		revision: 0,
		modes: { mode: "", workingStats: null },
		effort: { level: null, source: "model-default" },
		goal: { active: false, summary: null },
		review: { status: "idle", lastRunAt: null },
		...partial,
	} as CoreSnapshot;
}

test("isGoalOccupyingSession covers focused active, paused and drafting; not complete/absent", () => {
	assert.equal(isGoalOccupyingSession(snap({ goal: { active: true, summary: "x" } })), true, "focused active");
	assert.equal(isGoalOccupyingSession(snap({ goal: { active: true, paused: true, summary: "x" } })), true, "focused paused still active:true");
	assert.equal(isGoalOccupyingSession(snap({ goal: { active: false, drafting: true, summary: null } })), true, "drafting");
	assert.equal(isGoalOccupyingSession(snap({ goal: { active: false, summary: null } })), false, "no goal");
	assert.equal(isGoalOccupyingSession(snap({ goal: { active: false, summary: "archived" } })), false, "complete/aborted focus");
});

test("isLoopOccupyingSession counts active and paused jobs; empty/absent loop is free", () => {
	assert.equal(isLoopOccupyingSession(snap({})), false, "absent loop channel (old core)");
	assert.equal(isLoopOccupyingSession(snap({ loop: { active: false, activeCount: 0, pausedCount: 0, nextFireAt: null, summary: null, jobs: [] } })), false, "empty loop");
	assert.equal(isLoopOccupyingSession(snap({ loop: { active: true, activeCount: 2, pausedCount: 0, nextFireAt: 1, summary: "x", jobs: [] } })), true);
	assert.equal(isLoopOccupyingSession(snap({ loop: { active: false, activeCount: 0, pausedCount: 3, nextFireAt: null, summary: "x", jobs: [] } })), true, "paused loops occupy too");
});

test("loop-side create/resume are refused while a goal occupies the session", () => {
	freshRegistry();
	const clock = new ManualClock();
	const ctx = makeCtx({ idle: true }) as never;
	const scheduler = createLoopScheduler({
		clock,
		ui: { sync: () => {}, clear: () => {}, stop: () => {}, dispose: () => {} },
		api: { sendMessage: () => {}, sendUserMessage: () => {} },
		notify: () => {},
		publish: () => {},
		hasBlockingGoal: () => true,
		isSubagentChild: () => false,
	});
	const created = scheduler.createJob({
		prompt: "check ci",
		plan: { kind: "interval", intervalMs: 300_000, schedule: "every 5m", humanSchedule: "every 5m" },
		recurring: true,
		runImmediately: false,
	}, ctx);
	assert.ok(!created.ok);
	assert.equal(created.ok === false ? created.error : "", GOAL_MUTEX_MESSAGE);
	const resumed = scheduler.resume("lp-1", ctx);
	assert.ok(!resumed.ok);
});

function goalCommandsHarness(loopOccupies: boolean): { handlers: Map<string, (args: string, ctx: unknown) => Promise<void>>; drain: () => Array<{ msg: string; level: string }>; ctx: Record<string, unknown> } {
	const handlers = new Map<string, (args: string, ctx: unknown) => Promise<void>>();
	const drain = (): Array<{ msg: string; level: string }> => {
		const queue = (coreBus().snapshot().notifications ?? []) as Array<{ id: number; level: "info" | "warning" | "error"; msg: string }>;
		resetCoreBusForTests();
		return queue.map(({ level, msg }) => ({ msg, level }));
	};
	const lifecycle = {
		focused: () => null,
		focusedId: null,
		pool: new Map(),
		isDrafting: false,
		confirmationIntent: null,
		tweakDraftingFor: null,
		handle: () => undefined,
		activate: () => undefined,
		focus: () => undefined,
	} as unknown as GoalLifecycle;
	const ctx = {
		cwd: "/tmp",
		hasUI: false,
		ui: { notify: () => {}, select: async () => undefined, confirm: async () => false },
		isIdle: () => true,
		hasPendingMessages: () => false,
		sessionManager: { getBranch: () => [], getEntries: () => [] },
	};
	const pi = {
		registerCommand: (name: string, def: { handler: (args: string, ctx: unknown) => Promise<void> }) => {
			handlers.set(name, def.handler);
		},
		sendMessage: () => {},
		appendEntry: () => {},
	} as never;
	createGoalCommands(pi, {
		lifecycle,
		isLoopOccupying: () => loopOccupies,
		reconcileFocusedGoalFromDisk: () => true,
		syncGoalPromptFromDisk: () => false,
		persist: () => {},
		syncGoalTools: () => {},
		updateUI: () => {},
		openGoals: () => [],
		goalForDisplay: () => null,
		clearContinuationState: () => {},
		clearActiveAccounting: () => {},
		armFocusedContinuation: () => {},
		queueContinuation: () => {},
		replaceGoal: () => {},
		pauseActiveGoal: () => {},
		setPendingResumeNote: () => {},
		resetErrorStreak: () => {},
	});
	return { drain, handlers, ctx };
}

test("goal-side creation/focus/resume commands are refused while loops occupy the session", async () => {
	resetCoreBusForTests();
	const h = goalCommandsHarness(true);
	await h.handlers.get("goals")!("ship the thing", h.ctx);
	await h.handlers.get("goals-set")!("ship the thing", h.ctx);
	await h.handlers.get("goal-focus")!("", h.ctx);
	await h.handlers.get("goal-resume")!("", h.ctx);
	await h.handlers.get("goal")!("ship the thing", h.ctx);
	const notes = h.drain();
	for (const n of notes) {
		assert.equal(n.msg, LOOP_MUTEX_MESSAGE);
		assert.equal(n.level, "warning");
	}
	assert.equal(notes.length, 5, "all five entry points refused, including /goal <topic>");
});

test("read-only goal queries still work while loops occupy the session", async () => {
	resetCoreBusForTests();
	const h = goalCommandsHarness(true);
	await h.handlers.get("goal")!("", h.ctx);
	const messages = h.drain().map((n) => n.msg);
	assert.ok(messages.every((msg) => msg !== LOOP_MUTEX_MESSAGE), "bare /goal (status) is not gated");
});

test("goal-side gates are open once loops are gone", async () => {
	resetCoreBusForTests();
	const h = goalCommandsHarness(false);
	await h.handlers.get("goal-focus")!("", h.ctx);
	assert.ok(h.drain().every((n) => n.msg !== LOOP_MUTEX_MESSAGE));
});

test("propose_goal_draft is refused while loops occupy the session (AC-09)", async () => {
	resetCoreBusForTests();
	const tools = new Map<string, { name: string; execute: (id: string, params: Record<string, unknown>, signal: undefined, onUpdate: undefined, ctx: never) => Promise<{ content: Array<{ text: string }>; details?: { blocked?: string }; isError?: boolean }> }>();
	const pi = {
		registerTool: (tool: { name: string; execute: never }) => {
			tools.set(tool.name, tool as never);
		},
	} as never;
	const { registerGoalTools } = await import("../../goal/goal-tools.ts");
	const lifecycle = {
		focused: () => null,
		isDrafting: false,
		confirmationIntent: null,
		handle: () => undefined,
	} as unknown as GoalLifecycle;
	registerGoalTools(pi, {
		lifecycle,
		isLoopOccupying: () => true,
		reconcileFocusedGoalFromDisk: () => true,
		syncGoalPromptFromDisk: () => false,
		syncGoalTools: () => {},
		goalForDisplay: () => null,
		openGoals: () => [],
		getRunningGoalId: () => null,
		accountProgress: () => {},
		replaceGoal: () => {},
		pendingAchievement: { flush: () => null, arm: () => {} },
	} as never);
	const propose = tools.get("propose_goal_draft")!;
	const result = await propose.execute("t1", { objective: "Ship it:\n[C1] evidence" }, undefined, undefined, { hasUI: false } as never);
	assert.equal(result.isError, true, "the draft proposal is refused");
	assert.equal(result.details!.blocked, "loops");
	assert.ok(String(result.content[0]!.text).includes(LOOP_MUTEX_MESSAGE));
});
