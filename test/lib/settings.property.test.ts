import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as fc from "fast-check";

import { readJson, writeJsonAtomic } from "../../lib/settings.ts";

let dir: string | undefined;
afterEach(() => {
	if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
	dir = undefined;
});

describe("settings JSON properties", () => {
	it("readJson never throws on arbitrary file contents and returns an object", () => {
		dir = mkdtempSync(join(tmpdir(), "settings-prop-"));
		const path = join(dir, "prefs.json");
		const fallback = { kept: true };
		fc.assert(
			fc.property(fc.string({ maxLength: 400 }), (contents) => {
				writeFileSync(path, contents, "utf-8");
				let result: unknown;
				expect(() => {
					result = readJson(path, fallback);
				}).not.toThrow();
				expect(result && typeof result === "object" && !Array.isArray(result)).toBe(true);
			}),
			{ numRuns: 400, seed: 20270101 },
		);
	});

	it("readJson returns the fallback for missing, empty and malformed files", () => {
		dir = mkdtempSync(join(tmpdir(), "settings-prop-"));
		const path = join(dir, "prefs.json");
		const fallback = { mode: "ask" };
		const reasons: Array<"missing" | "empty" | "malformed" | "non-object"> = [];
		const garbage = fc.constantFrom("{", "null", "[1,2]", "   ", "not json at all", '{"a":1', "{{{", "[]");
		fc.assert(
			fc.property(garbage, (contents) => {
				writeFileSync(path, contents, "utf-8");
				const result = readJson(path, fallback, (reason) => void reasons.push(reason));
				expect(result).toEqual(fallback);
				expect(reasons.length).toBeGreaterThan(0);
				reasons.length = 0;
			}),
			{ numRuns: 100, seed: 20270101 },
		);
		expect(readJson(join(dir, "missing.json"), fallback)).toEqual(fallback);
	});

	it("writeJsonAtomic then readJson round-trips arbitrary JSON objects", () => {
		dir = mkdtempSync(join(tmpdir(), "settings-prop-"));
		const path = join(dir, "nested", "prefs.json");
		fc.assert(
			fc.property(fc.dictionary(fc.string({ maxLength: 24 }), fc.jsonValue({ maxDepth: 4 }), { maxKeys: 12, minKeys: 1 }), (value) => {
				const jsonCanonical = JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
				writeJsonAtomic(path, value);
				expect(readJson<Record<string, unknown>>(path, {})).toEqual(jsonCanonical);
				const raw = readFileSync(path, "utf-8");
				expect(raw.endsWith("\n")).toBe(true);
				expect(JSON.parse(raw)).toEqual(jsonCanonical);
			}),
			{ numRuns: 200, seed: 20270101 },
		);
	});
});
