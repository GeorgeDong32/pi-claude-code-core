import { homedir } from "node:os";
import { join } from "node:path";

/** The agent config directory core reads and writes: the host's `--agent-dir`
 * (PI_CODING_AGENT_DIR) when set, else `<HOME>/.pi/agent`. HOME comes from
 * process.env, not os.homedir(), because a worker thread's os.homedir() still
 * sees the real environment and tests sandbox HOME through process.env. */
export function coreAgentDir(): string {
	const home = process.env.HOME ?? homedir();
	const env = process.env.PI_CODING_AGENT_DIR?.trim();
	if (!env) return join(home, ".pi", "agent");
	if (env === "~") return home;
	if (env.startsWith("~/")) return join(home, env.slice(2));
	return env;
}
