import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { remember } from "../../lib/bounded-map.ts";
import { cachedReadsSize, clearCachedReads, readJsonCached } from "../../lib/settings.ts";
import { agentsMdCacheSize, readAgentsMdForClassifier } from "../../extensions/modes/classifier-client.ts";
import { getProjectId, projectIdCacheSize } from "../../extensions/modes/path-safety.ts";
import { globRegExpCacheSize, globToRegExp } from "../../extensions/rules/glob.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tmp = (prefix: string): string => {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	dirs.push(dir);
	return dir;
};

describe("remember (FIFO-bounded memo insert)", () => {
	it("evicts the oldest key only once the limit is reached; re-setting an existing key keeps the size", () => {
		const map = new Map<string, number>();
		for (let i = 0; i < 5; i += 1) remember(map, `k${i}`, i, 3);
		expect([...map.keys()]).toEqual(["k2", "k3", "k4"]);
		remember(map, "k3", 33, 3);
		expect([...map.keys()]).toEqual(["k2", "k3", "k4"]);
		expect(map.get("k3")).toBe(33);
	});
});

describe("MEM-05: module-level caches stay bounded and keep returning the same results", () => {
	it("lib/settings readJsonCached caps at 64 paths", () => {
		clearCachedReads();
		const dir = tmp("bm-settings-");
		for (let i = 0; i < 70; i += 1) {
			const file = join(dir, `${i}.json`);
			writeFileSync(file, JSON.stringify({ i }), "utf8");
			expect(readJsonCached(file, { i: -1 })).toEqual({ i });
		}
		expect(cachedReadsSize()).toBe(64);
		clearCachedReads();
	});

	it("rules globToRegExp caps at 256 patterns", () => {
		const before = globRegExpCacheSize();
		for (let i = 0; i < 300; i += 1) expect(globToRegExp(`p${i}/**/*.ts`).test(`p${i}/x/a.ts`)).toBe(true);
		expect(globRegExpCacheSize()).toBe(256);
		expect(globToRegExp("p299/**/*.ts").source).toContain("p299");
		expect(before).toBeLessThanOrEqual(256);
	});

	it("classifier AGENTS.md cache caps at 32 paths", () => {
		for (let i = 0; i < 40; i += 1) {
			const dir = tmp("bm-agents-");
			writeFileSync(join(dir, "AGENTS.md"), `# agents ${i}\n`, "utf8");
			expect(readAgentsMdForClassifier(dir)).toBe(`# agents ${i}`);
		}
		expect(agentsMdCacheSize()).toBe(32);
	});

	it("path-safety project id cache caps at 64 cwds", () => {
		for (let i = 0; i < 70; i += 1) {
			const dir = tmp("bm-project-");
			mkdirSync(join(dir, ".pi"));
			writeFileSync(join(dir, ".pi", `permission-modes-${i.toString(16).padStart(4, "0")}.md`), "x", "utf8");
			expect(getProjectId(dir)).toBe(i.toString(16).padStart(4, "0"));
		}
		expect(projectIdCacheSize()).toBe(64);
	});
});
