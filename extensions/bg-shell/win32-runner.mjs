// The Windows counterpart of launch.ts's POSIX `sh` wrapper and watcher, as a
// detached Node process: same log markers, no shell quoting, no process groups.
import { spawn, spawnSync } from "node:child_process";
import { writeSync } from "node:fs";
import { join } from "node:path";

const SPEC_VAR = "CC_CORE_BG_SPEC";
const COMMAND_ENV_VAR = "PI_BASH_COMMAND";
const POLL_MS = 1000;

function mark(text) {
	writeSync(1, text);
}

function alive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error.code === "EPERM";
	}
}

function killTree(pid) {
	if (process.platform === "win32") {
		const root = process.env.SystemRoot;
		const taskkill = root ? join(root, "System32", "taskkill.exe") : "taskkill";
		const result = spawnSync(taskkill, ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
		return result.status === 0 || !alive(pid);
	}
	for (const target of [-pid, pid]) {
		try {
			process.kill(target, "SIGKILL");
		} catch {
		}
	}
	return !alive(pid);
}

function main() {
	const raw = process.env[SPEC_VAR];
	delete process.env[SPEC_VAR];
	if (!raw) {
		mark("cc-core bg-shell runner: CC_CORE_BG_SPEC is missing\n");
		process.exit(2);
	}
	const spec = JSON.parse(raw);
	const { command, nonce, piPid } = spec;
	const transport = spec.commandTransport ?? "argv";
	const env = { ...process.env };
	let args = Array.isArray(spec.args) ? [...spec.args] : [];
	if (transport === "env") env[COMMAND_ENV_VAR] = command;
	else if (transport !== "stdin") args.push(command);

	let gone = false;
	const child = spawn(spec.shell, args, {
		cwd: spec.cwd,
		env,
		detached: process.platform !== "win32",
		windowsHide: true,
		stdio: [transport === "stdin" ? "pipe" : "ignore", "inherit", "inherit"],
	});
	if (transport === "stdin") {
		child.stdin?.on("error", () => {});
		child.stdin?.end(command);
	}

	const timer = setInterval(() => {
		if (gone || alive(piPid)) return;
		gone = true;
		mark(`\n__CC_BG_GONE__:${nonce}\n`);
		if (child.pid !== undefined) killTree(child.pid);
		clearInterval(timer);
		setTimeout(() => process.exit(0), 200);
	}, POLL_MS);
	timer.unref?.();

	child.once("error", (error) => {
		clearInterval(timer);
		mark(`\n__CC_BG_EXIT__:${nonce}:${error.code === "ENOENT" ? 127 : 126}\n`);
		process.exit(0);
	});
	child.once("exit", (code) => {
		clearInterval(timer);
		if (gone) return;
		mark(`\n__CC_BG_EXIT__:${nonce}:${code ?? 1}\n`);
		process.exit(0);
	});
}

main();
