import assert from "node:assert/strict";
import { after, afterEach, beforeEach, describe, it } from "node:test";

import { getRegistry } from "../registry.ts";
import {
	cleanup,
	type FakeProcesses,
	fakeClock,
	fakeProcesses,
	resetRegistry,
	restoreProcesses,
	session,
	start,
} from "./harness.ts";

let clock: ReturnType<typeof fakeClock>;
let procs: FakeProcesses;

beforeEach(() => {
	procs = fakeProcesses();
	clock = fakeClock();
});
afterEach(() => {
	clock.restore();
	resetRegistry();
	restoreProcesses();
});
after(cleanup);

const STALL_TICKS = 24;

describe("stall watchdog", () => {
	it("45 s without growth + a prompt-looking last line → one nudge, no status row", async () => {
		const s = session();
		const id = await start(s, "npm init", { description: "init" });
		procs.of(id).write("This utility will walk you through creating a package.json file.\nContinue?\n");
		await clock.tick(STALL_TICKS);
		assert.equal(s.sent.length, 1);
		const { message, options } = s.sent[0]!;
		assert.equal(message.customType, "cc-core-bg-shell");
		assert.equal(message.display, false);
		assert.match(message.content, /^Background task bg-1 \(init\) appears to be waiting for interactive input \(no output for 45s\)\.\nLast output:\n/);
		assert.match(message.content, /Continue\?\n\nThe command is likely blocked on an interactive prompt\. Stop it with TaskStop \(id: bg-1\)/);
		assert.match(message.content, /TaskOutput \(id: bg-1\) reads more\.$/);
		assert.equal(message.details?.id, id);
		assert.equal(message.details?.state, "running");
		assert.equal(message.details?.stall, true);
		assert.equal("exitCode" in (message.details ?? {}) && message.details?.exitCode !== undefined, false);
		assert.equal((options as { deliverAs?: string }).deliverAs, "steer");
		assert.equal((options as { triggerTurn?: boolean }).triggerTurn, true);
		assert.equal(s.entries.length, 0, "a nudge appends no row: rows are for ends");
	});

	it("a merely slow task whose last line is not a prompt stays silent, however long", async () => {
		const s = session();
		const id = await start(s, "cargo build");
		procs.of(id).write("Compiling core v1.0.0\n");
		await clock.tick(STALL_TICKS);
		await clock.tick(30);
		assert.equal(s.sent.length, 0);
	});

	it("output growth restarts the 45 s clock, even when the new last line is itself a prompt", async () => {
		const s = session();
		const id = await start(s, "sh setup");
		procs.of(id).write("Continue?\n");
		await clock.tick(20);
		assert.equal(s.sent.length, 0);
		procs.of(id).write("Continue?\n");
		await clock.tick(4);
		assert.equal(s.sent.length, 0, "the stall clock restarted at the growth");
		await clock.tick(STALL_TICKS);
		assert.equal(s.sent.length, 1);
		assert.match(s.sent[0]!.message.content, /Continue\?/);
	});

	it("one nudge per task: still stalled 60 s later, nothing more", async () => {
		const s = session();
		const id = await start(s, "sh setup");
		procs.of(id).write("Continue?\n");
		await clock.tick(STALL_TICKS);
		assert.equal(s.sent.length, 1);
		await clock.tick(30);
		assert.equal(s.sent.length, 1);
	});

	it("the task ends after the nudge: the completion still goes out, with its row", async () => {
		const s = session();
		const id = await start(s, "sh setup");
		procs.of(id).write("Continue?\n");
		await clock.tick(STALL_TICKS);
		procs.of(id).exit(1);
		await clock.until(() => s.sent.length > 1);
		assert.equal(s.sent.length, 2);
		assert.match(s.sent[1]!.message.content, /^Background task bg-1 finished: exited \(code 1\)/);
		assert.equal(s.entries.length, 1);
	});

	it("busy: the nudge is steered into the run at once and never marks the task notified", async () => {
		const s = session();
		await s.fire("agent_start", {});
		const id = await start(s, "sh setup");
		procs.of(id).write("Continue?\n");
		await clock.tick(STALL_TICKS);
		assert.equal(s.sent.length, 1, "steered while the run is active");
		assert.equal((s.sent[0]!.options as { deliverAs?: string }).deliverAs, "steer");
		assert.equal(getRegistry().tasks.get(id)?.notified, false);
		assert.match(s.sent[0]!.message.content, /waiting for interactive input/);
		procs.of(id).exit(0);
		await clock.until(() => s.sent.length > 1);
		assert.match(s.sent[1]!.message.content, /^Background task bg-1 finished: exited \(code 0\)/);
	});

	it("a nudge whose send failed is dropped when the task ends before the retry: only the completion goes out", async () => {
		const s = session();
		await s.fire("agent_start", {});
		const id = await start(s, "sh setup");
		s.faults.failSend = true;
		procs.of(id).write("Continue?\n");
		await clock.tick(STALL_TICKS);
		assert.equal(s.faults.sendAttempts, 1);
		assert.equal(s.sent.length, 0);
		procs.of(id).exit(0);
		s.faults.failSend = false;
		await clock.until(() => s.entries.length === 1);
		await clock.tick(3);
		assert.equal(s.sent.length, 1);
		assert.match(s.sent[0]!.message.content, /^Background task bg-1 finished: exited \(code 0\)/);
	});

	it("a stall and a completion for different tasks both go out on their ticks: the nudge first, the batch second", async () => {
		const s = session();
		await s.fire("agent_start", {});
		const stuck = await start(s, "sh setup");
		const quick = await start(s, "echo done");
		procs.of(stuck).write("Continue?\n");
		await clock.tick(STALL_TICKS);
		assert.equal(s.sent.length, 1);
		procs.of(quick).exit(0);
		await clock.until(() => s.sent.length > 1);
		assert.equal(s.sent.length, 2);
		assert.match(s.sent[0]!.message.content, /^Background task bg-1 appears to be waiting for interactive input/);
		assert.match(s.sent[1]!.message.content, /^Background task bg-2 finished: exited \(code 0\)/);
	});
});
