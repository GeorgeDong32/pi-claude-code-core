import assert from "node:assert/strict";
import { after, afterEach, beforeEach, describe, it } from "node:test";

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

describe("completion follow-up is steered into the running turn", () => {
	it("shutdown drops what is pending: no message leaks into the next session", async () => {
		const s = session();
		await s.fire("agent_start", {});
		const id = await start(s, "echo hi");
		s.faults.failSend = true;
		procs.of(id).exit(0);
		await clock.until(() => s.faults.sendAttempts >= 1);
		await s.shutdown("quit");
		s.faults.failSend = false;
		await clock.tick(3);
		await s.fire("agent_settled", {});
		assert.equal(s.sent.length, 0);
	});

	it("control: with the agent idle the message goes out on the poller tick as before", async () => {
		const s = session();
		const id = await start(s, "echo hi");
		procs.of(id).exit(0);
		await clock.until(() => s.sent.length > 0);
		assert.equal(s.sent.length, 1);
		assert.equal(s.entries.length, 1);
		await s.fire("agent_settled", {});
		assert.equal(s.sent.length, 1, "nothing pending, nothing re-sent");
	});
});

describe("completion batching", () => {
	const exits = (ids: string[]) => {
		for (const id of ids) procs.of(id).exit(0);
	};

	it("idle: three exits in one tick → one batch message, three rows, no single-message shape", async () => {
		const s = session();
		const ids = [await start(s, "echo one"), await start(s, "echo two", { description: "second" }), await start(s, "exit 3")];
		exits(ids.slice(0, 2));
		procs.of(ids[2]!).exit(3);
		await clock.until(() => s.sent.length > 0);
		await clock.tick(3);
		assert.equal(s.sent.length, 1, "one wake-up for the tick's completions");
		const { message, options } = s.sent[0]!;
		assert.match(message.content, /^Background tasks finished \(3\):\n/);
		const line = (id: string, who: string, code: number, command: string) =>
			new RegExp(`^- ${id}${who} · exited \\(code ${code}\\) · ran [\\d.]+s · ${command}$`, "m");
		assert.match(message.content, line(ids[0]!, "", 0, "echo one"));
		assert.match(message.content, line(ids[1]!, " \\(second\\)", 0, "echo two"));
		assert.match(message.content, line(ids[2]!, "", 3, "exit 3"));
		assert.match(message.content, new RegExp(`Output: read each with TaskOutput \\(id: ${ids.join(", ")}\\)\\.$`));
		assert.equal(message.customType, "cc-core-bg-shell");
		assert.equal(message.display, false);
		assert.deepEqual(message.details, {
			id: ids[0],
			ids,
			tasks: [
				{ id: ids[0], exitCode: 0, state: "exited" },
				{ id: ids[1], exitCode: 0, state: "exited" },
				{ id: ids[2], exitCode: 3, state: "exited" },
			],
			batch: true,
		});
		assert.equal((options as { deliverAs?: string }).deliverAs, "steer");
		assert.equal((options as { triggerTurn?: boolean }).triggerTurn, true);
		assert.equal(s.entries.length, 3, "one row per task, appended after the successful send");
	});

	it("a single completion keeps the frozen shape: no batch fields, row after the send", async () => {
		const s = session();
		const id = await start(s, "echo only");
		s.faults.failSend = true;
		procs.of(id).exit(0);
		await clock.until(() => s.faults.sendAttempts >= 1);
		assert.equal(s.sent.length, 0);
		assert.equal(s.entries.length, 0, "the row goes out only with a successful send");
		s.faults.failSend = false;
		await clock.until(() => s.sent.length === 1);
		assert.equal(s.entries.length, 1);
		assert.deepEqual(s.sent[0]!.message.details, { id, exitCode: 0, state: "exited" });
		assert.match(s.sent[0]!.message.content, /^Background task bg-1 finished: exited \(code 0\), ran [\d.]+s\./);
	});

	it("busy: a task the model read before the tick leaves the batch", async () => {
		const s = session();
		await s.fire("agent_start", {});
		const ids = [await start(s, "echo a"), await start(s, "echo b"), await start(s, "echo c")];
		exits(ids);
		await s.toolCall("TaskOutput", { id: ids[1] });
		await clock.until(() => s.sent.length > 0);
		assert.equal(s.sent.length, 1);
		assert.deepEqual((s.sent[0]!.message.details as { ids: string[] }).ids, [ids[0], ids[2]]);
	});

	it("a failed batch send leaves every item pending: retried on the next tick, rows still once", async () => {
		const s = session();
		const ids = [await start(s, "echo a"), await start(s, "echo b")];
		s.faults.failSend = true;
		exits(ids);
		await clock.until(() => s.faults.sendAttempts >= 1);
		assert.equal(s.sent.length, 0);
		assert.equal(s.entries.length, 0);
		s.faults.failSend = false;
		await clock.until(() => s.sent.length === 1);
		await clock.tick(3);
		assert.equal(s.sent.length, 1, "not re-sent once delivered");
		assert.equal(s.entries.length, 2);
	});

});
