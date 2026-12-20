import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";

import { discardOpenLog, launch } from "../launch.ts";

// The runner is plain Node: these tests drive it as a real child process on macOS / Linux too.
const runnerPath = join(dirname(fileURLToPath(import.meta.url)), "..", "win32-runner.mjs");
const PI_ENV_RUNNER = ': "${PI_BASH_COMMAND?pi: the command was not passed in PI_BASH_COMMAND}"; eval -- "unset PI_BASH_COMMAND; $PI_BASH_COMMAND"';

const work = join(tmpdir(), `cc-bg-runner-${process.pid}`);
mkdirSync(work, { recursive: true });
after(() => rmSync(work, { recursive: true, force: true }));

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function within(ms: number, done: () => boolean): Promise<boolean> {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		if (done()) return true;
		await sleep(50);
	}
	return done();
}

function startRunner(spec: Record<string, unknown>, logPath: string) {
	const fd = openSync(logPath, "wx", 0o600);
	const child = spawn(process.execPath, [runnerPath], {
		cwd: work,
		env: { ...process.env, CC_CORE_BG_SPEC: JSON.stringify(spec) },
		stdio: ["ignore", fd, fd],
	});
	closeSync(fd);
	return child;
}

const log = (name: string) => readFileSync(join(work, name), "utf8");
const exited = (child: { once: (event: "exit", listener: (code: number | null) => void) => unknown }) =>
	new Promise<number | null>((resolve) => child.once("exit", resolve));

describe("win32-runner.mjs (spec 2026-12-20 Feature 2)", () => {
	it("writes the EXIT marker with the command's code after its stdout and stderr, and the command never sees CC_CORE_BG_SPEC", async () => {
		const child = startRunner({ command: "echo out; echo err >&2; env | grep -c '^CC_CORE_BG_SPEC='; exit 7", nonce: "n1", piPid: process.pid, shell: "sh", args: ["-c"], commandTransport: "argv", cwd: work }, join(work, "exit.log"));
		assert.equal(await exited(child), 0, "the runner itself exits 0 like the POSIX wrapper");
		const text = log("exit.log");
		assert.ok(text.includes("out\n"), text);
		assert.ok(text.includes("err\n"), text);
		assert.ok(text.includes("\n0\n"), `grep -c must count zero CC_CORE_BG_SPEC lines in the command env:\n${text}`);
		assert.ok(text.endsWith("\n__CC_BG_EXIT__:n1:7\n"), text);
	});

	it("feeds the command over stdin for the stdin transport", async () => {
		const child = startRunner({ command: "echo from-stdin", nonce: "n2", piPid: process.pid, shell: "sh", args: ["-s"], commandTransport: "stdin", cwd: work }, join(work, "stdin.log"));
		await exited(child);
		const text = log("stdin.log");
		assert.ok(text.includes("from-stdin\n"), text);
		assert.ok(text.endsWith("\n__CC_BG_EXIT__:n2:0\n"), text);
	});

	it("passes the command in PI_BASH_COMMAND for pi's env transport, which the shell unsets before the command runs", async () => {
		const child = startRunner({ command: "echo via-env; env | grep -c '^PI_BASH_COMMAND='; true", nonce: "n3", piPid: process.pid, shell: "sh", args: ["-c", PI_ENV_RUNNER], commandTransport: "env", cwd: work }, join(work, "env.log"));
		await exited(child);
		const text = log("env.log");
		assert.ok(text.includes("via-env\n"), text);
		assert.ok(text.includes("\n0\n"), `PI_BASH_COMMAND must not reach the command:\n${text}`);
		assert.ok(text.endsWith("\n__CC_BG_EXIT__:n3:0\n"), text);
	});

	it("writes GONE and kills the whole child tree within 2s of pi's exit", { timeout: 15000 }, async () => {
		const pi = spawn("sh", ["-c", "sleep 0.3"], { stdio: "ignore" });
		assert.ok(pi.pid !== undefined);
		const child = startRunner({ command: "sleep 30 & echo \"sleeppid=$!\"; wait", nonce: "n4", piPid: pi.pid, shell: "sh", args: ["-c"], commandTransport: "argv", cwd: work }, join(work, "gone.log"));
		assert.ok(await within(10000, () => log("gone.log").includes("__CC_BG_GONE__")), "the GONE marker lands after pi exits");
		const markerAt = Date.now();
		const sleepPid = Number(/sleeppid=(\d+)/.exec(log("gone.log"))?.[1]);
		assert.ok(Number.isInteger(sleepPid) && sleepPid > 0);
		assert.ok(await within(2000, () => { try { process.kill(sleepPid, 0); return false; } catch { return true; } }), `sleep ${sleepPid} survives pi's exit`);
		assert.ok(Date.now() - markerAt < 2500);
		assert.ok(!log("gone.log").includes("__CC_BG_EXIT__"), "a task killed by the cleanup gets no EXIT marker");
		assert.notEqual(await exited(child), undefined);
	});

	it("a shell that cannot start ends the log with exit code 127", async () => {
		const child = startRunner({ command: "echo never", nonce: "n5", piPid: process.pid, shell: "/nonexistent/shell-xyz", args: ["-c"], commandTransport: "argv", cwd: work }, join(work, "noshell.log"));
		await exited(child);
		assert.ok(log("noshell.log").endsWith("\n__CC_BG_EXIT__:n5:127\n"), log("noshell.log"));
	});

	it("launch() on the win32 path spawns the runner and returns its pid", { timeout: 15000 }, async () => {
		const logPath = join(work, "launch.log");
		const pid = await launch({ command: "echo via-launch", cwd: work, logPath, nonce: "n6", platform: "win32", shell: { shell: "sh", args: ["-c"], env: process.env } });
		assert.ok(Number.isInteger(pid) && pid > 1);
		assert.ok(await within(8000, () => readFileSync(logPath, "utf8").endsWith("\n__CC_BG_EXIT__:n6:0\n")), readFileSync(logPath, "utf8"));
	});
});

describe("a failed spawn discards the log only after closing it (review 2026-12-21)", () => {
	it("closes the handle, removes the log and rethrows the spawn error unchanged, on both launch paths", async () => {
		const notADir = join(work, "not-a-dir");
		writeFileSync(notADir, "file, not a directory: accessSync passes, spawn fails");
		for (const platform of ["darwin", "win32"] as const) {
			const logPath = join(work, `discard-${platform}.log`);
			await assert.rejects(
				launch({ command: "echo x", cwd: notADir, logPath, nonce: "n8", platform, shell: { shell: "sh", args: ["-c"], env: process.env } }),
				(error: NodeJS.ErrnoException) => error.code === "ENOENT" || error.code === "ENOTDIR",
			);
			assert.equal(existsSync(logPath), false, `${platform}: the log is removed`);
		}
	});

	it("discardOpenLog closes the handle before removing the file and tolerates a second close", () => {
		const path = join(work, "discard-open.log");
		const fd = openSync(path, "wx", 0o600);
		writeSync(fd, "partial");
		discardOpenLog(fd, path);
		assert.equal(existsSync(path), false);
		assert.throws(() => fstatSync(fd), { code: "EBADF" });
	});
});

