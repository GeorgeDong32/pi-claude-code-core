import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createShellConfigResolver, type ShellConfig } from "../launch.ts";

const GIT_BASH: ShellConfig = { shell: "C:\\Program Files\\Git\\bin\\bash.exe", args: ["-c", "runner"], commandTransport: "env" };
const ALT_BASH: ShellConfig = { shell: "D:\\Git\\bin\\bash.exe", args: ["-c", "runner"], commandTransport: "env" };

describe("createShellConfigResolver (Windows shell lookup cache)", () => {
	it("caches the resolved config on win32 while the shell file exists, and re-resolves once it disappears", () => {
		let calls = 0;
		const existing = new Set([GIT_BASH.shell]);
		const resolver = createShellConfigResolver(
			() => {
				calls++;
				return calls === 1 ? GIT_BASH : ALT_BASH;
			},
			{ platform: "win32", exists: (path) => existing.has(path) },
		);

		assert.deepEqual(resolver(), GIT_BASH);
		assert.deepEqual(resolver(), GIT_BASH);
		assert.equal(calls, 1);

		existing.delete(GIT_BASH.shell);
		existing.add(ALT_BASH.shell);
		assert.deepEqual(resolver(), ALT_BASH);
		assert.equal(calls, 2);

		assert.deepEqual(resolver(), ALT_BASH);
		assert.equal(calls, 2);
	});

	it("does not cache thrown errors or undefined results on win32", () => {
		let calls = 0;
		const resolver = createShellConfigResolver(
			() => {
				calls++;
				if (calls === 1) throw new Error("lookup failed");
				if (calls === 2) return undefined;
				return GIT_BASH;
			},
			{ platform: "win32", exists: () => true },
		);

		assert.throws(() => resolver(), /lookup failed/);
		assert.equal(resolver(), undefined);
		assert.deepEqual(resolver(), GIT_BASH);
		assert.deepEqual(resolver(), GIT_BASH);
		assert.equal(calls, 3);
	});

	it("clears a stale cached shell before re-resolving so a subsequent failure does not stick", () => {
		let calls = 0;
		let present = true;
		const resolver = createShellConfigResolver(
			() => {
				calls++;
				if (calls === 1) return GIT_BASH;
				if (calls === 2) throw new Error("temporary failure");
				return ALT_BASH;
			},
			{ platform: "win32", exists: () => present },
		);

		assert.deepEqual(resolver(), GIT_BASH);
		present = false;
		assert.throws(() => resolver(), /temporary failure/);
		present = true;
		assert.deepEqual(resolver(), ALT_BASH);
		assert.equal(calls, 3);
	});

	it("never caches or checks existence outside win32", () => {
		let calls = 0;
		let existsCalls = 0;
		const resolver = createShellConfigResolver(
			() => {
				calls++;
				return { shell: "/bin/bash", args: ["-c"] };
			},
			{
				platform: "darwin",
				exists: () => {
					existsCalls++;
					return true;
				},
			},
		);

		resolver();
		resolver();
		assert.equal(calls, 2);
		assert.equal(existsCalls, 0);
	});
});
