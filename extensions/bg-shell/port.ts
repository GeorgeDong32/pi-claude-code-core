// Vendored from gvanderclay/pi-bg-bash v0.2.1 (MIT). Copyright (c) 2026 Gage Vander Clay.
import { type LaunchOptions, launch } from "./launch.ts";
import { killProcessTreeSync } from "../../lib/win32-process.ts";

export type ProcessPort = {
	launch(options: LaunchOptions): Promise<number>;
	signalGroup(pid: number, signal: NodeJS.Signals): boolean;
	groupAlive(pid: number): boolean;
	pidAlive(pid: number): boolean;
};

export type ProcessPortDeps = {
	/** Ends the whole tree under `pid`; answers whether it is gone. */
	treeKill(pid: number, force: boolean): boolean;
};

function reached(send: () => void): boolean {
	try {
		send();
		return true;
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === "ESRCH" || code === "EPERM") return false;
		throw error;
	}
}

// On win32 the task pid is the runner process and its tree is what `detached`
// groups are on POSIX: liveness is the positive pid, and a signal is taskkill
// on the tree (Windows has no SIGTERM for console processes, so every signal
// is the forced call).
function win32Port(deps: Partial<ProcessPortDeps>): ProcessPort {
	const treeKill = deps.treeKill ?? ((pid: number) => killProcessTreeSync(pid));
	const pidAlive = (pid: number) => reached(() => process.kill(pid, 0));
	return {
		launch,
		signalGroup: (pid) => pidAlive(pid) && treeKill(pid, true),
		groupAlive: pidAlive,
		pidAlive,
	};
}

const posixPort: ProcessPort = {
	launch,
	signalGroup: (pid, signal) => reached(() => process.kill(-pid, signal)),
	groupAlive: (pid) => reached(() => process.kill(-pid, 0)),
	pidAlive: (pid) => reached(() => process.kill(pid, 0)),
};

export function createPort(platform: NodeJS.Platform, deps: Partial<ProcessPortDeps> = {}): ProcessPort {
	return platform === "win32" ? win32Port(deps) : posixPort;
}

export const realPort: ProcessPort = createPort(process.platform);

let current: ProcessPort = realPort;

export function processPort(): ProcessPort {
	return current;
}

export function setProcessPort(port: ProcessPort): void {
	current = port;
}
