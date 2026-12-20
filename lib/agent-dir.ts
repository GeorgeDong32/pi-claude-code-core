import { homedir } from "node:os";
import { join } from "node:path";

/** The home directory core resolves `~` against. HOME comes from process.env,
 * not os.homedir(), because a worker thread's os.homedir() still sees the real
 * environment and tests sandbox HOME through process.env. On win32 an MSYS2 /
 * Git Bash shell exports a POSIX-shaped HOME (`/c/Users/x`); win32 path
 * arithmetic would misplace it on the current drive, so only a real win32
 * absolute path (drive or UNC) is honored there. */
function win32Absolute(p: string): boolean {
	return /^[A-Za-z]:[\\/]/.test(p) || /^[\\/]{2}[^\\/]+[\\/]/.test(p);
}

export function userHome(): string {
	const env = process.env.HOME?.trim();
	if (env && (process.platform !== "win32" || win32Absolute(env))) return env;
	return homedir();
}

/** The agent config directory core reads and writes: the host's `--agent-dir`
 * (PI_CODING_AGENT_DIR) when set, else `<HOME>/.pi/agent`. */
export function coreAgentDir(): string {
	const home = userHome();
	const env = process.env.PI_CODING_AGENT_DIR?.trim();
	if (!env) return join(home, ".pi", "agent");
	if (env === "~") return home;
	if (env.startsWith("~/") || (process.platform === "win32" && env.startsWith("~\\"))) return join(home, env.slice(2));
	return env;
}
