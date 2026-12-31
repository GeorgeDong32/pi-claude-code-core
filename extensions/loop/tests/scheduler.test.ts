import assert from "node:assert/strict";
import test from "node:test";

import { createLoopScheduler } from "../scheduler.ts";
import { ManualClock, makeCtx, freshRegistry, type LoopHarnessOptions } from "./support/harness.ts";

function harness(opts: LoopHarnessOptions = {}) {
	freshRegistry();
	const clock = new ManualClock();
	const sent: Array<{ message: Record<string, unknown>; opts?: unknown }> = [];
	const userMessages: Array<{ text: string; opts?: unknown }> = [];
	const notifies: Array<{ msg: string; level: string }> = [];
	const published: unknown[] = [];
	const ctx = makeCtx({ idle: opts.idle ?? true, pending: opts.pending ?? false }) as never;
	const scheduler = createLoopScheduler({
		clock,
		ui: { sync: () => {}, clear: () => {}, stop: () => {}, dispose: () => {} },
		api: {
			sendMessage: (message, o) => sent.push({ message: message as Record<string, unknown>, opts: o }),
			sendUserMessage: (content, o) => userMessages.push({ text: content, opts: o }),
		},
		notify: (_ctx, msg, level) => notifies.push({ msg, level }),
		publish: (loop) => published.push(loop),
		hasBlockingGoal: () => opts.hasBlockingGoal ?? false,
		isSubagentChild: () => opts.subagentChild ?? false,
	});
	return { clock, scheduler, sent, userMessages, notifies, published, ctx };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 80));

function stepSeconds(clock: ManualClock, seconds: number): void {
	for (let i = 0; i < seconds; i++) {
		clock.advance(1_000);
		clock.handlers.forEach((fn) => fn());
	}
}

function intervalSpec(prompt = "check ci", intervalMs = 300_000) {
	return {
		prompt,
		plan: { kind: "interval" as const, intervalMs, schedule: "every 5m", humanSchedule: "every 5m" },
		recurring: true,
		runImmediately: true,
	};
}

function onceSpec(_delayMs = 60_000) {
	return {
		prompt: "remind me",
		plan: { kind: "once" as const, schedule: "in 1m", humanSchedule: "in 1m", nextFireAt: 0 },
		recurring: false,
		runImmediately: false,
	};
}

test("interval with runImmediately dispatches the first run at once and stays scheduled", () => {
	const h = harness();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const created = h.scheduler.createJob(intervalSpec(), h.ctx);
	assert.ok(created.ok);
	assert.equal(h.sent.length, 1);
	const message = h.sent[0]!.message;
	assert.equal(message.customType, "cc-core-loop-tick");
	assert.equal(message.display, true);
	assert.ok(String(message.content).startsWith('[LOOP TICK id=lp-1 schedule="every 5m" run=1]'));
	const job = h.scheduler.jobs()[0]!;
	assert.equal(job.runCount, 1);
	assert.equal(job.due, false);
	assert.equal(job.nextFireAt, h.clock.nowMs + 300_000);
	assert.equal(h.scheduler.jobs().length, 1, "recurring job stays");
});

test("busy session defers dispatch until idle (due flag)", () => {
	const h = harness({ idle: false });
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const created = h.scheduler.createJob(intervalSpec(), h.ctx);
	assert.ok(created.ok);
	assert.equal(h.sent.length, 0, "busy: nothing dispatched");
	assert.equal(h.scheduler.jobs()[0]!.due, true);
	assert.equal(h.published.length >= 1, true, "create published the loop channel");
});

test("goal mutex: creation refused; due jobs wait while a goal blocks, resume after", () => {
	const h = harness({ hasBlockingGoal: true });
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const refused = h.scheduler.createJob(intervalSpec(), h.ctx);
	assert.ok(!refused.ok);
	assert.match(refused.ok === false ? refused.error : "", /goal is active or focused/);

	let goalBlocks = false;
	let sent2 = 0;
	freshRegistry();
	const clock = new ManualClock();
	const ctx = makeCtx({ idle: true }) as never;
	const scheduler = createLoopScheduler({
		clock,
		ui: { sync: () => {}, clear: () => {}, stop: () => {}, dispose: () => {} },
		api: { sendMessage: () => { sent2 += 1; }, sendUserMessage: () => {} },
		notify: () => {},
		publish: () => {},
		hasBlockingGoal: () => goalBlocks,
		isSubagentChild: () => false,
	});
	scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, ctx);
	const created = scheduler.createJob({ ...intervalSpec(), runImmediately: false }, ctx);
	assert.ok(created.ok);
	goalBlocks = true;
	stepSeconds(clock, 400);
	assert.equal(sent2, 0, "no dispatch while a goal occupies the session");
	goalBlocks = false;
	stepSeconds(clock, 1);
	assert.equal(sent2, 1, "dispatch resumes once the goal is gone");
});

test("createJob refuses in subagent children and over the MAX_JOBS cap", () => {
	{
		const h = harness({ subagentChild: true });
		const created = h.scheduler.createJob(intervalSpec(), h.ctx);
		assert.ok(!created.ok);
		assert.match(created.ok === false ? created.error : "", /subagent/);
	}
	{
		const h = harness();
		h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
		let last;
		for (let i = 0; i < 10; i++) {
			h.clock.advance(1000);
			last = h.scheduler.createJob(intervalSpec(`job ${i}`), h.ctx);
		}
		assert.ok(last && last.ok);
		const overflow = h.scheduler.createJob(intervalSpec("one too many"), h.ctx);
		assert.ok(!overflow.ok);
		assert.match(overflow.ok === false ? overflow.error : "", /max 10/);
	}
});

test("FIFO: several due jobs dispatch one at a time", () => {
	const h = harness();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	for (const prompt of ["a", "b", "c"]) {
		h.scheduler.createJob(intervalSpec(prompt, 300_000), h.ctx);
	}
	assert.equal(h.sent.length, 1, "one dispatch synchronously at create");
	assert.ok(String(h.sent[0]!.message.content).includes("[LOOP TICK id=lp-1"));
	h.scheduler.handleAgentStart();
	h.scheduler.handleAgentEnd({ type: "agent_end", messages: [{ role: "assistant", stopReason: "stop" }] } as never, h.ctx);
	stepSeconds(h.clock, 5);
	assert.equal(h.sent.length, 2, "released window dispatches exactly one due job");
	assert.ok(String(h.sent[1]!.message.content).includes("[LOOP TICK id=lp-2"), "earliest createdAt wins among due jobs (FIFO)");
	stepSeconds(h.clock, 60);
	assert.equal(h.sent.length, 2, "an in-flight loop run blocks the next dispatch");
	h.scheduler.handleAgentEnd({ type: "agent_end", messages: [{ role: "assistant", stopReason: "stop" }] } as never, h.ctx);
	stepSeconds(h.clock, 2);
	assert.equal(h.sent.length, 3, "next window dispatches the next due job");
	assert.ok(String(h.sent[2]!.message.content).includes("[LOOP TICK id=lp-3"));
});

test("sleep jump: missed triggers never catch up", () => {
	const h = harness();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const interval = h.scheduler.createJob({ ...intervalSpec(), runImmediately: false }, h.ctx);
	const once = h.scheduler.createJob({ ...onceSpec(), plan: { kind: "once", schedule: "in 1m", humanSchedule: "in 1m", nextFireAt: h.clock.nowMs + 60_000 } }, h.ctx);
	assert.ok(interval.ok && once.ok);
	h.sent.length = 0;
	h.notifies.length = 0;
	h.clock.advance(3 * 3_600_000);
	h.clock.handlers.forEach((fn) => fn());
	assert.equal(h.sent.length, 0, "0 catch-up dispatches after sleep");
	const intervalJob = h.scheduler.jobs().find((job) => job.kind === "interval")!;
	assert.ok(intervalJob);
	assert.equal(intervalJob.due, false);
	assert.equal(intervalJob.nextFireAt, h.clock.nowMs + 300_000, "interval reschedules from now");
	assert.equal(h.scheduler.jobs().some((job) => job.kind === "once"), false, "missed one-shot removed");
	assert.ok(h.notifies.some((n) => n.msg.includes("missed") || n.msg.includes("skipped")));
});

test("cron busy grace: a slot missed by more than 120s is skipped, not run", () => {
	const h = harness({ idle: false });
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const cronNext = h.clock.nowMs + 10_000;
	const created = h.scheduler.createJob({
		prompt: "cron check",
		plan: { kind: "cron", cron: "*/5 * * * *", schedule: "*/5 * * * *", humanSchedule: "every 5m", nextFireAt: cronNext },
		recurring: true,
		runImmediately: false,
	}, h.ctx);
	assert.ok(created.ok);
	assert.equal(h.sent.length, 0);
	stepSeconds(h.clock, 131);
	const job = h.scheduler.jobs()[0]!;
	assert.equal(job.due, false, "over-grace cron slot skipped");
	assert.ok(job.nextFireAt !== null && job.nextFireAt > h.clock.nowMs, "next slot recomputed");
	assert.ok(h.notifies.some((n) => n.msg.includes("missed its cron slot")));
});

test("agent_end: aborted pauses the loop; two consecutive errors pause; success resets the counter", () => {
	const h = harness();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	h.scheduler.createJob(intervalSpec(), h.ctx);
	const job = h.scheduler.jobs()[0]!;

	const abortedMessage = { role: "assistant", stopReason: "aborted" };
	h.scheduler.handleAgentEnd({ type: "agent_end", messages: [abortedMessage] } as never, h.ctx);
	assert.equal(job.status, "paused");
	assert.equal(job.pauseReason, "interrupted by user");
	assert.ok(h.notifies.some((n) => n.msg.includes("interrupted by user")));

	h.scheduler.resume("lp-1", h.ctx);
	assert.equal(job.status, "active");

	const errorMessage = { role: "assistant", stopReason: "error", errorMessage: "boom" };
	let run = h.scheduler.runNow("lp-1", h.ctx);
	assert.ok(run.ok);
	h.scheduler.handleAgentEnd({ type: "agent_end", messages: [errorMessage] } as never, h.ctx);
	assert.equal(job.status, "active", "first error does not pause");
	assert.equal(job.consecutiveErrors, 1);
	run = h.scheduler.runNow("lp-1", h.ctx);
	assert.ok(run.ok);
	h.scheduler.handleAgentEnd({ type: "agent_end", messages: [errorMessage] } as never, h.ctx);
	assert.equal(job.status, "paused");
	assert.ok(job.pauseReason!.startsWith("provider error: boom"));
	assert.ok(h.notifies.some((n) => n.msg.includes("consecutive errors")));

	h.scheduler.resume("lp-1", h.ctx);
	run = h.scheduler.runNow("lp-1", h.ctx);
	assert.ok(run.ok);
	h.scheduler.handleAgentEnd({ type: "agent_end", messages: [{ role: "assistant", stopReason: "stop" }] } as never, h.ctx);
	assert.equal(job.consecutiveErrors, 0, "success resets the counter");
	assert.equal(job.status, "active");
});

test("maxRuns: the loop is removed after the last run", () => {
	const h = harness();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const created = h.scheduler.createJob({ ...intervalSpec(), maxRuns: 1 }, h.ctx);
	assert.ok(created.ok);
	assert.equal(h.scheduler.jobs().length, 0, "one-shot-by-max loop removed right after dispatch");
	assert.ok(h.notifies.some((n) => n.msg.includes("finished (1/1 runs)")));
});

test("compaction gates dispatch and releases afterwards", async () => {
	const h = harness();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	h.scheduler.createJob(intervalSpec(), h.ctx);
	assert.equal(h.sent.length, 1);
	h.scheduler.handleAgentStart();
	h.scheduler.handleAgentEnd({ type: "agent_end", messages: [{ role: "assistant", stopReason: "stop" }] } as never, h.ctx);
	h.scheduler.setCompacting(true);
	stepSeconds(h.clock, 400);
	assert.equal(h.sent.length, 1, "no dispatch while compacting");
	h.scheduler.setCompacting(false);
	await flush();
	assert.equal(h.sent.length, 2, "due job dispatched after compaction ends");
});

test("expiry: recurring jobs older than 7d are removed on tick", () => {
	const h = harness();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const created = h.scheduler.createJob({ ...intervalSpec(), runImmediately: false }, h.ctx);
	assert.ok(created.ok);
	h.clock.advance(7 * 86_400_000 + 1_000);
	h.clock.handlers.forEach((fn) => fn());
	assert.equal(h.scheduler.jobs().length, 0);
	assert.ok(h.notifies.some((n) => n.msg.includes("expired")));
});

test("host dispatch throw is fail-open: job stays due for retry", () => {
	freshRegistry();
	const clock = new ManualClock();
	const ctx = makeCtx({ idle: true }) as never;
	let calls = 0;
	const scheduler = createLoopScheduler({
		clock,
		ui: { sync: () => {}, clear: () => {}, stop: () => {}, dispose: () => {} },
		api: {
			sendMessage: () => {
				calls += 1;
				if (calls === 1) throw new Error("compaction collision");
			},
			sendUserMessage: () => {},
		},
		notify: () => {},
		publish: () => {},
		hasBlockingGoal: () => false,
		isSubagentChild: () => false,
	});
	scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, ctx);
	const created = scheduler.createJob(intervalSpec(), ctx);
	assert.ok(created.ok);
	assert.equal(calls, 1, "dispatch threw once");
	const job = scheduler.jobs()[0]!;
	assert.equal(job.due, true, "kept due after host error");
	assert.equal(job.runCount, 0, "run not counted when the host threw");
	assert.equal(scheduler.jobs().length, 1, "job not deleted");
	clock.handlers.forEach((fn) => fn());
	assert.equal(calls, 2, "retried on the next tick");
	assert.equal(job.due, false, "retry succeeded");
	assert.equal(job.runCount, 1, "run counted on the successful retry");
});

test("runNow marks a job due and dispatches when idle", () => {
	const h = harness({ idle: true });
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const created = h.scheduler.createJob({ ...intervalSpec(), runImmediately: false }, h.ctx);
	assert.ok(created.ok);
	assert.equal(h.sent.length, 0);
	const result = h.scheduler.runNow("lp-1", h.ctx);
	assert.ok(result.ok);
	assert.equal(h.sent.length, 1);
	const busy = harness({ idle: false });
	busy.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, busy.ctx);
	const createdBusy = busy.scheduler.createJob({ ...intervalSpec(), runImmediately: false }, busy.ctx);
	assert.ok(createdBusy.ok);
	const busyRun = busy.scheduler.runNow("lp-1", busy.ctx);
	assert.ok(!busyRun.ok);
});

test("slash-command prompts go through sendUserMessage with template expansion", () => {
	const h = harness();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const created = h.scheduler.createJob({
		prompt: "/review quick",
		plan: { kind: "once", schedule: "in 1m", humanSchedule: "in 1m", nextFireAt: h.clock.nowMs + 60_000 },
		recurring: false,
		runImmediately: true,
	}, h.ctx);
	assert.ok(created.ok);
	assert.equal(h.sent.length, 0, "slash prompts bypass sendMessage");
	assert.equal(h.userMessages.length, 1);
	assert.deepEqual(h.userMessages[0]!.opts, { expandPromptTemplates: true });
});

test("pause/resume/stop manage state and publish", () => {
	const h = harness();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	h.scheduler.createJob({ ...intervalSpec(), runImmediately: false }, h.ctx);
	const paused = h.scheduler.pause("lp-1", h.ctx);
	assert.ok(paused.ok);
	assert.equal(h.scheduler.jobs()[0]!.status, "paused");
	const resumed = h.scheduler.resume("lp-1", h.ctx);
	assert.ok(resumed.ok);
	assert.equal(h.scheduler.jobs()[0]!.status, "active");
	const stopped = h.scheduler.stop("lp-1", h.ctx);
	assert.ok(stopped.ok);
	assert.equal(h.scheduler.jobs().length, 0);
	const resumedMissing = h.scheduler.resume("lp-1", h.ctx);
	assert.ok(!resumedMissing.ok);
});

test("F3: runNow on a paused loop fires once and keeps it paused", () => {
	const h = harness();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	h.scheduler.createJob({ ...intervalSpec(), runImmediately: false }, h.ctx);
	h.scheduler.pause("lp-1", h.ctx);
	assert.equal(h.clock.handlers.size, 0, "paused: no tick timer");
	h.sent.length = 0;
	const result = h.scheduler.runNow("lp-1", h.ctx);
	assert.ok(result.ok);
	assert.equal(h.sent.length, 1, "the paused loop ran once");
	const job = h.scheduler.jobs()[0]!;
	assert.equal(job.runCount, 1);
	assert.equal(job.status, "paused", "still paused after the manual run");
	assert.equal(job.due, false);
	assert.equal(h.clock.handlers.size, 0, "no tick timer armed for a paused job");
});

test("F3: runNow on a paused loop while busy refuses without dirtying due", () => {
	const h = harness({ idle: false });
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	h.scheduler.createJob({ ...intervalSpec(), runImmediately: false }, h.ctx);
	h.scheduler.pause("lp-1", h.ctx);
	const result = h.scheduler.runNow("lp-1", h.ctx);
	assert.ok(!result.ok);
	assert.equal(h.scheduler.jobs()[0]!.due, false, "no dirty due flag left behind");
	assert.equal(h.sent.length, 0);
});

test("F4: resume keeps a future once job scheduled until its original slot", () => {
	const h = harness();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const t0 = h.clock.nowMs;
	h.scheduler.createJob({
		prompt: "remind",
		plan: { kind: "once", schedule: "in 30m", humanSchedule: "in 30m", nextFireAt: t0 + 30 * 60_000 },
		recurring: false,
		runImmediately: false,
	}, h.ctx);
	h.clock.advance(60_000);
	h.scheduler.pause("lp-1", h.ctx);
	h.clock.advance(60_000);
	h.scheduler.resume("lp-1", h.ctx);
	const job = h.scheduler.jobs()[0]!;
	assert.equal(job.due, false, "future once stays scheduled");
	assert.equal(job.nextFireAt, t0 + 30 * 60_000, "original nextFireAt kept");
	h.sent.length = 0;
	stepSeconds(h.clock, 28 * 60);
	assert.equal(h.sent.length, 1, "fires at the original slot");
	assert.equal(h.scheduler.jobs().length, 0, "one-shot removed after its run");
});

test("F4: a once job whose slot passed while paused fires once on resume", () => {
	const h = harness();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const t0 = h.clock.nowMs;
	h.scheduler.createJob({
		prompt: "remind",
		plan: { kind: "once", schedule: "in 5m", humanSchedule: "in 5m", nextFireAt: t0 + 5 * 60_000 },
		recurring: false,
		runImmediately: false,
	}, h.ctx);
	h.clock.advance(60_000);
	h.scheduler.pause("lp-1", h.ctx);
	h.clock.advance(9 * 60_000);
	h.scheduler.resume("lp-1", h.ctx);
	assert.equal(h.sent.length, 1, "missed one-shot fired once on resume");
	assert.equal(h.scheduler.jobs().length, 0, "removed after the catch-up run");
	assert.ok(h.notifies.some((n) => n.msg.includes("missed its slot")), "resume explained the catch-up");
});

test("F6: auto-pause on abort and on consecutive errors releases the tick timer", () => {
	const h = harness();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	h.scheduler.createJob(intervalSpec(), h.ctx);
	assert.ok(h.clock.handlers.size >= 1, "tick armed while a job is active");
	h.scheduler.handleAgentEnd({ type: "agent_end", messages: [{ role: "assistant", stopReason: "aborted" }] } as never, h.ctx);
	assert.equal(h.scheduler.jobs()[0]!.status, "paused");
	assert.equal(h.clock.handlers.size, 0, "aborted auto-pause released the tick timer");

	const h2 = harness();
	h2.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h2.ctx);
	h2.scheduler.createJob(intervalSpec(), h2.ctx);
	const err = { role: "assistant", stopReason: "error", errorMessage: "boom" };
	h2.scheduler.handleAgentEnd({ type: "agent_end", messages: [err] } as never, h2.ctx);
	assert.equal(h2.scheduler.jobs()[0]!.status, "active", "first error keeps running");
	assert.ok(h2.scheduler.runNow("lp-1", h2.ctx).ok);
	h2.scheduler.handleAgentEnd({ type: "agent_end", messages: [err] } as never, h2.ctx);
	assert.equal(h2.scheduler.jobs()[0]!.status, "paused");
	assert.equal(h2.clock.handlers.size, 0, "error-limit auto-pause released the tick timer");
});

test("F11: createJob with runImmediately dispatches even before session_start (ctxRef sync)", () => {
	const h = harness();
	const created = h.scheduler.createJob(intervalSpec(), h.ctx);
	assert.ok(created.ok);
	assert.equal(h.sent.length, 1, "immediate dispatch works without a prior session_start");
});
