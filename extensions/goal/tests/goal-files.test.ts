import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createGoal } from "../goal-record.ts";
import {
	activePathForGoal,
	atomicWriteGoalFile,
	archiveGoalFile,
	archivedPathForGoal,
	parseGoalFile,
	readActiveGoalFiles,
	readActiveGoalPool,
	serializeGoalFile,
	writeActiveGoalFile,
} from "../storage/goal-files.ts";

function tempCtx(): { cwd: string } {
	return { cwd: mkdtempSync(path.join(tmpdir(), "pi-goal-files-")) };
}

function cleanup(ctx: { cwd: string }): void {
	rmSync(ctx.cwd, { recursive: true, force: true });
}

test("serializeGoalFile and parseGoalFile round-trip metadata while allowing prompt body edits", () => {
	const ctx = tempCtx();
	try {
		const goal = createGoal({
			objective: "=== Goal ===\nObjective: original",
			autoContinue: true,
		}, Date.UTC(2026, 0, 2, 3, 4, 5));
		const filePath = path.join(ctx.cwd, "goal.md");
		const edited = serializeGoalFile(goal).replace(
			"=== Goal ===\nObjective: original\n\n## Progress",
			"=== Goal ===\nObjective: edited on disk\n\n## Progress",
		);
		writeFileSync(filePath, edited, "utf8");

		const parsed = parseGoalFile(filePath);
		assert.ok(parsed);
		assert.equal(parsed.id, goal.id);
		assert.equal(parsed.objective, "=== Goal ===\nObjective: edited on disk");
		assert.equal(parsed.status, "active");
	} finally {
		cleanup(ctx);
	}
});

test("goal file paths stay under active and archive roots even with unsafe metadata", () => {
	const ctx = tempCtx();
	try {
		const goal = createGoal({
			objective: "Persist safely",
			autoContinue: true,
		}, Date.UTC(2026, 0, 2, 3, 4, 5));
		const unsafe = { ...goal, activePath: "../escape.md", archivedPath: ".pi/goals/not-archive.md" };

		assert.match(activePathForGoal(ctx, unsafe), /^\.pi\/goals\/active_goal_/);
		assert.match(archivedPathForGoal(ctx, unsafe), /^\.pi\/goals\/archived\/goal_/);

		const active = writeActiveGoalFile(ctx, unsafe);
		assert.match(active.activePath ?? "", /^\.pi\/goals\/active_goal_/);
		const activeFile = path.join(ctx.cwd, active.activePath ?? "missing");
		assert.match(readFileSync(activeFile, "utf8"), /# Goal Prompt/);
		assert.equal(pathExists(path.join(ctx.cwd, "..", "escape.md")), false);

		const archived = archiveGoalFile(ctx, active);
		assert.equal(archived.activePath, undefined);
		assert.match(archived.archivedPath ?? "", /^\.pi\/goals\/archived\/goal_/);
	} finally {
		cleanup(ctx);
	}
});

test("readActiveGoalFiles scans deterministic safe active goal files only", () => {
	const ctx = tempCtx();
	try {
		mkdirSync(path.join(ctx.cwd, ".pi/goals"), { recursive: true });
		const first = writeActiveGoalFile(ctx, {
			...createGoal({ objective: "First", autoContinue: true }, Date.UTC(2026, 0, 2, 3, 4, 5)),
			id: "b-goal",
		});
		const second = writeActiveGoalFile(ctx, {
			...createGoal({ objective: "Second", autoContinue: true }, Date.UTC(2026, 0, 1, 3, 4, 5)),
			id: "a-goal",
		});
		writeFileSync(path.join(ctx.cwd, ".pi/goals", "active_goal_invalid.md"), "not json", "utf8");
		writeFileSync(path.join(ctx.cwd, ".pi/goals", "note.md"), serializeGoalFile(first), "utf8");
		try {
			symlinkSync(path.join(ctx.cwd, first.activePath ?? "missing"), path.join(ctx.cwd, ".pi/goals", "active_goal_symlink.md"));
		} catch {}

		const goals = readActiveGoalFiles(ctx);
		assert.deepEqual(goals.map((goal) => goal.id), ["a-goal", "b-goal"]);
		assert.deepEqual(goals.map((goal) => goal.activePath), [second.activePath, first.activePath]);

		const pool = readActiveGoalPool(ctx);
		assert.deepEqual(Array.from(pool.keys()).sort(), ["a-goal", "b-goal"]);
	} finally {
		cleanup(ctx);
	}
});

function pathExists(filePath: string): boolean {
	try {
		readFileSync(filePath);
		return true;
	} catch {
		return false;
	}
}

test("W-PR2.2: a failed rename leaves no temporary file behind and the error propagates", () => {
	const cwd = mkdtempSync(path.join(tmpdir(), "goal-files-"));
	try {
		mkdirSync(path.join(cwd, ".pi", "goals", "blocked.md"), { recursive: true });
		assert.throws(() => atomicWriteGoalFile({ cwd }, ".pi/goals", ".pi/goals/blocked.md", "content"), /blocked|EISDIR|ENOTDIR|EEXIST|rename/);
		assert.deepEqual(readdirSync(path.join(cwd, ".pi", "goals")).filter((name) => name.endsWith(".tmp")), []);
		atomicWriteGoalFile({ cwd }, ".pi/goals", ".pi/goals/ok.md", "content");
		assert.equal(readFileSync(path.join(cwd, ".pi", "goals", "ok.md"), "utf8"), "content");
		assert.deepEqual(readdirSync(path.join(cwd, ".pi", "goals")).filter((name) => name.endsWith(".tmp")), []);
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});

test("W-C4: serialized goal files no longer carry a Sisyphus mode line; legacy files with one still parse", () => {
	const ctx = tempCtx();
	try {
		const goal = createGoal({ objective: "=== Goal ===\nObjective: plain", autoContinue: true }, Date.UTC(2026, 0, 2, 3, 4, 5));
		const text = serializeGoalFile(goal);
		assert.doesNotMatch(text, /sisyphus/i);
		const legacyPath = path.join(ctx.cwd, "legacy.md");
		const legacy = text.replace("- Auto-continue: on", "- Auto-continue: on\n- Sisyphus mode: yes (prompt/criteria style)");
		writeFileSync(legacyPath, legacy, "utf8");
		const parsed = parseGoalFile(legacyPath);
		assert.ok(parsed);
		assert.equal(parsed.id, goal.id);
		assert.equal(Object.hasOwn(parsed, "sisyphus"), false);
	} finally {
		cleanup(ctx);
	}
});
