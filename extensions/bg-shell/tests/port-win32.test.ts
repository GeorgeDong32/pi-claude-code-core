import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { describe, it } from "node:test";

import { createPort, realPort } from "../port.ts";

const exited = (child: { once: (event: "exit", listener: (code: number | null) => void) => unknown }) =>
	new Promise<number | null>((resolve) => child.once("exit", resolve));

describe("port on win32 (spec 2026-12-20 Scenario 2.3)", () => {
	it("signals the process tree through taskkill /T with force, only for a live pid, never a negative pid", async () => {
		const calls: Array<[number, boolean]> = [];
		const port = createPort("win32", { treeKill: (pid, force) => { calls.push([pid, force]); return true; } });
		assert.equal(port.pidAlive(process.pid), true);
		assert.equal(port.groupAlive(process.pid), true);
		assert.equal(port.signalGroup(process.pid, "SIGTERM"), true);
		assert.equal(port.signalGroup(process.pid, "SIGKILL"), true);
		assert.deepEqual(calls, [[process.pid, true], [process.pid, true]]);

		const gone = spawn("sh", ["-c", "exit 0"], { stdio: "ignore" });
		const deadPid = gone.pid!;
		await exited(gone);
		assert.equal(port.pidAlive(deadPid), false);
		assert.equal(port.signalGroup(deadPid, "SIGKILL"), false);
		assert.equal(calls.length, 2);
	});

	it("a failed tree kill reports false", () => {
		const port = createPort("win32", { treeKill: () => false });
		assert.equal(port.signalGroup(process.pid, "SIGKILL"), false);
	});

	it("the default port is built for the running platform", () => {
		assert.equal(realPort.pidAlive(process.pid), true);
		assert.equal(typeof createPort("linux").signalGroup, "function");
	});
});
