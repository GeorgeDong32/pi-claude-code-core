import { renameSync, unlinkSync } from "node:fs";

const TRANSIENT = new Set(["EPERM", "EBUSY", "EACCES"]);
const BACKOFF_MS = [25, 50, 75] as const;

function sleepSync(ms: number): void {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Windows antivirus, the indexer or a just-closed handle can hold a file for a
 * moment after the last writer is done; the same call then works. Off win32 and
 * for any other code the call is made exactly once. */
export function retryTransientWindows<T>(
	op: () => T,
	opts: { platform?: NodeJS.Platform; sleep?: (ms: number) => void } = {},
): T {
	const platform = opts.platform ?? process.platform;
	const sleep = opts.sleep ?? sleepSync;
	for (let attempt = 0; ; attempt += 1) {
		try {
			return op();
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			const wait = BACKOFF_MS[attempt];
			if (platform !== "win32" || code === undefined || !TRANSIENT.has(code) || wait === undefined) throw error;
			sleep(wait);
		}
	}
}

export function renameSyncRetry(from: string, to: string): void {
	retryTransientWindows(() => renameSync(from, to));
}

export function unlinkSyncRetry(path: string): void {
	retryTransientWindows(() => unlinkSync(path));
}
