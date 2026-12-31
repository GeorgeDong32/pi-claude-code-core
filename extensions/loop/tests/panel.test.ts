import assert from "node:assert/strict";
import test from "node:test";

import { openLoopPanel } from "../panel.ts";
import { handleLoopCommand } from "../commands.ts";
import { createLoopScheduler } from "../scheduler.ts";
import { ManualClock, makeCtx, freshRegistry } from "./support/harness.ts";
import { coreBus, resetCoreBusForTests } from "../../bus.ts";

type Pick = { action: "pause" | "resume" | "run" | "delete" | "detail"; id: string } | undefined;
type Keyed = { handleInput: (data: string) => void };
type Drive = (component: Keyed, done: (pick: Pick) => void) => void | Promise<void>;

const fakeTui = { terminal: { columns: 80 }, requestRender: () => {} } as never;
const fakeTheme = {
	fg: (_role: string, text: string) => text,
	bold: (text: string) => text,
	inverse: (text: string) => text,
	strikethrough: (text: string) => text,
} as never;

function panelSetup(drives: Drive[], opts: { confirmAnswer?: boolean; selectAnswers?: number[] } = {}) {
	const selectAnswers = [...(opts.selectAnswers ?? [])];
	freshRegistry();
	resetCoreBusForTests();
	const clock = new ManualClock();
	const ctx = makeCtx({ idle: true, hasUI: true }) as never as { mode: string; ui: Record<string, unknown>; isIdle: () => boolean; hasPendingMessages: () => boolean };
	ctx.mode = "tui";
	let customs = 0;
	ctx.ui.custom = async (factory: (tui: never, theme: never, keys: undefined, done: (pick: Pick) => void) => Keyed): Promise<Pick> =>
		new Promise<Pick>((resolve) => {
			customs += 1;
			const done = (pick: Pick): void => resolve(pick);
			const component = factory(fakeTui, fakeTheme, undefined, done);
			const drive = drives.shift();
			void drive?.(component as unknown as Keyed, done);
		});
	ctx.ui.confirm = async () => opts.confirmAnswer ?? false;
	ctx.ui.select = async (_title: string, options: string[]): Promise<string | undefined> => {
		const index = selectAnswers.shift();
		return typeof index === "number" ? options[index] : undefined;
	};
	const scheduler = createLoopScheduler({
		clock,
		ui: { sync: () => {}, clear: () => {}, stop: () => {}, dispose: () => {} },
		api: { sendMessage: () => {}, sendUserMessage: () => {} },
		notify: () => {},
		publish: () => {},
		hasBlockingGoal: () => false,
		isSubagentChild: () => false,
	});
	scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, ctx as never);
	scheduler.createJob({ prompt: "check ci", plan: { kind: "interval", intervalMs: 300_000, schedule: "every 5m", humanSchedule: "every 5m" }, recurring: true, runImmediately: false }, ctx as never);
	return { ctx: ctx as never, scheduler, customs: () => customs };
}

test("panel: p pauses the selected loop and q closes the reopened panel", async () => {
	const { ctx, scheduler } = panelSetup([
		(component) => component.handleInput("p"),
		(component) => component.handleInput("q"),
	]);
	const result = await openLoopPanel(ctx, scheduler);
	assert.deepEqual(result, { action: "closed" });
	assert.equal(scheduler.jobs()[0]!.status, "paused", "p dispatched the pause");
});

test("panel: p on a paused loop resumes it", async () => {
	const { ctx, scheduler } = panelSetup([
		(component) => component.handleInput("p"),
		(component) => component.handleInput("p"),
		(component) => component.handleInput("q"),
	]);
	await openLoopPanel(ctx, scheduler);
	assert.equal(scheduler.jobs()[0]!.status, "active", "second p resumed the loop");
});

test("panel: r asks the command layer to run the loop now", async () => {
	const { ctx, scheduler } = panelSetup([(component) => component.handleInput("r")]);
	const result = await openLoopPanel(ctx, scheduler);
	assert.deepEqual(result, { action: "run", id: "lp-1" }, "run returns to the command layer, it executes runNow");
});

test("panel: x deletes only after the confirm", async () => {
	const kept = panelSetup([(component) => component.handleInput("x"), (component) => component.handleInput("q")], { confirmAnswer: false });
	const refused = await openLoopPanel(kept.ctx, kept.scheduler);
	assert.deepEqual(refused, { action: "closed" });
	assert.equal(kept.scheduler.jobs().length, 1, "a declined confirm deletes nothing");

	freshRegistry();
	const gone = panelSetup([(component) => component.handleInput("x"), (component) => component.handleInput("q")], { confirmAnswer: true });
	await openLoopPanel(gone.ctx, gone.scheduler);
	assert.equal(gone.scheduler.jobs().length, 0, "a confirmed x stopped the loop");
});

test("panel: empty registry closes at once without opening any component", async () => {
	freshRegistry();
	const clock = new ManualClock();
	const ctx = makeCtx({ idle: true, hasUI: true });
	let customs = 0;
	const scheduler = createLoopScheduler({
		clock,
		ui: { sync: () => {}, clear: () => {}, stop: () => {}, dispose: () => {} },
		api: { sendMessage: () => {}, sendUserMessage: () => {} },
		notify: () => {},
		publish: () => {},
		hasBlockingGoal: () => false,
		isSubagentChild: () => false,
	});
	const result = await openLoopPanel({ mode: "tui", ui: { custom: async () => {
		customs += 1;
		return undefined;
	} } } as never, scheduler);
	assert.deepEqual(result, { action: "closed" });
	assert.equal(customs, 0, "no panel was mounted");
});

test("panel: a non-TUI process falls back to ui.select and can pause", async () => {
	const { ctx, scheduler } = panelSetup([], { selectAnswers: [0, 1] });
	(ctx as { mode: string }).mode = "print";
	const result = await openLoopPanel(ctx, scheduler);
	assert.deepEqual(result, { action: "closed" });
	assert.equal(scheduler.jobs()[0]!.status, "paused", "the select fallback paused the loop");
});

test("panel: deleting the only loop closes immediately without a second panel", async () => {
	const { ctx, scheduler, customs } = panelSetup(
		[(component) => component.handleInput("x"), (component) => component.handleInput("q")],
		{ confirmAnswer: true },
	);
	const result = await openLoopPanel(ctx, scheduler);
	assert.deepEqual(result, { action: "closed" });
	assert.equal(customs(), 1, "the panel never reopened after the registry emptied");
	assert.equal(scheduler.jobs().length, 0);
});

test("panel: a failed run surfaces the scheduler error instead of swallowing it", async () => {
	freshRegistry();
	resetCoreBusForTests();
	const clock = new ManualClock();
	const ctx = makeCtx({ idle: false, hasUI: true }) as never as { mode: string; ui: Record<string, unknown> };
	ctx.mode = "tui";
	ctx.ui.custom = async (factory: (tui: never, theme: never, keys: undefined, done: (pick: Pick) => void) => Keyed): Promise<Pick> =>
		new Promise<Pick>((resolve) => {
			const done = (pick: Pick): void => resolve(pick);
			const component = factory(fakeTui, fakeTheme, undefined, done);
			component.handleInput("r");
		});
	ctx.ui.confirm = async () => false;
	const scheduler = createLoopScheduler({
		clock,
		ui: { sync: () => {}, clear: () => {}, stop: () => {}, dispose: () => {} },
		api: { sendMessage: () => {}, sendUserMessage: () => {} },
		notify: () => {},
		publish: () => {},
		hasBlockingGoal: () => false,
		isSubagentChild: () => false,
	});
	scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, ctx as never);
	scheduler.createJob({ prompt: "check ci", plan: { kind: "interval", intervalMs: 300_000, schedule: "every 5m", humanSchedule: "every 5m" }, recurring: true, runImmediately: false }, ctx as never);
	handleLoopCommand("", ctx as never, scheduler);
	await new Promise((resolve) => setTimeout(resolve, 30));
	const notes = coreBus().snapshot().notifications ?? [];
	assert.ok(notes.some((n) => n.level === "warning" && n.msg.includes("the agent is busy")), "runNow error surfaced");
});
