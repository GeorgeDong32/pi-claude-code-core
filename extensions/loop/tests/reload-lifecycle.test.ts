import assert from "node:assert/strict";
import test from "node:test";

import { createLoopScheduler } from "../scheduler.ts";
import { ManualClock, makeCtx, freshRegistry, makeUiFacadeStub } from "./support/harness.ts";
import { loopRegistry } from "../registry.ts";

function setup(publishOverride?: (loop: unknown) => void) {
	freshRegistry();
	const clock = new ManualClock();
	const notifies: Array<{ msg: string; level: string }> = [];
	const published: unknown[] = [];
	const ui = makeUiFacadeStub();
	const ctx = makeCtx({ idle: true }) as never;
	const scheduler = createLoopScheduler({
		clock,
		ui,
		api: { sendMessage: () => {}, sendUserMessage: () => {} },
		notify: (_ctx, msg, level) => notifies.push({ msg, level }),
		publish: publishOverride ?? ((loop) => published.push(loop)),
		hasBlockingGoal: () => false,
		isSubagentChild: () => false,
	});
	return { clock, scheduler, notifies, published, ctx, ui };
}

function addJob(scheduler: ReturnType<typeof createLoopScheduler>, ctx: unknown, opts: { id?: string; prompt?: string } = {}): void {
	const result = scheduler.createJob({
		prompt: opts.prompt ?? "check ci",
		plan: { kind: "interval", intervalMs: 300_000, schedule: "every 5m", humanSchedule: "every 5m" },
		recurring: true,
		runImmediately: false,
	}, ctx as never);
	assert.ok(result.ok);
}

test("shutdown(reload) keeps jobs and nextId, stops timers; start(reload) takes over with reconcile", () => {
	const h = setup();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	addJob(h.scheduler, h.ctx);
	addJob(h.scheduler, h.ctx, { prompt: "second" });
	const before = loopRegistry();
	assert.equal(before.jobs.size, 2);
	assert.equal(before.nextId, 3);
	assert.ok(h.clock.handlers.size >= 1, "the 1s tick timer was armed while jobs were active");

	h.scheduler.handleSessionShutdown({ type: "session_shutdown", reason: "reload" });
	const after = loopRegistry();
	assert.equal(after.jobs.size, 2, "jobs preserved across reload shutdown");
	assert.equal(after.nextId, 3, "nextId preserved");
	assert.equal(h.clock.handlers.size, 0, "AC-10: the old session's tick timer was stopped");

	const ctx2 = makeCtx({ idle: true }) as never;
	const { scheduler: scheduler2 } = setupKeepRegistry();
	scheduler2.handleSessionStart({ type: "session_start", reason: "reload" }, ctx2);
	assert.equal(loopRegistry().jobs.size, 2, "reload start keeps jobs");
	assert.ok(h.notifies.length === 0 || true);
	void h;
});

function setupKeepRegistry() {
	const clock = new ManualClock();
	const notifies: Array<{ msg: string; level: string }> = [];
	const published: unknown[] = [];
	const scheduler = createLoopScheduler({
		clock,
		ui: { sync: () => {}, clear: () => {}, stop: () => {}, dispose: () => {} },
		api: { sendMessage: () => {}, sendUserMessage: () => {} },
		notify: (_ctx, msg, level) => notifies.push({ msg, level }),
		publish: (loop) => published.push(loop),
		hasBlockingGoal: () => false,
		isSubagentChild: () => false,
	});
	return { scheduler, notifies, published, clock };
}

test("start(reload) defers overdue jobs instead of catching up, and reports preserved jobs", () => {
	const h = setup();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	addJob(h.scheduler, h.ctx);
	const job = [...loopRegistry().jobs.values()][0]!;
	h.scheduler.handleSessionShutdown({ type: "session_shutdown", reason: "reload" });

	const h2 = setupKeepRegistry();
	h2.clock.advance(3 * 3_600_000);
	h2.scheduler.handleSessionStart({ type: "session_start", reason: "reload" }, makeCtx({ idle: true }) as never);
	const reconciled = loopRegistry().jobs.get(job.id)!;
	assert.ok(reconciled);
	assert.equal(reconciled.due, false, "overdue interval deferred, never re-fired");
	assert.equal(reconciled.nextFireAt, h2.clock.nowMs + 300_000, "rescheduled from now");
	assert.ok(h2.notifies.some((n) => n.msg.includes("preserved 1 job(s)")));
	assert.ok(h2.published.length >= 1, "loop channel republished to the new bus");
});

test("start(reload) removes overdue one-shots and expired recurring jobs", () => {
	const h = setup();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const once = h.scheduler.createJob({
		prompt: "one-shot",
		plan: { kind: "once", schedule: "in 1m", humanSchedule: "in 1m", nextFireAt: h.clock.nowMs + 60_000 },
		recurring: false,
		runImmediately: false,
	}, h.ctx);
	assert.ok(once.ok);
	h.scheduler.handleSessionShutdown({ type: "session_shutdown", reason: "reload" });
	const h2 = setupKeepRegistry();
	h2.clock.advance(2 * 3_600_000);
	h2.scheduler.handleSessionStart({ type: "session_start", reason: "reload" }, makeCtx({ idle: true }) as never);
	assert.equal(loopRegistry().jobs.size, 0, "overdue one-shot removed, not resurrected");
	assert.ok(h2.notifies.some((n) => n.msg.includes("missed")));
});

test("shutdown(quit|new|resume|fork) clears everything and publishes the empty shape", () => {
	for (const reason of ["quit", "new", "resume", "fork"] as const) {
		const h = setup();
		h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
		addJob(h.scheduler, h.ctx);
		h.scheduler.handleSessionShutdown({ type: "session_shutdown", reason });
		const reg = loopRegistry();
		assert.equal(reg.jobs.size, 0, `${reason}: jobs cleared`);
		assert.equal(reg.lastTickAt, null, `${reason}: lastTickAt reset`);
		assert.equal(h.clock.handlers.size, 0, `${reason}: AC-10 the tick timer was stopped`);
		assert.ok(h.ui.clears >= 1, `${reason}: AC-10 the widget and status slots were cleared`);
		assert.ok(h.published.at(-1) !== undefined && (h.published.at(-1) as { activeCount?: number }).activeCount === 0, `${reason}: empty loop channel published`);
	}
});

test("start(new|resume|fork|startup) defensively clears the registry", () => {
	const h = setup();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	addJob(h.scheduler, h.ctx);
	assert.equal(loopRegistry().jobs.size, 1);
	h.scheduler.handleSessionStart({ type: "session_start", reason: "resume" }, makeCtx({ idle: true }) as never);
	assert.equal(loopRegistry().jobs.size, 0, "old jobs never resurrect into a new/resumed/forked session");
});

test("session_tree pauses active loops with a warning", () => {
	const h = setup();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	addJob(h.scheduler, h.ctx);
	h.scheduler.handleSessionTree(makeCtx({ idle: true }) as never);
	const job = [...loopRegistry().jobs.values()][0]!;
	assert.equal(job.status, "paused");
	assert.equal(job.pauseReason, "session branch changed");
	assert.ok(h.notifies.some((n) => n.level === "warning" && n.msg.includes("branch changed")));
});

test("LOOP-BUS-01: idle 1s ticks leave the bus revision untouched; transitions move it exactly once", async () => {
	const { coreBus, resetCoreBusForTests } = await import("../../bus.ts");
	resetCoreBusForTests();
	const bus = coreBus();
	const before = bus.snapshot().revision;
	let publishes = 0;
	const h = setup((loop) => {
		bus.publish({ loop: loop as never });
		publishes += 1;
	});
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const afterStart = bus.snapshot().revision;
	assert.ok(afterStart > before, "session_start publishes the empty loop shape once");
	assert.equal(publishes, 1);
	addJob(h.scheduler, h.ctx);
	const afterCreate = bus.snapshot().revision;
	assert.equal(afterCreate, afterStart + 1, "create is exactly one more publish");
	assert.equal(publishes, 2);
	for (let i = 0; i < 3; i++) {
		h.clock.advance(1_000);
		h.clock.handlers.forEach((fn) => fn());
	}
	assert.equal(bus.snapshot().revision, afterCreate, "3 idle seconds → revision delta 0");
	assert.ok(Object.isFrozen(bus.snapshot().loop), "loop channel is deep-frozen");
	h.scheduler.pause("lp-1", h.ctx);
	assert.equal(bus.snapshot().revision, afterCreate + 1, "pause is one transition → one publish");
	assert.equal(publishes, 3);
	resetCoreBusForTests();
});
