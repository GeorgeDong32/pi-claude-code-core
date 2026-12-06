import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { PINNED_BODY_MAX } from "../../extensions/notes/index-block.ts";
import { notesDirCacheSize, scanNotesDir, scanNotesDirCached } from "../../extensions/notes/notes-dir.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function notesDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "notes-dir-cache-"));
	dirs.push(dir);
	return dir;
}

function write(dir: string, file: string, content: string): void {
	writeFileSync(join(dir, file), content, "utf8");
}

describe("notes-dir cache (MEM-04)", () => {
	it("a large unpinned note keeps its title and description but not its body; a small pinned note keeps its body", () => {
		const dir = notesDir();
		const bigBody = `intro line\n${"x".repeat(50 * 1024)}`;
		write(dir, "big.md", `---\ndescription: The big one\n---\n# Big Note\n${bigBody}`);
		write(dir, "pinned.md", `---\npinned: true\n---\n# Pinned Note\nkeep me`);
		write(dir, "pinned-big.md", `---\npinned: true\n---\n# Pinned Big\n${"y".repeat(PINNED_BODY_MAX + 1)}`);
		write(dir, "plain.md", `# Plain Note\nfirst paragraph`);

		const scan = scanNotesDir(dir);
		const byFile = new Map(scan.files.map((note) => [note.file, note]));
		const big = byFile.get("big.md")!;
		expect(big.title).toBe("Big Note");
		expect(big.description).toBe("The big one");
		expect(big.body).toBe("");
		const pinned = byFile.get("pinned.md")!;
		expect(pinned.body).toBe("# Pinned Note\nkeep me");
		expect(byFile.get("pinned-big.md")!.body).toBe("");
		const plain = byFile.get("plain.md")!;
		expect(plain.title).toBe("Plain Note");
		expect(plain.description).toBe("Plain Note");
		expect(plain.body).toBe("");

		const cached = scanNotesDirCached(dir);
		expect(cached).toEqual(scan);
		expect(scanNotesDirCached(dir)).toBe(cached);
	});

	it("the directory cache holds at most four directories and evicts the oldest", () => {
		const scanned: string[] = [];
		for (let i = 0; i < 5; i += 1) {
			const dir = notesDir();
			write(dir, `n${i}.md`, `# Note ${i}`);
			scanned.push(dir);
			scanNotesDirCached(dir);
		}
		expect(notesDirCacheSize()).toBe(4);
		expect(scanNotesDirCached(scanned[0]!).files[0]!.title).toBe("Note 0");
		expect(notesDirCacheSize()).toBe(4);
		expect(scanNotesDirCached(scanned[4]!).files[0]!.title).toBe("Note 4");
		expect(notesDirCacheSize()).toBe(4);
	});
});
