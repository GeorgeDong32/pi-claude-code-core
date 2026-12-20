import { spawnSync } from "node:child_process";
import { join } from "node:path";

/** taskkill out of the Windows directory, never a same-named program earlier on PATH. */
export function taskkillPath(): string {
	const root = process.env.SystemRoot;
	return root ? join(root, "System32", "taskkill.exe") : "taskkill";
}

/** Ends a process and every descendant Windows still attributes to it. There is no
 * SIGTERM for a console process tree on Windows: without /F taskkill refuses
 * console processes, so the graceful and the forced kill are the same call. */
export function killProcessTreeSync(pid: number): boolean {
	const result = spawnSync(taskkillPath(), ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
	if (result.status === 0) return true;
	return !processAlive(pid);
}

export function processAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}
