import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";

import { FakeHost } from "../contracts/fake-host.ts";
import notesExtension from "../../extensions/notes/index.ts";
import { buildIndexBlock } from "../../extensions/notes/index-block.ts";
import type { NoteFile } from "../../extensions/notes/notes-dir.ts";
import { localHostName, vaultNotesDir, vaultNotesDirs } from "../../lib/agent-paths.ts";
import { setCoreEconomyPath } from "../../lib/core-economy.ts";
import coreExtension from "../../extensions/index.ts";

let home: string;
let prevHome: string | undefined;
let cwd: string;
let vault: string;

function defaultNotesDir(): string {
	return vaultNotesDir(cwd, vault);
}

function note(dir: string, slug: string, description?: string, pinned = false, body = "body"): string {
	mkdirSync(dir, { recursive: true });
	const path = join(dir, `${slug}.md`);
	writeFileSync(
		path,
		description === undefined
			? `# ${slug} title\n\nno frontmatter here\n`
			: `---\nname: ${slug}\ndescription: ${description}\nmetadata:\n  type: project${pinned ? "\n  pinned: true" : ""}\n---\n\n${body}\n`,
	);
	return path;
}

function writeConfig(dir: string, notesIndex: Record<string, unknown>): string {
	const file = join(dir, "core-economy.json");
	writeFileSync(file, JSON.stringify({ notesIndex }));
	setCoreEconomyPath(file);
	return file;
}

async function firstRun(host: FakeHost, ctx: Record<string, unknown>, messageType = "user"): Promise<string> {
	const handlers = host.handlers.get("before_agent_start") ?? [];
	let event: Record<string, unknown> = { messageType, systemPrompt: "BASE", prompt: "go" };
	for (const h of handlers) {
		const result = (await h(event, ctx)) as Record<string, unknown> | undefined;
		if (result && typeof result === "object") event = { ...event, ...result };
	}
	return event.systemPrompt as string;
}

beforeEach(() => {
	prevHome = process.env.HOME;
	home = mkdtempSync(join(tmpdir(), "notes-home-"));
	cwd = mkdtempSync(join(tmpdir(), "notes-cwd-"));
	vault = join(home, "vault");
	process.env.HOME = home;
	writeConfig(home, { vaultDir: vault });
});
afterEach(() => {
	if (prevHome === undefined) delete process.env.HOME;
	else process.env.HOME = prevHome;
	rmSync(home, { recursive: true, force: true });
	rmSync(cwd, { recursive: true, force: true });
});

describe("notes-index: the only memory feature core keeps", () => {
	it("appends the notes block: pinned first, then one row per note sorted by slug, with the directory line", async () => {
		const dir = defaultNotesDir();
		note(dir, "zeta", "last row");
		note(dir, "alpha", "first row");
		note(dir, "pinned-one", "always on", true, "do this\nalways");
		const host = new FakeHost();
		notesExtension(host.asPi());
		const prompt = await firstRun(host, host.makeCtx({ cwd }));
		expect(prompt.startsWith("BASE\n\n# Project notes\n\nDirectory: ")).toBe(true);
		expect(prompt).toContain(`Directory: ${dir} — read a note with rg/read when a row is relevant.`);
		const pinnedAt = prompt.indexOf("## Pinned memories (always active)");
		const alphaAt = prompt.indexOf("- alpha — first row");
		const zetaAt = prompt.indexOf("- zeta — last row");
		expect(pinnedAt).toBeGreaterThan(0);
		expect(prompt.indexOf("### pinned-one")).toBeGreaterThan(pinnedAt);
		expect(prompt.indexOf("do this\nalways")).toBeGreaterThan(pinnedAt);
		expect(alphaAt).toBeGreaterThan(pinnedAt);
		expect(zetaAt).toBeGreaterThan(alphaAt);
		expect(prompt).not.toContain("- pinned-one —");
		expect(prompt).not.toContain("memory-policy");
	});

	it("is injected into custom-message runs too, with the same text", async () => {
		const dir = defaultNotesDir();
		note(dir, "alpha", "row");
		const host = new FakeHost();
		notesExtension(host.asPi());
		const ctx = host.makeCtx({ cwd });
		const user = await firstRun(host, ctx, "user");
		const custom = await firstRun(host, ctx, "custom");
		expect(custom).toBe(user);
	});

	it("a note without frontmatter falls back to its first heading, one without any heading to (no description); index files are not notes", async () => {
		const dir = defaultNotesDir();
		note(dir, "plain");
		note(dir, "nodesc", undefined);
		writeFileSync(join(dir, "nodesc2.md"), "---\nname: nodesc2\nmetadata:\n  type: project\n---\nbody\n");
		writeFileSync(join(dir, "index.md"), "# hand-written index\n");
		writeFileSync(join(dir, "MEMORY.md"), "# generated index\n");
		const host = new FakeHost();
		notesExtension(host.asPi());
		const prompt = await firstRun(host, host.makeCtx({ cwd }));
		expect(prompt).toContain("- plain — plain title");
		expect(prompt).toContain("- nodesc2 — (no description)");
		expect(prompt).not.toContain("- index —");
		expect(prompt).not.toContain("- MEMORY —");
	});

	it("a missing directory leaves the system prompt untouched", async () => {
		const host = new FakeHost();
		notesExtension(host.asPi());
		expect(await firstRun(host, host.makeCtx({ cwd }))).toBe("BASE");
	});

	it("a path that exists but is not a directory is treated as missing", async () => {
		const dir = defaultNotesDir();
		mkdirSync(join(dir, ".."), { recursive: true });
		writeFileSync(dir, "not a dir");
		const host = new FakeHost();
		notesExtension(host.asPi());
		expect(await firstRun(host, host.makeCtx({ cwd }))).toBe("BASE");
	});

	it("enabled: false disables the module even when the directory exists", async () => {
		note(defaultNotesDir(), "alpha", "row");
		writeConfig(home, { enabled: false });
		const host = new FakeHost();
		notesExtension(host.asPi());
		expect(await firstRun(host, host.makeCtx({ cwd }))).toBe("BASE");
	});

	it("notesIndex.dir overrides the vault resolution", async () => {
		const explicit = join(home, "elsewhere", "host-project");
		note(explicit, "explicit-note", "from the explicit dir");
		note(defaultNotesDir(), "vault-note", "from the vault");
		writeConfig(home, { dir: explicit });
		const host = new FakeHost();
		notesExtension(host.asPi());
		const prompt = await firstRun(host, host.makeCtx({ cwd }));
		expect(prompt).toContain(`Directory: ${explicit}`);
		expect(prompt).toContain("- explicit-note — from the explicit dir");
		expect(prompt).not.toContain("vault-note");
	});

	it("pinned notes (pinned: true in the same directory) are injected first, ahead of the index rows", async () => {
		note(defaultNotesDir(), "global-rule", "pinned global", true, "always");
		note(defaultNotesDir(), "alpha", "row");
		const host = new FakeHost();
		notesExtension(host.asPi());
		const prompt = await firstRun(host, host.makeCtx({ cwd }));
		expect(prompt.indexOf("### global-rule")).toBeGreaterThan(prompt.indexOf("## Pinned memories"));
		expect(prompt.indexOf("## Pinned memories")).toBeLessThan(prompt.indexOf("- alpha — row"));
	});

	it("a session opened in a repository subdirectory resolves the repository's vault directory", async () => {
		const root = mkdtempSync(join(tmpdir(), "notes-repo-"));
		try {
			execFileSync("git", ["init", "-q", root]);
			const sub = join(root, "packages", "a");
			mkdirSync(sub, { recursive: true });
			// git reports the real path (tmpdir is a symlink on macOS); the project is the root's basename
			const dir = vaultNotesDir(sub, vault);
			expect(basename(dir)).toBe(`${localHostName()}-${basename(realpathSync(root))}`);
			note(dir, "root-note", "keyed by the git root");
			const host = new FakeHost();
			notesExtension(host.asPi());
			const prompt = await firstRun(host, host.makeCtx({ cwd: sub }));
			expect(prompt).toContain("- root-note — keyed by the git root");
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("stays byte-identical within a session (a new note does not move it) and rebuilds on session_compact / session_tree / session_start, never via a session projection", async () => {
		const dir = defaultNotesDir();
		note(dir, "alpha", "row");
		const host = new FakeHost();
		notesExtension(host.asPi());
		const ctx = host.makeCtx({ cwd });
		let projections = 0;
		(ctx.sessionManager as Record<string, unknown>).buildSessionProjection = () => {
			projections += 1;
			return { messages: [] };
		};
		const first = await firstRun(host, ctx);
		note(dir, "beta", "added mid-session");
		expect(await firstRun(host, ctx)).toBe(first);
		expect(projections).toBe(0);
		await host.fire("session_compact", {}, ctx);
		expect(await firstRun(host, ctx)).toContain("- beta — added mid-session");
		expect(projections).toBe(0);
		note(dir, "gamma", "after a tree switch");
		expect(await firstRun(host, ctx)).not.toContain("- gamma —");
		await host.fire("session_tree", {}, ctx);
		expect(await firstRun(host, ctx)).toContain("- gamma —");
		note(dir, "delta", "after a new session");
		expect(await firstRun(host, ctx)).not.toContain("- delta —");
		await host.fire("session_start", {}, ctx);
		expect(await firstRun(host, ctx)).toContain("- delta —");
		expect(projections).toBe(0);
	});

	it("an unreadable directory yields a header-only block instead of throwing", async () => {
		const dir = defaultNotesDir();
		note(dir, "alpha", "row");
		chmodSync(dir, 0o000);
		try {
			const host = new FakeHost();
			notesExtension(host.asPi());
			const prompt = await firstRun(host, host.makeCtx({ cwd }));
			expect(prompt).toContain("# Project notes");
			expect(prompt).not.toContain("- alpha —");
		} finally {
			chmodSync(dir, 0o700);
		}
	});

	it("the assembled core injects the block and declares session_recall but no memory tools", async () => {
		note(defaultNotesDir(), "alpha", "row");
		const host = new FakeHost();
		await coreExtension(host.piObject() as never);
		const prompt = await firstRun(host, host.makeCtx({ cwd }));
		expect(prompt).toContain("- alpha — row");
		const registered = [...host.tools.keys()];
		expect(registered).toContain("session_recall");
		const declared = host.activeToolsCalls.at(-1) ?? [];
		for (const gone of ["memory_consolidate", "memory_lookup", "knowledge_search"]) {
			expect(registered).not.toContain(gone);
			expect([...declared]).not.toContain(gone);
		}
	});
});

describe("buildIndexBlock budget", () => {
	const mk = (slug: string, description: string, pinned = false): NoteFile => ({
		path: `/dir/${slug}.md`,
		file: `${slug}.md`,
		slug,
		title: slug,
		description,
		pinned,
		body: "body",
	});

	it("caps rows by bytes and ends with a +N more row", () => {
		const notes = Array.from({ length: 20 }, (_, i) => mk(`n${String(i).padStart(2, "0")}`, "x".repeat(40)));
		const text = buildIndexBlock("/dir", notes, [], 0, 600);
		expect(text).toMatch(/… \+\d+ more$/);
		expect(text).not.toContain("- n19 —");
		expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(600);
	});

	it("pinned caps: at most 5 files, at most 2,000 bytes of pinned blocks; the rest are announced as dropped", () => {
		const many = Array.from({ length: 7 }, (_, i) => ({ ...mk(`p${i}`, "pinned", true), path: `/dir/p${i}.md`, body: "b" }));
		const five = buildIndexBlock("/dir", [], many, 0);
		expect(five.match(/^### p\d$/gm)).toHaveLength(5);
		expect(five).toContain("<!-- notes: 2 pinned note(s) dropped (over budget) -->");
		const heavy = Array.from({ length: 5 }, (_, i) => ({ ...mk(`h${i}`, "pinned", true), path: `/dir/h${i}.md`, body: "x".repeat(600) }));
		const capped = buildIndexBlock("/dir", [], heavy, 0);
		expect(capped.match(/^### h\d$/gm)!.length).toBeLessThan(5);
		expect(capped).toContain("pinned note(s) dropped (over budget)");
	});

	it("a pinned note from the global dir that shares its file name with a local note is one note: the local one", () => {
		const local = { ...mk("shared", "local description", true), path: "/notes/shared.md" };
		const globalPinned = { ...mk("shared", "global description", true), path: "/agent/memory/shared.md", body: "global body" };
		const text = buildIndexBlock("/notes", [local, { ...mk("other", "row"), path: "/notes/other.md" }], [globalPinned], 0);
		expect(text).toContain("### shared\n\nbody");
		expect(text).not.toContain("global body");
		expect(text).toContain("- other — row");
		expect(text).not.toContain("- shared —");
		expect(text).not.toContain("more");
	});

	it("marks over-long descriptions, notes dropped pinned notes and unreadable files", () => {
		const text = buildIndexBlock(
			"/dir",
			[mk("long", "y".repeat(81)), mk("short", "ok")],
			[{ ...mk("big", "pinned", true), body: "z".repeat(1_300) }],
			2,
		);
		expect(text).toContain("- long — " + "y".repeat(81) + " ⚠");
		expect(text).toContain("<!-- notes: 2 file(s) unreadable -->");
		expect(text).toContain("<!-- notes: 1 pinned note(s) dropped (over budget) -->");
	});
});

describe("vault resolution without a configured vault", () => {
	it("injects nothing when neither vaultDir nor dir is configured (the pi project layer is gone)", async () => {
		note(vaultNotesDir(cwd, vault), "alpha", "row");
		writeConfig(home, {});
		const host = new FakeHost();
		notesExtension(host.asPi());
		expect(await firstRun(host, host.makeCtx({ cwd }))).toBe("BASE");
	});

	it("the home directory maps to the global-agent-config project; `~` in vaultDir expands", async () => {
		const dir = join(vault, `${localHostName()}-global-agent-config`);
		note(dir, "global-note", "machine-wide");
		writeConfig(home, { vaultDir: "~/vault" });
		const host = new FakeHost();
		notesExtension(host.asPi());
		const prompt = await firstRun(host, host.makeCtx({ cwd: home }));
		expect(prompt).toContain("- global-note — machine-wide");
	});
});

describe("cross-machine merge", () => {
	it("injects the same project's directories from every machine, this machine first; a duplicate file name is read from this machine", async () => {
		const local = defaultNotesDir();
		note(local, "shared-note", "from this machine");
		note(local, "local-only", "mini");
		const other = join(vault, `OtherHost-${basename(local).slice(localHostName().length + 1)}`);
		note(other, "shared-note", "from the other machine");
		note(other, "other-only", "air");
		note(other, "other-pinned", "pinned elsewhere", true, "pinned on the other machine");
		const host = new FakeHost();
		notesExtension(host.asPi());
		const prompt = await firstRun(host, host.makeCtx({ cwd }));
		expect(prompt).toContain(`Directory: ${local} + ${other} —`);
		expect(prompt.match(/- shared-note — /g)).toHaveLength(1);
		expect(prompt).toContain("- shared-note — from this machine");
		expect(prompt).toContain("- local-only — mini");
		expect(prompt).toContain("- other-only — air");
		expect(prompt).toContain("### other-pinned");
	});

	it("still injects when only another machine's directory exists", async () => {
		const project = basename(defaultNotesDir()).slice(localHostName().length + 1);
		note(join(vault, `OtherHost-${project}`), "other-note", "from the other machine");
		const host = new FakeHost();
		notesExtension(host.asPi());
		const prompt = await firstRun(host, host.makeCtx({ cwd }));
		expect(prompt).toContain("- other-note — from the other machine");
		expect(prompt).not.toContain(" + ");
	});

	it("vaultNotesDirs: this machine first, then the others by name; a project that is a suffix of another is not confused", async () => {
		const project = basename(defaultNotesDir()).slice(localHostName().length + 1);
		mkdirSync(join(vault, `AHost-${project}-deck`), { recursive: true });
		mkdirSync(join(vault, `ZHost-${project}`), { recursive: true });
		mkdirSync(join(vault, `BHost-${project}`), { recursive: true });
		mkdirSync(defaultNotesDir(), { recursive: true });
		expect(vaultNotesDirs(cwd, vault).map((d) => basename(d))).toEqual([basename(defaultNotesDir()), `BHost-${project}`, `ZHost-${project}`]);
	});
});
