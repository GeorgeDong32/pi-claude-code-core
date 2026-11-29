import { homedir } from "node:os";
import { join } from "node:path";

/** The agent config directory core reads and writes: the host's `--agent-dir`
 * (PI_CODING_AGENT_DIR) when set, else `<HOME>/.pi/agent`. HOME is read from
 * process.env (not os.homedir()) so a sandboxed HOME is honored inside
 * worker threads, where os.homedir() still sees the real environment. */
export function coreAgentDir(): string {
	const env = process.env.PI_CODING_AGENT_DIR;
	if (env && env.trim()) {
		if (env === "~") return homedir();
		if (env.startsWith("~/")) return join(homedir(), env.slice(2));
		return env;
	}
	return join(process.env.HOME ?? homedir(), ".pi", "agent");
}
