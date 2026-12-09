import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..", "..");

function collectTsFiles(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) {
			if (name === "tests" || name === "node_modules") continue;
			collectTsFiles(path, out);
		} else if (name.endsWith(".ts")) {
			out.push(path);
		}
	}
	return out;
}

const compactionFiles = collectTsFiles(join(root, "extensions", "compaction"));

describe("ST-06 assembly", () => {
	it("compactionController sits after notes-index and before ccPanels/economy", () => {
		const source = readFileSync(join(root, "extensions", "index.ts"), "utf-8");
		const notesAt = source.indexOf("notesExtension,");
		expect(notesAt).toBeGreaterThan(0);
		const compactionAt = source.indexOf("compactionController,");
		const panelsAt = source.indexOf("function ccPanels");
		const economyAt = source.indexOf("economyExtension,");
		expect(economyAt).toBeGreaterThan(0);
		expect(compactionAt).toBeGreaterThan(notesAt);
		expect(compactionAt).toBeLessThan(panelsAt);
		expect(compactionAt).toBeLessThan(economyAt);
		// W-C6: the three builtin rule families share one slot and keep the host
		// handler order they had as separate modules (right after notes-index).
		const familiesAt = source.indexOf("registerBuiltinRuleFamilies,");
		expect(familiesAt).toBeGreaterThan(notesAt);
		expect(familiesAt).toBeLessThan(compactionAt);
	});
});

describe("INV-2 no timers/polling", () => {
	it("every summarizer model call goes through the recording registry (usage entries, kind compaction)", () => {
		const source = readFileSync(join(root, "extensions", "compaction", "index.ts"), "utf-8");
		expect(source.match(/recordedRegistry\(ctx\)\.complete\(/g)).toHaveLength(2);
		expect(source).not.toContain("ctx.modelRegistry.complete(");
		expect(source).toContain('appendSessionUsage(ctx, "compaction", message)');
	});

	it("extensions/compaction has no setInterval and no recursive setTimeout", () => {
		for (const file of compactionFiles) {
			const source = readFileSync(file, "utf-8");
			expect(source, `${file}: setInterval`).not.toContain("setInterval");
			const timerUses = source.match(/setTimeout\(/g) ?? [];
			const recursive = /setTimeout\([^)]*\)\s*[;)].*setTimeout/s.test(source);
			expect(recursive, `${file}: recursive setTimeout`).toBe(false);
			if (timerUses.length > 0) {
				expect(file.endsWith("index.ts"), `${file}: timers only allowed in the fallback wiring`).toBe(true);
				expect(timerUses.length, `${file}: expected exactly 2 setTimeout calls`).toBe(2);
			}
		}
	});
});

describe("INV-3 thinking ownership", () => {
	it("the compaction module never calls setThinkingLevel", () => {
		for (const file of compactionFiles) {
			const source = readFileSync(file, "utf-8");
			expect(source, `${file}`).not.toMatch(/\.setThinkingLevel\(/);
		}
	});
});

describe("FB-06 no cancel path", () => {
	it("extensions/compaction contains no cancel return", () => {
		for (const file of compactionFiles) {
			const source = readFileSync(file, "utf-8");
			expect(/\{\s*cancel|cancel\s*:/.test(source), `${file}: cancel return shape`).toBe(false);
		}
	});
});

describe("APP-04③ core-wide draft exclusivity", () => {
	it("no module outside extensions/compaction produces compaction/context_edit boundary drafts", () => {
		const scanned: Array<[string, string]> = [];
		for (const dir of ["extensions", "lib"]) {
			for (const file of collectTsFiles(join(root, dir))) {
				if (file.includes(join("extensions", "compaction"))) continue;
				if (file.endsWith(".test.ts")) continue;
				scanned.push([file, readFileSync(file, "utf-8")]);
			}
		}
		for (const [file, source] of scanned) {
			expect(source, `${file}: compaction draft`).not.toMatch(/type:\s*"compaction"/);
			expect(source, `${file}: context_edit draft`).not.toMatch(/type:\s*"context_edit"/);
		}
	});
});
