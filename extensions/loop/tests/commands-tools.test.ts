import assert from "node:assert/strict";
import test from "node:test";

import { createLoopScheduler, type LoopScheduler } from "../scheduler.ts";
import { registerLoopCommand, handleLoopCommand, tokenizeLoopArgs } from "../commands.ts";
import { registerLoopTools } from "../tools.ts";
import { ManualClock, makeCtx, freshRegistry } from "./support/harness.ts";
import { shapeLoopTick } from "../../ui/cc-panels.ts";
import { formatLoopTickContent, loopTickDetails, LOOP_TICK_CUSTOM_TYPE } from "../dispatch.ts";
import { resetLoopRegistryForTests } from "../registry.ts";
import { coreBus, resetCoreBusForTests } from "../../bus.ts";

function setup(opts: { idle?: boolean; hasUI?: boolean; currentMode?: () => string } = {}) {
	freshRegistry();
	resetCoreBusForTests();
	const busNotes = (): Array<{ msg: string; level: string }> => {
		const queue = (coreBus().snapshot().notifications ?? []) as Array<{ id: number; level: string; msg: string }>;
		resetCoreBusForTests();
		return queue.map(({ level, msg }) => ({ msg, level }));
	};
	const clock = new ManualClock();
	const sent: Array<{ message: Record<string, unknown>; opts?: unknown }> = [];
	const userMessages: Array<{ text: string; opts?: unknown }> = [];
	const notes: Array<{ msg: string; level: string }> = [];
	const ctx = makeCtx({ idle: opts.idle ?? true, hasUI: opts.hasUI ?? false, pending: false }) as never;
	const scheduler = createLoopScheduler({
		clock,
		ui: { sync: () => {}, clear: () => {}, stop: () => {}, dispose: () => {} },
		api: {
			sendMessage: (message, o) => sent.push({ message: message as Record<string, unknown>, opts: o }),
			sendUserMessage: (text, o) => userMessages.push({ text, opts: o }),
		},
		notify: (_ctx, msg, level) => notes.push({ msg, level }),
		publish: () => {},
		hasBlockingGoal: () => false,
		isSubagentChild: () => false,
		currentMode: opts.currentMode,
	});
	const commands: Map<string, { handler: (args: string, ctx: never) => Promise<void> }> = new Map();
	const pi = {
		registerCommand: (name: string, def: { handler: (args: string, ctx: never) => Promise<void> }) => commands.set(name, def),
		registerTool: () => {},
	} as never;
	registerLoopCommand(pi, scheduler);
	const commandNotes = () => [...notes, ...busNotes()];
	return { clock, scheduler, sent, userMessages, notes: commandNotes, busNotes, ctx, commands };
}

test("/loop without args and without jobs prints usage", async () => {
	const h = setup();
	await h.commands.get("loop")!.handler("", h.ctx);
	assert.ok(h.notes().some((n) => n.msg.includes("/loop — session loops")));
});

test("/loop list prints the loop table", async () => {
	const h = setup();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	h.scheduler.createJob({ prompt: "check ci", plan: { kind: "interval", intervalMs: 300_000, schedule: "every 5m", humanSchedule: "every 5m" }, recurring: true, runImmediately: false }, h.ctx);
	await h.commands.get("loop")!.handler("list", h.ctx);
	assert.ok(h.notes().some((n) => n.msg.includes("lp-1 [active] every 5m")));
});

test("/loop 5m check ci creates an immediate interval; busy sessions defer", async () => {
	const h = setup();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	await h.commands.get("loop")!.handler("5m check ci", h.ctx);
	const created = h.sent.length === 1;
	assert.ok(created, "idle: first run dispatched at once");
	assert.ok(String(h.sent[0]!.message.content).includes("[LOOP TICK id=lp-1"));

	const busy = setup({ idle: false });
	busy.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, busy.ctx);
	await busy.commands.get("loop")!.handler("5m check ci", busy.ctx);
	assert.equal(busy.sent.length, 0, "busy: due only");
	assert.equal(busy.scheduler.jobs()[0]!.due, true);
});

test("AC-01: durations, defaults and rejects across the §3.1 forms", async () => {
	const h = setup({ idle: false });
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const run = (args: string) => h.commands.get("loop")!.handler(args, h.ctx);

	await run("1h30m check");
	assert.equal(h.scheduler.jobs().at(-1)!.intervalMs, 5_400_000);
	await run("check deploy every 20m");
	assert.equal(h.scheduler.jobs().at(-1)!.intervalMs, 1_200_000);
	assert.equal(h.scheduler.jobs().at(-1)!.prompt, "check deploy");
	await run("check every PR");
	assert.equal(h.scheduler.jobs().at(-1)!.prompt, "check every PR", "`every PR` stays prompt text");
	assert.equal(h.scheduler.jobs().at(-1)!.intervalMs, 600_000, "default 10m");
	await run("30s too fast");
	assert.ok(h.notes().some((n) => n.msg.includes("below the 60s minimum")) && h.scheduler.jobs().length === 3, "30s rejected, nothing created");
	await run("8d too slow");
	assert.ok(h.notes().some((n) => n.msg.includes("exceeds the 7d maximum")));
	await run("cron \"0 9 31 2 *\" impossible");
	assert.ok(h.notes().some((n) => n.msg.includes("no future match")));
	await run("--delay --max 3 5m ping");
	const flagged = h.scheduler.jobs().at(-1)!;
	assert.equal(flagged.intervalMs, 300_000);
	assert.equal(flagged.due, false, "--delay suppresses the immediate run");
	assert.equal(flagged.maxRuns, 3);
	await run("5m /goal take over the world");
	assert.ok(h.notes().some((n) => n.msg.includes("cannot re-enter /loop or /goal")), "goal recursion rejected");
	await run("5m /loop 10m recurse");
	assert.ok(h.notes().some((n) => n.msg.includes("cannot re-enter /loop or /goal")));
	await run("");
});

test("single-job pause/resume/stop default to the only loop; multiple demand id|all", async () => {
	const h = setup();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	h.scheduler.createJob({ prompt: "a", plan: { kind: "interval", intervalMs: 300_000, schedule: "every 5m", humanSchedule: "every 5m" }, recurring: true, runImmediately: false }, h.ctx);
	await h.commands.get("loop")!.handler("pause", h.ctx);
	assert.equal(h.scheduler.jobs()[0]!.status, "paused");
	await h.commands.get("loop")!.handler("resume", h.ctx);
	assert.equal(h.scheduler.jobs()[0]!.status, "active");
	await h.commands.get("loop")!.handler("stop", h.ctx);
	assert.equal(h.scheduler.jobs().length, 0);

	h.scheduler.createJob({ prompt: "a", plan: { kind: "interval", intervalMs: 300_000, schedule: "every 5m", humanSchedule: "every 5m" }, recurring: true, runImmediately: false }, h.ctx);
	h.clock.advance(1000);
	h.scheduler.createJob({ prompt: "b", plan: { kind: "interval", intervalMs: 300_000, schedule: "every 5m", humanSchedule: "every 5m" }, recurring: true, runImmediately: false }, h.ctx);
	await h.commands.get("loop")!.handler("pause", h.ctx);
	assert.ok(h.notes().some((n) => n.msg.includes("Multiple loops")));
	await h.commands.get("loop")!.handler("pause all", h.ctx);
	assert.ok(h.scheduler.jobs().every((j) => j.status === "paused"));
});

test("slash-command prompts never enter the loop registry (AC-07 guard)", () => {
	const h = setup();
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const created = h.scheduler.createJob({
		prompt: "/status",
		plan: { kind: "once", schedule: "in 1m", humanSchedule: "in 1m", nextFireAt: h.clock.nowMs + 60_000 },
		recurring: false,
		runImmediately: true,
	}, h.ctx);
	assert.ok(created.ok);
	assert.equal(h.userMessages.length, 1, "slash prompt rides sendUserMessage");
	assert.deepEqual(h.userMessages[0]!.opts, { expandPromptTemplates: true });
});

test("the 200ms watchdog releases runningLoopId so a slash prompt cannot stall the next slot (AC-07)", async () => {
	freshRegistry();
	const clock = new ManualClock();
	const ctx = makeCtx({ idle: true }) as never;
	const userMessages: Array<{ text: string }> = [];
	const scheduler = createLoopScheduler({
		clock,
		ui: { sync: () => {}, clear: () => {}, stop: () => {}, dispose: () => {} },
		api: { sendMessage: () => {}, sendUserMessage: (text) => userMessages.push({ text }) },
		notify: () => {},
		publish: () => {},
		hasBlockingGoal: () => false,
		isSubagentChild: () => false,
	});
	scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, ctx);
	const created = scheduler.createJob({
		prompt: "/some-local-command",
		plan: { kind: "interval", intervalMs: 1_000, schedule: "every 1s", humanSchedule: "every 1s" },
		recurring: true,
		runImmediately: true,
	}, ctx);
	assert.ok(created.ok);
	assert.equal(userMessages.length, 1, "first dispatch rode sendUserMessage");
	assert.equal(scheduler.jobs().length, 1, "a recurring job stays after its run");
	assert.equal(scheduler.isRunningLoop("lp-1"), true, "runningLoopId holds the job right after dispatch");
	await new Promise((resolve) => setTimeout(resolve, 260));
	assert.equal(scheduler.isRunningLoop("lp-1"), false, "the watchdog released runningLoopId: no agent run started");
	clock.advance(1_000);
	clock.fireAll();
	assert.equal(userMessages.length, 2, "the next slot dispatched: the watchdog did not stall the scheduler");
	assert.equal(scheduler.jobs()[0]!.runCount, 2);
});

test("AC-08: the three tools register as codemode without prompt surfaces", () => {
	freshRegistry();
	const tools = new Map<string, { name: string; exposure?: string; promptSnippet?: string; promptGuidelines?: string[]; parameters?: unknown; execute: (...args: never[]) => Promise<unknown> }>();
	const pi = {
		registerTool: (tool: { name: string; exposure?: string; promptSnippet?: string; promptGuidelines?: string[]; parameters?: unknown; execute: (...args: never[]) => Promise<unknown> }) => {
			tools.set(tool.name, tool);
		},
	} as never;
	const { scheduler } = makeScheduler();
	registerLoopTools(pi, scheduler);
	assert.deepEqual([...tools.keys()].sort(), ["loop_create", "loop_delete", "loop_list"]);
	for (const tool of tools.values()) {
		assert.equal(tool.exposure, "codemode");
		assert.equal(tool.promptSnippet, undefined);
		assert.equal(tool.promptGuidelines, undefined);
	}
});

function makeScheduler(): { scheduler: LoopScheduler; clock: ManualClock; ctx: never } {
	const clock = new ManualClock();
	const ctx = makeCtx({ idle: true }) as never;
	const scheduler = createLoopScheduler({
		clock,
		ui: { sync: () => {}, clear: () => {}, stop: () => {}, dispose: () => {} },
		api: { sendMessage: () => {}, sendUserMessage: () => {} },
		notify: () => {},
		publish: () => {},
		hasBlockingGoal: () => false,
		isSubagentChild: () => false,
	});
	scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, ctx);
	return { scheduler, clock, ctx };
}

test("AC-08: loop tools create, list and delete end to end", async () => {
	freshRegistry();
	const tools = new Map<string, { execute: (id: string, params: Record<string, unknown>, signal: undefined, onUpdate: undefined, ctx: never) => Promise<{ content: Array<{ text: string }>; details?: Record<string, unknown>; isError?: boolean; structuredContent?: Record<string, unknown> }> }>();
	const pi = {
		registerTool: (tool: { name: string; execute: never }) => {
			tools.set(tool.name, tool as never);
		},
	} as never;
	const { scheduler, clock, ctx } = makeScheduler();
	registerLoopTools(pi, scheduler);
	const create = tools.get("loop_create")!;
	const bad = await create.execute("t1", { prompt: "x" }, undefined, undefined, ctx);
	assert.equal(bad.isError, true, "exactly-one-schedule validation");
	const ok = await create.execute("t1", { prompt: "watch the deploy", interval: "5m", maxRuns: 2, runImmediately: false }, undefined, undefined, ctx);
	assert.equal(ok.isError, undefined);
	assert.equal(ok.details!.id, "lp-1");
	assert.equal(ok.details!.recurring, true);
	assert.equal(ok.details!.maxRuns, 2);
	const listed = await tools.get("loop_list")!.execute("t2", {}, undefined, undefined, ctx);
	assert.equal(listed.details!.count, 1);
	const deleted = await tools.get("loop_delete")!.execute("t3", { id: "lp-1" }, undefined, undefined, ctx);
	assert.ok(!deleted.isError);
	const deletedAgain = await tools.get("loop_delete")!.execute("t4", { id: "lp-1" }, undefined, undefined, ctx);
	assert.equal(deletedAgain.isError, true, "deleting an unknown id errors");
	const subagent = await create.execute("t5", { prompt: "x", interval: "5m" }, undefined, undefined, ctx);
	void subagent;
	void clock;
});

test("AC-03: tool defaults — interval fires at once, delay/cron wait; cron --once is one-shot; delay+recurring rejected", async () => {
	freshRegistry();
	const tools = new Map<string, { execute: (id: string, params: Record<string, unknown>, signal: undefined, onUpdate: undefined, ctx: never) => Promise<{ content: Array<{ text: string }>; details?: { runImmediately?: boolean; recurring?: boolean }; isError?: boolean; structuredContent?: Record<string, unknown> }> }>();
	const pi = {
		registerTool: (tool: { name: string; execute: never }) => {
			tools.set(tool.name, tool as never);
		},
	} as never;
	const { scheduler, ctx } = makeScheduler();
	registerLoopTools(pi, scheduler);
	const create = tools.get("loop_create")!;

	const interval = await create.execute("t1", { prompt: "a", interval: "5m" }, undefined, undefined, ctx);
	assert.equal(interval.details!.runImmediately, true, "interval defaults to runImmediately: true");
	const delay = await create.execute("t2", { prompt: "b", delay: "30m" }, undefined, undefined, ctx);
	assert.equal(delay.details!.runImmediately, false, "delay defaults to runImmediately: false");
	const cron = await create.execute("t3", { prompt: "c", cron: "0 9 * * 1-5" }, undefined, undefined, ctx);
	assert.equal(cron.details!.runImmediately, false, "cron defaults to runImmediately: false");
	const cronOnce = await create.execute("t4", { prompt: "d", cron: "0 9 * * 1-5", recurring: false }, undefined, undefined, ctx);
	assert.equal(cronOnce.details!.recurring, false, "cron recurring: false is a one-shot at the next slot");

	const delayRecurring = await create.execute("t5", { prompt: "e", delay: "30m", recurring: true }, undefined, undefined, ctx);
	assert.equal(delayRecurring.isError, true, "delay+recurring:true is rejected, not ignored");
	assert.ok(String(delayRecurring.content[0]!.text).includes("a delay loop runs once"));
	const created = scheduler.jobs().filter((job) => job.prompt === "e");
	assert.equal(created.length, 0, "the rejected combination created nothing");
});

test("loop_delete reports the real removed ids for \"all\"", async () => {
	freshRegistry();
	const tools = new Map<string, { execute: (id: string, params: Record<string, unknown>, signal: undefined, onUpdate: undefined, ctx: never) => Promise<{ content: Array<{ text: string }>; details?: unknown; isError?: boolean; structuredContent?: { removed?: string[]; remaining?: number } }> }>();
	const pi = {
		registerTool: (tool: { name: string; execute: never }) => {
			tools.set(tool.name, tool as never);
		},
	} as never;
	const { scheduler, ctx } = makeScheduler();
	registerLoopTools(pi, scheduler);
	const create = tools.get("loop_create")!;
	await create.execute("t1", { prompt: "a", interval: "5m", runImmediately: false }, undefined, undefined, ctx);
	await create.execute("t2", { prompt: "b", delay: "30m" }, undefined, undefined, ctx);
	const all = await tools.get("loop_delete")!.execute("t3", { id: "all" }, undefined, undefined, ctx);
	assert.deepEqual(all.structuredContent!.removed, ["lp-1", "lp-2"], "the real ids, not the literal \"all\"");
	assert.equal(all.structuredContent!.remaining, 0);
	assert.equal(scheduler.jobs().length, 0);
});

test("cc-panels shapeLoopTick keeps prompt lines that start with \"(\" and keeps the full self-stop footer", () => {
	const content = '[LOOP TICK id=lp-3 schedule="every 5m" run=3/10]\n(art) check deploy\n\n(When done or the stopping condition is met, cancel this loop in codemode with `await tools.loop_delete({ id: "lp-3" })`.)';
	const parts = shapeLoopTick({ content });
	assert.ok(parts.summary!.includes("— (art) check deploy"), "a prompt line opening with ( is prompt text, not the footer");
	assert.equal(parts.body!.length, 2, "prompt line + full footer");
	const footerLine = parts.body![1]!;
	assert.ok(typeof footerLine === "object" && footerLine.rest.endsWith('`await tools.loop_delete({ id: "lp-3" })`.)'), "the footer survives to its final )");
	const oneShot = shapeLoopTick({ content: '[LOOP TICK id=lp-4 schedule="in 30m" run=1]\n(art) remind\n\n(One-shot loop; already completed and removed.)' });
	assert.ok(oneShot.summary!.includes("— (art) remind"));
	assert.equal(oneShot.body!.length, 2);
	const embedded = shapeLoopTick({ content: '[LOOP TICK id=lp-5 schedule="every 5m" run=1]\naudit (When done, summarize) the logs\n\n(When done or the stopping condition is met, cancel this loop in codemode with `await tools.loop_delete({ id: "lp-5" })`.)' });
	assert.ok(embedded.summary!.includes("— audit (When done, summarize) the logs"), "a prompt containing \"(When done\" stays intact in the summary");
	assert.equal(embedded.body!.length, 2, "prompt line + real footer, no duplicated block");
	const embeddedPrompt = embedded.body![0]!;
	const embeddedFooter = embedded.body![1]!;
	assert.ok(typeof embeddedPrompt === "object" && embeddedPrompt.rest.startsWith("audit (When done"), "the prompt line is not mistaken for the footer");
	assert.ok(typeof embeddedFooter === "object" && embeddedFooter.rest.endsWith('`await tools.loop_delete({ id: "lp-5" })`.)'));
});

test("LOOP-UI-01: the tick message shape is the contract surface", () => {
	const j = {
		id: "lp-7",
		kind: "interval" as const,
		prompt: "check ci",
		schedule: "every 5m",
		recurring: true,
		runCount: 2,
		maxRuns: 10,
	};
	const content = formatLoopTickContent({ ...j, status: "active", createdAt: 0, expiresAt: 0, nextFireAt: null, lastFiredAt: null, due: false, consecutiveErrors: 0 } as never);
	assert.ok(content.startsWith('[LOOP TICK id=lp-7 schedule="every 5m" run=3/10]'));
	assert.ok(content.includes("check ci"));
	assert.ok(content.includes('tools.loop_delete({ id: "lp-7" })'));
	const details = loopTickDetails({ ...j, status: "active", createdAt: 0, expiresAt: 0, nextFireAt: null, lastFiredAt: null, due: false, consecutiveErrors: 0 } as never, 1234);
	assert.deepEqual(details, { v: 1, loopId: "lp-7", kind: "interval", schedule: "every 5m", runNumber: 3, maxRuns: 10, firedAt: 1234, prompt: "check ci" });
	assert.equal(LOOP_TICK_CUSTOM_TYPE, "cc-core-loop-tick");
});

test("cc-panels shapeLoopTick renders collapsed and expanded views", () => {
	const content = '[LOOP TICK id=lp-1 schedule="every 5m" run=3/10]\ncheck ci\n\n(When done or the stopping condition is met, cancel this loop in codemode with `await tools.loop_delete({ id: "lp-1" })`.)';
	const parts = shapeLoopTick({ content });
	assert.ok(parts.summary!.includes("⟳ Loop lp-1 · every 5m · #3/10 — check ci"));
	assert.ok(parts.body!.length >= 1);
	const oneShot = shapeLoopTick({ content: '[LOOP TICK id=lp-2 schedule="in 30m" run=1]\nremind\n\n(One-shot loop; already completed and removed.)' });
	assert.ok(oneShot.summary!.includes("⟳ Loop lp-2 · in 30m · #1 — remind"));
	const fallback = shapeLoopTick({ content: "not a loop tick" });
	assert.deepEqual(fallback.body, ["not a loop tick"]);
});

test("tokenizeLoopArgs keeps cron quoting intact", () => {
	assert.deepEqual(tokenizeLoopArgs('cron "0 9 * * 1-5" hi'), ["cron", "0 9 * * 1-5", "hi"]);
});

test("F1: /loop preserves the prompt verbatim — quotes, apostrophes, newlines, unquoted cron, comma cron", async () => {
	const h = setup({ idle: false });
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const run = (args: string) => h.commands.get("loop")!.handler(args, h.ctx);

	await run(`5m check today's PR and run "npm test"`);
	assert.equal(h.scheduler.jobs().at(-1)!.prompt, `check today's PR and run "npm test"`);
	await run("5m line 1\nline 2");
	assert.equal(h.scheduler.jobs().at(-1)!.prompt, "line 1\nline 2");
	await run("cron */5 * * * * check ci");
	const unquoted = h.scheduler.jobs().at(-1)!;
	assert.equal(unquoted.kind, "cron");
	assert.equal(unquoted.cron, "*/5 * * * *");
	assert.equal(unquoted.prompt, "check ci");
	await run("0 9,18 * * 1-5 check deploy");
	const comma = h.scheduler.jobs().at(-1)!;
	assert.equal(comma.kind, "cron");
	assert.equal(comma.cron, "0 9,18 * * 1-5");
	assert.equal(comma.prompt, "check deploy");
	await run('--once cron "0 9,18 * * 1-5" standup');
	const onceCron = h.scheduler.jobs().at(-1)!;
	assert.equal(onceCron.cron, "0 9,18 * * 1-5");
	assert.equal(onceCron.recurring, false);
	await run("cron '0 9 * * 1-5' standup");
	const single = h.scheduler.jobs().at(-1)!;
	assert.equal(single.cron, "0 9 * * 1-5");
	assert.equal(single.prompt, "standup");
});

test("F2: trailing every binds only at the end; out-of-range tail errors instead of defaulting", async () => {
	const h = setup({ idle: false });
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	const run = (args: string) => h.commands.get("loop")!.handler(args, h.ctx);

	await run("check every 5m report to me");
	const mid = h.scheduler.jobs().at(-1)!;
	assert.equal(mid.intervalMs, 600_000, "mid-string every is prompt text → default 10m");
	assert.equal(mid.prompt, "check every 5m report to me");

	const before = h.scheduler.jobs().length;
	await run("check deploy every 30s");
	assert.equal(h.scheduler.jobs().length, before, "every 30s rejected");
	assert.ok(h.notes().some((n) => n.msg.includes("below the 60s minimum")));

	await run("check deploy every 20m");
	const tail = h.scheduler.jobs().at(-1)!;
	assert.equal(tail.intervalMs, 1_200_000);
	assert.equal(tail.prompt, "check deploy");

	await run("check every PR");
	const pr = h.scheduler.jobs().at(-1)!;
	assert.equal(pr.intervalMs, 600_000);
	assert.equal(pr.prompt, "check every PR");
});

test("F10: cron notify shows human+raw only when they differ", async () => {
	const h = setup({ idle: false });
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	await h.commands.get("loop")!.handler('cron "0 9 * * 1-5" standup', h.ctx);
	assert.ok(h.notes().some((n) => n.msg.includes("weekdays 09:00 (0 9 * * 1-5)")), "human plus raw schedule");

	await h.commands.get("loop")!.handler('cron "* 9 * * *" star-hour', h.ctx);
	const lp2 = h.notes().filter((n) => n.msg.includes("lp-2")).at(-1)!;
	assert.ok(lp2.msg.includes("* 9 * * *"));
	assert.ok(!lp2.msg.includes("(* 9 * * *)"), "no duplicated parens when human === schedule");
});

test("F10: /loop creation in ask mode appends the permission notice", async () => {
	const h = setup({ idle: false, currentMode: () => "ask" });
	h.scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, h.ctx);
	await h.commands.get("loop")!.handler("5m check ci", h.ctx);
	assert.ok(h.notes().some((n) => n.msg.includes("permission mode is ask")), "ask-mode note appended");
});

test("F10: loop_create result carries the ask-mode notice", async () => {
	freshRegistry();
	const tools = new Map<string, { execute: (id: string, params: Record<string, unknown>, signal: undefined, onUpdate: undefined, ctx: never) => Promise<{ content: Array<{ text: string }> }> }>();
	const pi = {
		registerTool: (tool: { name: string; execute: never }) => {
			tools.set(tool.name, tool as never);
		},
	} as never;
	const clock = new ManualClock();
	const ctx = makeCtx({ idle: true }) as never;
	const scheduler = createLoopScheduler({
		clock,
		ui: { sync: () => {}, clear: () => {}, stop: () => {}, dispose: () => {} },
		api: { sendMessage: () => {}, sendUserMessage: () => {} },
		notify: () => {},
		publish: () => {},
		hasBlockingGoal: () => false,
		isSubagentChild: () => false,
		currentMode: () => "ask",
	});
	scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, ctx);
	registerLoopTools(pi, scheduler);
	const result = await tools.get("loop_create")!.execute("t1", { prompt: "watch", interval: "5m", runImmediately: false }, undefined, undefined, ctx);
	assert.ok(result.content[0]!.text.includes("permission mode is ask"));
});
