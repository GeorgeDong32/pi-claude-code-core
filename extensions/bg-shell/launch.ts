// Vendored from gvanderclay/pi-bg-bash v0.2.1 (MIT). Copyright (c) 2026 Gage Vander Clay.
import { spawn } from "node:child_process";
import {
	accessSync,
	chmodSync,
	closeSync,
	constants,
	mkdirSync,
	openSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import * as pi from "@earendil-works/pi-coding-agent";

import { debug, debugError } from "./debug.ts";
import { needsPipefail, pipefailArgs } from "./pipefail.ts";
import { coreAgentDir } from "../../lib/agent-dir.ts";
import { renameSyncRetry } from "../../lib/fs-retry.ts";

export function closeFd(fd: number): void {
	try {
		closeSync(fd);
	} catch {
	}
}

// A log file cannot be removed while its handle is open on Windows (EBUSY / EPERM).
export function discardOpenLog(fd: number, logPath: string): void {
	closeFd(fd);
	rmSync(logPath, { force: true });
}

const WIN32_RUNNER = join(dirname(fileURLToPath(import.meta.url)), "win32-runner.mjs");

const WRAPPER = [
	"cmd=$1; nonce=$2; shift 3; exec 3>&2 2>/dev/null",
	'( "$@" "$cmd" 2>&3 3>&- ); code=$?',
	'printf "\\n__CC_BG_EXIT__:%s:%s\\n" "$nonce" "$code"',
].join("\n");

const WATCH =
	'pi=$1; grp=$2; nonce=$3; exec 2>/dev/null; while kill -0 "$pi"; do kill -s 0 -- "-$grp" || exit 0; sleep 1; done; kill -s 0 -- "-$grp" || exit 0; printf "\\n__CC_BG_GONE__:%s\\n" "$nonce"; kill -s KILL -- "-$grp"';

export function stateRoot(): string {
	return join(coreAgentDir(), "cc-core", "logs", "bg-shell");
}

export const OWNER_FILE = "owner.pid";

export function sessionLogDir(sessionId: string): string {
	const dir = join(stateRoot(), sessionId);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	if (process.platform !== "win32") chmodSync(dir, 0o700);
	const tmp = join(dir, `${OWNER_FILE}.${process.pid}.tmp`);
	try {
		writeFileSync(tmp, String(process.pid), { mode: 0o600 });
		renameSyncRetry(tmp, join(dir, OWNER_FILE));
	} catch (error) {
		debugError("owner-marker", error, { dir });
		try {
			rmSync(tmp, { force: true });
		} catch (rmError) {
			debugError("owner-marker-rm", rmError, { dir });
		}
	}
	return dir;
}

export function ownerPid(dir: string): number | undefined {
	try {
		const pid = Number(readFileSync(join(dir, OWNER_FILE), "utf8").trim());
		// Bounded like `process.kill`: a larger value throws rather than answering liveness.
		return Number.isInteger(pid) && pid > 1 && pid <= 0x7fffffff ? pid : undefined;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") debugError("owner-pid", error, { dir });
		return undefined;
	}
}

/** How pi hands the command to its shell: as the last argument, on stdin, or in
 * `PI_BASH_COMMAND` (Git Bash builds cut long `bash -c` arguments; the shell
 * unsets the variable before the command runs). */
export type CommandTransport = "argv" | "stdin" | "env";

export type ShellConfig = { shell: string; args: string[]; commandTransport?: CommandTransport };

export type Shell = { shell: string; args: string[]; env: NodeJS.ProcessEnv; commandTransport?: CommandTransport };

// pi's existsSync uses stat, which rejects runnable Windows Store aliases (nodejs/node#36790).
function shellPathExists(path: string): boolean {
	try {
		accessSync(path, constants.F_OK);
		return true;
	} catch {
		return false;
	}
}

// pi 1.11's cacheShellConfig is not exported from the package root; on win32, getShellConfig spawns where.exe/git synchronously.
export function createShellConfigResolver(
	resolve: () => ShellConfig | undefined,
	opts: { platform?: NodeJS.Platform; exists?: (path: string) => boolean } = {},
): () => ShellConfig | undefined {
	const exists = opts.exists ?? shellPathExists;
	let cached: ShellConfig | undefined;
	return () => {
		if ((opts.platform ?? process.platform) !== "win32") return resolve();
		if (!cached || !exists(cached.shell)) {
			cached = undefined;
			cached = resolve();
		}
		return cached;
	};
}

const piApi = pi as unknown as Record<string, ((...args: never[]) => unknown) | undefined>;
const resolveCachedShellConfig = createShellConfigResolver(
	() => piApi.getShellConfig?.() as ShellConfig | undefined,
);

// pi's getShellConfig/getShellEnv exports vary across pi versions and can throw — resolveShell must degrade (missing → `sh -c` / process.env + <agent dir>/bin).
export function resolveShell(): Shell {
	let shell = "sh";
	let args = ["-c"];
	let commandTransport: CommandTransport = "argv";
	try {
		const config = resolveCachedShellConfig();
		if (config !== undefined) {
			({ shell, args } = config);
			if (config.commandTransport === "stdin" || config.commandTransport === "env") commandTransport = config.commandTransport;
		}
	} catch (error) {
		debugError("shell-config", error);
	}
	let env: NodeJS.ProcessEnv | undefined;
	try {
		env = piApi.getShellEnv?.() as NodeJS.ProcessEnv | undefined;
	} catch (error) {
		debugError("shell-env", error);
	}
	if (env === undefined) {
		env = { ...process.env };
		try {
			const bin = join(piApi.getAgentDir?.() as string, "bin");
			const key = Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "PATH";
			const current = env[key] ?? "";
			if (!current.split(delimiter).includes(bin)) env[key] = [bin, current].filter(Boolean).join(delimiter);
		} catch (error) {
			debugError("agent-dir", error);
		}
	}
	return { shell, args, env, commandTransport };
}

export type LaunchOptions = {
	command: string;
	cwd: string;
	logPath: string;
	nonce: string;
	shell?: Shell;
	piPid?: number;
	sessionEnv?: Record<string, string>;
	/** win32 starts the Node runner instead of the POSIX `sh` wrapper; defaults to this process. */
	platform?: NodeJS.Platform;
};

export const SESSION_ENV_KEYS = ["PI_SESSION_ID", "PI_SESSION_FILE", "PI_PROVIDER", "PI_MODEL", "PI_REASONING_LEVEL"];

export async function launch(options: LaunchOptions): Promise<number> {
	const { command, cwd, logPath, nonce } = options;
	try {
		accessSync(cwd, constants.F_OK);
	} catch (error) {
		debugError("launch-cwd", error, { cwd });
		throw new Error(`Working directory does not exist: ${cwd}\nCannot execute bash commands.`);
	}
	const resolvedShell = options.shell ?? resolveShell();
	const { shell, args, env: base } = resolvedShell;
	const finalArgs = needsPipefail(command) ? pipefailArgs(shell, args) : args;
	if (finalArgs !== args) debug("pipefail", { shell, command: command.slice(0, 200) });
	const env = { ...base };
	for (const key of SESSION_ENV_KEYS) delete env[key];
	Object.assign(env, options.sessionEnv);
	const fd = openSync(logPath, "wx", 0o600);
	try {
		if ((options.platform ?? process.platform) === "win32") return await launchRunner({ ...options, shell: resolvedShell, finalArgs, env, fd, logPath });
		const child = spawn(
			"sh",
			["-c", WRAPPER, "cc-bg", command, nonce, String(options.piPid ?? process.pid), shell, ...finalArgs],
			{
				cwd,
				env,
				detached: true,
				stdio: ["ignore", fd, fd],
			},
		);
		await new Promise<void>((resolve, reject) => {
			child.once("spawn", resolve);
			child.once("error", reject);
		});
		child.on("error", (error) => debugError("child-error", error, { pid: child.pid })); // a later error must not become an uncaught exception
		child.unref();
		if (child.pid === undefined) throw new Error(`could not start the shell for ${JSON.stringify(command)}`);
		try {
			const watcher = spawn(
				"sh",
				["-c", WATCH, "cc-bg-watch", String(options.piPid ?? process.pid), String(child.pid), nonce],
				{ detached: true, stdio: ["ignore", fd, fd] },
			);
			watcher.on("error", (error) => debugError("watcher-error", error, { pid: child.pid }));
			watcher.unref();
		} catch (error) {
			debugError("watcher-spawn", error, { pid: child.pid });
		}
		return child.pid;
	} catch (error) {
		discardOpenLog(fd, logPath);
		throw error;
	} finally {
		closeFd(fd);
	}
}

// One JSON value in the environment carries the whole launch, so the command never
// crosses a Windows command line (quoting, the ~8 KB cut) and the runner drops
// it before the command runs. The runner writes the same __CC_BG_EXIT__ /
// __CC_BG_GONE__ markers as the POSIX wrapper and watcher.
async function launchRunner(options: LaunchOptions & { shell: Shell; finalArgs: string[]; env: NodeJS.ProcessEnv; fd: number; logPath: string }): Promise<number> {
	const spec = JSON.stringify({
		command: options.command,
		nonce: options.nonce,
		piPid: options.piPid ?? process.pid,
		shell: options.shell.shell,
		args: options.finalArgs,
		commandTransport: options.shell.commandTransport ?? "argv",
		cwd: options.cwd,
	});
	const child = spawn(process.execPath, [WIN32_RUNNER], {
		cwd: options.cwd,
		env: { ...options.env, CC_CORE_BG_SPEC: spec },
		detached: true,
		windowsHide: true,
		stdio: ["ignore", options.fd, options.fd],
	});
	try {
		await new Promise<void>((resolve, reject) => {
			child.once("spawn", resolve);
			child.once("error", reject);
		});
	} catch (error) {
		throw error;
	}
	child.on("error", (error) => debugError("runner-error", error, { pid: child.pid }));
	child.unref();
	if (child.pid === undefined) throw new Error(`could not start the background runner for ${JSON.stringify(options.command)}`);
	return child.pid;
}
