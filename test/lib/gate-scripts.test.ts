import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));

describe("gate scripts run the package CLIs through node (spec 2026-12-20 X3.1)", () => {
	it("never exec a node_modules/.bin shim, which Windows cannot exec", () => {
		for (const script of ["scripts/check.mjs", "scripts/run-tests.mjs"]) {
			const text = readFileSync(join(root, script), "utf8");
			expect(text, script).not.toMatch(/"\.bin"/);
			expect(text, script).toMatch(/process\.execPath/);
		}
	});

	it("the JS entries they spawn exist in this install", () => {
		for (const entry of ["typescript/bin/tsc", "vitest/vitest.mjs", "tsx/dist/cli.mjs"]) {
			expect(existsSync(join(root, "node_modules", ...entry.split("/"))), entry).toBe(true);
		}
	});
});
