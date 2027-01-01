import { strict as assert } from "node:assert";
import { tmpdir } from "node:os";
import { afterEach, describe, test } from "node:test";

import { defaultRunCmd, resetRunCmd, runCmd, setRunCmd } from "../src/run-cmd.js";

afterEach(() => {
	resetRunCmd();
});

describe("run-cmd timeout (D-FX-1)", () => {
	test("timeoutMs kills a hung child: non-zero exit + 'timed out' on stderr, under 2s", async () => {
		const t0 = Date.now();
		const r = await defaultRunCmd("sleep", ["10"], { cwd: tmpdir(), timeoutMs: 100 });
		const elapsed = Date.now() - t0;
		assert.ok(r.exitCode !== 0, `expected non-zero exit, got ${r.exitCode}`);
		assert.ok(r.stderr.includes("timed out"), `stderr should note the timeout, got: ${r.stderr}`);
		assert.ok(elapsed < 2000, `kill must land well under 2s, took ${elapsed}ms`);
	});

	test("the win32 timeout path kills the tree and still reports the timeout promptly", async () => {
		const t0 = Date.now();
		const r = await defaultRunCmd("sh", ["-c", "sleep 10"], { cwd: tmpdir(), timeoutMs: 100, platform: "win32" });
		const elapsed = Date.now() - t0;
		assert.equal(r.timedOut, true);
		assert.ok(elapsed < 3000, `the win32 kill path must not hang, took ${elapsed}ms`);
	});

	test("timeoutMs does not fire for a child that exits in time", async () => {
		const r = await defaultRunCmd("sleep", ["0.05"], { cwd: tmpdir(), timeoutMs: 5000 });
		assert.equal(r.exitCode, 0);
		assert.ok(!r.stderr.includes("timed out"));
	});
});

describe("run-cmd timeout escalation (T1/T2/T3, SPEC CH 2026-11-15)", () => {
	function bounded<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
		let timer: NodeJS.Timeout | undefined;
		p.then(
			() => clearTimeout(timer),
			() => clearTimeout(timer),
		);
		return Promise.race([
			p,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error(`${label}: run-cmd did not resolve within ${ms}ms`)), ms);
			}),
		]);
	}

	test("T1a: SIGTERM-ignoring child is SIGKILLed after the grace and returns bounded", async () => {
		const t0 = Date.now();
		const r = await bounded(
			defaultRunCmd("sh", ["-c", 'trap "" TERM; sleep 30'], { cwd: tmpdir(), timeoutMs: 100 }),
			6000,
			"T1a",
		);
		const elapsed = Date.now() - t0;
		assert.ok(r.exitCode !== 0, `expected non-zero exit, got ${r.exitCode}`);
		assert.ok(r.stderr.includes("timed out"), `stderr should note the timeout, got: ${r.stderr}`);
		assert.ok(elapsed < 4500, `SIGTERM→SIGKILL escalation must stay bounded, took ${elapsed}ms`);
	});

	test("T1b: grandchild holding the stdio pipes still resolves bounded", async () => {
		const t0 = Date.now();
		const r = await bounded(
			// The shell execs into sleep 30 (dies on SIGTERM); the orphaned
			// `sleep 5` keeps the shared stdout pipe open, so `close` cannot
			// fire until it exits — unless the adapter drains + destroys.
			defaultRunCmd("sh", ["-c", "sleep 5 & echo $! >&2; exec sleep 30"], { cwd: tmpdir(), timeoutMs: 100 }),
			6000,
			"T1b",
		);
		try {
			const elapsed = Date.now() - t0;
			assert.ok(r.exitCode !== 0);
			assert.ok(r.stderr.includes("timed out"));
			assert.ok(elapsed < 2000, `pipe drain must bound the resolve, took ${elapsed}ms`);
		} finally {
			const pid = Number(r.stderr.match(/^\d+$/m)?.[0]);
			if (pid > 0) try { process.kill(pid, "SIGKILL"); } catch {}
		}
	});

	test("T2: timer firing after the child already exited resolves with the REAL exit code", async () => {
		const t0 = Date.now();
		const r = await bounded(
			defaultRunCmd("sh", ["-c", "echo hi; sleep 3 & echo $! >&2; exit 0"], { cwd: tmpdir(), timeoutMs: 100 }),
			2500,
			"T2",
		);
		try {
			const elapsed = Date.now() - t0;
			assert.equal(r.exitCode, 0, `real exit code expected, got ${r.exitCode} (stderr: ${r.stderr})`);
			assert.match(r.stdout, /hi/);
			assert.ok(!r.stderr.includes("timed out"), "an exited child is not a timeout");
			assert.ok(elapsed < 2000, `must not wait for the orphaned pipe, took ${elapsed}ms`);
		} finally {
			const pid = Number(r.stderr.match(/^\d+$/m)?.[0]);
			if (pid > 0) try { process.kill(pid, "SIGKILL"); } catch {}
		}
	});

	test("T5: child dead before a due timer is processed → real exit code", async () => {
		// libuv runs timers BEFORE poll in one iteration: a child that died
		// while the loop was blocked plus a timer due in the same iteration
		// used to see exited === false (the exit callback has not run yet),
		// mark timedOut and SIGTERM a zombie — resolving exitCode 1 /
		// timedOut: true instead of the real exit code. Deferring the timer
		const p = defaultRunCmd("sh", ["-c", "exit 0"], { cwd: tmpdir(), timeoutMs: 5 });
		const end = Date.now() + 300;
		while (Date.now() < end) {
		}
		const r = await p;
		assert.equal(r.exitCode, 0, `real exit code expected, got ${r.exitCode} (stderr: ${r.stderr})`);
		assert.equal(r.timedOut, undefined, "a child that died before the timer is not a timeout");
	});

	test("T3: timeoutMs <= 0 means NO timeout (Node convention)", async () => {
		const r = await defaultRunCmd("sleep", ["0.1"], { cwd: tmpdir(), timeoutMs: 0 });
		assert.equal(r.exitCode, 0, `sleep 0.1 must survive a 0 timeout, got ${r.exitCode} (${r.stderr})`);
		assert.ok(!r.stderr.includes("timed out"));
	});

	test("T3: non-finite timeoutMs means NO timeout", async () => {
		for (const t of [Number.NaN, Number.POSITIVE_INFINITY]) {
			const r = await defaultRunCmd("sleep", ["0.05"], { cwd: tmpdir(), timeoutMs: t });
			assert.equal(r.exitCode, 0, `sleep must survive timeoutMs=${t}, got ${r.exitCode} (${r.stderr})`);
		}
	});
});

describe("run-cmd env merge (D-FX-1)", () => {
	const PROBE = "FX_RUN_CMD_PROBE_SHOULD_NOT_BE_SET_ANYWHERE";

	test("env is merged over process.env and visible to the child", async () => {
		const r = await defaultRunCmd("sh", ["-c", `printf %s "$${PROBE}"`], {
			cwd: tmpdir(),
			env: { [PROBE]: "on" },
		});
		assert.equal(r.exitCode, 0);
		assert.equal(r.stdout, "on");
	});

	test("without env the probe variable is absent (no accidental leakage)", async () => {
		const r = await defaultRunCmd("sh", ["-c", `printf %s "$${PROBE}"`], { cwd: tmpdir() });
		assert.equal(r.exitCode, 0);
		assert.equal(r.stdout, "");
	});
});

describe("run-cmd legacy behavior (no new opts)", () => {
	test("no timeoutMs/env: fast command resolves with its real exit code", async () => {
		const r = await defaultRunCmd("sh", ["-c", "echo legacy"], { cwd: tmpdir() });
		assert.equal(r.exitCode, 0);
		assert.match(r.stdout, /legacy/);
	});

	test("injected fakes still receive the full opts object (signature compatible)", async () => {
		let seen: unknown;
		setRunCmd(async (_cmd, _args, opts) => {
			seen = opts;
			return { stdout: "", stderr: "", exitCode: 0 };
		});
		await runCmd("git", ["status"], { cwd: tmpdir(), timeoutMs: 5, env: { A: "b" } });
		assert.deepEqual(seen, { cwd: tmpdir(), timeoutMs: 5, env: { A: "b" } });
	});
});
