import { describe, expect, it } from "vitest";
import { renameSyncRetry, retryTransientWindows, unlinkSyncRetry } from "../../lib/fs-retry.ts";

function transient(code: string): Error & { code: string } {
	return Object.assign(new Error(code), { code });
}

describe("retryTransientWindows", () => {
	it("retries EPERM / EBUSY / EACCES on win32 with a short backoff and gives up after 3 retries", () => {
		const sleeps: number[] = [];
		let calls = 0;
		const result = retryTransientWindows(
			() => {
				calls += 1;
				if (calls < 3) throw transient(calls === 1 ? "EPERM" : "EBUSY");
				return "ok";
			},
			{ platform: "win32", sleep: (ms) => sleeps.push(ms) },
		);
		expect(result).toBe("ok");
		expect(calls).toBe(3);
		expect(sleeps).toEqual([25, 50]);

		sleeps.length = 0;
		calls = 0;
		expect(() => retryTransientWindows(() => { calls += 1; throw transient("EACCES"); }, { platform: "win32", sleep: (ms) => sleeps.push(ms) })).toThrow("EACCES");
		expect(calls).toBe(4);
		expect(sleeps).toEqual([25, 50, 75]);
		expect(sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(150);
	});

	it("does not retry other codes, and never retries off win32", () => {
		let calls = 0;
		expect(() => retryTransientWindows(() => { calls += 1; throw transient("ENOENT"); }, { platform: "win32", sleep: () => {} })).toThrow("ENOENT");
		expect(calls).toBe(1);
		calls = 0;
		expect(() => retryTransientWindows(() => { calls += 1; throw transient("EPERM"); }, { platform: "darwin", sleep: () => {} })).toThrow("EPERM");
		expect(calls).toBe(1);
	});
});

describe("renameSyncRetry / unlinkSyncRetry", () => {
	it("behave like their one-shot counterparts when nothing is transient", () => {
		const dir = `${process.env.HOME ?? "/tmp"}/.cc-fs-retry-${process.pid}`;
		expect(() => renameSyncRetry(`${dir}/missing-${Date.now()}`, `${dir}/also-missing`)).toThrow();
		expect(() => unlinkSyncRetry(`${dir}/missing-${Date.now()}`)).toThrow();
	});
});
