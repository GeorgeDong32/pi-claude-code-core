import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { buildSessionProjection, findTurnStartIndex, SessionManager } from "@earendil-works/pi-coding-agent";
import { prepareCompaction } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/core/compaction/compaction.js";

import { buildPreparation, computeFileLists, formatFileOperations, MODIFIED_FILES_CAP, READ_FILES_CAP } from "../preparation.ts";
import { withMergedFileLists } from "../summarizer.ts";
import type { CutSelection } from "../types.ts";

const COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };

function userMsg(text: string) {
	return { role: "user" as const, content: [{ type: "text" as const, text }], timestamp: Date.now() };
}
function assistantMsg(text: string, toolCalls: Array<{ name: string; path: string }> = []) {
	const content: Array<Record<string, unknown>> = [{ type: "text", text }];
	for (const call of toolCalls) {
		content.push({ type: "toolCall", id: `c-${call.name}-${call.path}`, name: call.name, arguments: { path: call.path } });
	}
	return {
		role: "assistant" as const,
		content,
		timestamp: Date.now(),
		stopReason: "stop" as const,
		usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20, cost: { ...COST } },
	};
}
function toolResultMsg(nested: Array<{ name: string; path: string }> = []) {
	return {
		role: "toolResult" as const,
		content: [{ type: "toolResult", toolCallId: "c-x", output: "ok" }],
		nestedCalls: { calls: nested.map((n) => ({ name: n.name, arguments: { path: n.path } })) },
		timestamp: Date.now(),
	} as never;
}

function cutFromOracle(
	oracle: NonNullable<ReturnType<typeof prepareCompaction>>,
	projection: ReturnType<typeof buildSessionProjection>,
	branch: ReturnType<SessionManager["getBranch"]>,
): CutSelection {
	const index = projection.entries.findIndex((entry) => entry.sourceEntry.id === oracle.firstKeptEntryId);
	assert.ok(index >= 0, "oracle cut exists in projection");
	let turnStartIndex = -1;
	if (oracle.isSplitTurn) {
		// The oracle's preparation does not carry turnStartIndex (it stays on
		// the internal cutPoint) — derive it with the public
		// findTurnStartIndex from the branch, then map by id.
		const firstKeptBranchIndex = branch.findIndex((entry) => (entry as { id?: string }).id === oracle.firstKeptEntryId);
		const startBranchIndex = findTurnStartIndex(branch, firstKeptBranchIndex, 0);
		const startId = (branch[startBranchIndex] as { id?: string } | undefined)?.id;
		const mapped = startId !== undefined ? projection.entries.findIndex((e) => e.sourceEntry.id === startId) : -1;
		assert.ok(mapped >= 0, "oracle turn start exists in projection");
		turnStartIndex = mapped;
	}
	return {
		firstKeptEntryId: oracle.firstKeptEntryId,
		firstKeptEntryIndex: index,
		isSplitTurn: oracle.isSplitTurn,
		turnStartIndex,
		tailTokens: 0,
		boundaryClass: "user",
		score: 0,
	};
}

test("SUM-01 differential: slices/cut/previousSummary match the oracle (plain session)", () => {
	const dir = mkdtempSync(join(tmpdir(), "sc-prep-"));
	try {
		const sm = SessionManager.inMemory(dir);
		sm.appendMessage(userMsg("first user turn with a fairly long body") as never);
		sm.appendMessage(assistantMsg("assistant reply one ".repeat(60)) as never);
		sm.appendMessage(userMsg("second user turn ".repeat(40)) as never);
		sm.appendMessage(assistantMsg("assistant reply two ".repeat(60)) as never);
		sm.appendMessage(userMsg("third user turn, the kept tail") as never);
		sm.appendMessage(assistantMsg("final reply") as never);
		const settings = { enabled: true, reserveTokens: 16000, keepRecentTokens: 60 };
		const branch = sm.getBranch();
		const oracle = prepareCompaction(branch, settings);
		assert.ok(oracle, "oracle defined");
		const projection = buildSessionProjection(branch);
		const mine = buildPreparation({
			projection,
			cut: cutFromOracle(oracle, projection, branch),
			settings,
		});
		assert.ok(mine);
		assert.equal(mine.firstKeptEntryId, oracle.firstKeptEntryId);
		assert.equal(mine.isSplitTurn, oracle.isSplitTurn);
		assert.deepEqual(mine.messagesToSummarize, oracle.messagesToSummarize);
		assert.deepEqual(mine.turnPrefixMessages, oracle.turnPrefixMessages);
		assert.deepEqual(computeFileLists(mine.fileOps), { readFiles: [], modifiedFiles: [] });
		assert.ok(mine.tokensBefore > 0);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("SUM-01/SUM-02 differential: prior pi compaction seeds previousSummary + fileOps; toolCalls match", () => {
	const dir = mkdtempSync(join(tmpdir(), "sc-prep2-"));
	try {
		const sm = SessionManager.inMemory(dir);
		sm.appendMessage(userMsg("old turn one with plenty of text ".repeat(20)) as never);
		sm.appendMessage(assistantMsg("old reply", [{ name: "read", path: "/a/read-only.ts" }, { name: "write", path: "/a/written.ts" }]) as never);
		sm.appendMessage(toolResultMsg([{ name: "edit", path: "/a/edited.ts" }]) as never);
		const keptFrom = sm.getBranch().at(-1)!;
		// PI-generated prior compaction (fromHook falsy) with its own lists.
		sm.appendCompaction(
			"previous narrative summary",
			(keptFrom as { id: string }).id,
			50_000,
			{ readFiles: ["/a/prev-read.ts"], modifiedFiles: ["/a/prev-mod.ts"] },
			false,
		);
		sm.appendMessage(userMsg("new turn one ".repeat(30)) as never);
		sm.appendMessage(assistantMsg("new reply one ".repeat(50), [{ name: "read", path: "/a/read-only.ts" }, { name: "edit", path: "/a/new-edit.ts" }]) as never);
		sm.appendMessage(toolResultMsg() as never);
		sm.appendMessage(userMsg("new turn two ".repeat(30)) as never);
		sm.appendMessage(assistantMsg("new reply two ".repeat(50)) as never);

		const settings = { enabled: true, reserveTokens: 16000, keepRecentTokens: 80 };
		const branch = sm.getBranch();
		const oracle = prepareCompaction(branch, settings);
		assert.ok(oracle);
		const projection = buildSessionProjection(branch);
		const mine = buildPreparation({
			projection,
			cut: cutFromOracle(oracle, projection, branch),
			settings,
			previousSummaryNarrative: "previous narrative summary",
		});
		assert.ok(mine);
		assert.equal(mine.previousSummary, oracle.previousSummary);
		assert.deepEqual(mine.messagesToSummarize, oracle.messagesToSummarize);
		// Extraction parity (SUM-02): SC's fileOps from this cycle equal pi's minus the
		// lists pi seeds from the prior compaction; those travel as previousFileLists.
		const oracleOps = oracle.fileOps as { read: Set<string>; written: Set<string>; edited: Set<string> };
		assert.deepEqual(new Set(mine.fileOps.read), new Set([...oracleOps.read].filter((f) => f !== "/a/prev-read.ts")));
		assert.deepEqual(new Set(mine.fileOps.written), new Set(oracleOps.written));
		assert.deepEqual(new Set(mine.fileOps.edited), new Set([...oracleOps.edited].filter((f) => f !== "/a/prev-mod.ts")));
		assert.deepEqual(mine.previousFileLists, { readFiles: ["/a/prev-read.ts"], modifiedFiles: ["/a/prev-mod.ts"] });
		// Merged lists: this cycle's files newest first, then the previous ones. NOTE:
		// /a/written.ts and /a/edited.ts live in the PRIOR compaction's region and never
		// reach the lists — only the seeded details do.
		const lists = computeFileLists(mine.fileOps, mine.previousFileLists);
		assert.deepEqual(lists.modifiedFiles, ["/a/new-edit.ts", "/a/edited.ts", "/a/prev-mod.ts"]);
		assert.deepEqual(lists.readFiles, ["/a/read-only.ts", "/a/prev-read.ts"]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("SUM-01 H15: a context_edit removing an entry keeps its text OUT of the summary input (both sides)", () => {
	const dir = mkdtempSync(join(tmpdir(), "sc-prep3-"));
	try {
		const sm = SessionManager.inMemory(dir);
		sm.appendMessage(userMsg("turn one ".repeat(30)) as never);
		const target = sm.appendMessage(assistantMsg("SECRET EDITED AWAY CONTENT ".repeat(20)) as never);
		sm.appendMessage(userMsg("turn two ".repeat(30)) as never);
		sm.appendMessage(assistantMsg("reply two ".repeat(40)) as never);
		sm.appendMessage(userMsg("turn three kept tail") as never);
		sm.appendContextEdit(target, null); // remove the assistant entry from context

		const settings = { enabled: true, reserveTokens: 16000, keepRecentTokens: 50 };
		const branch = sm.getBranch();
		const oracle = prepareCompaction(branch, settings);
		assert.ok(oracle);
		const projection = buildSessionProjection(branch);
		const mine = buildPreparation({
			projection,
			cut: cutFromOracle(oracle, projection, branch),
			settings,
		});
		assert.ok(mine);
		assert.deepEqual(mine.messagesToSummarize, oracle.messagesToSummarize);
		const allText = mine.messagesToSummarize
			.map((m) => (Array.isArray((m as { content?: unknown[] }).content) ? (m as { content: Array<{ text?: string }> }).content.map((b) => b.text ?? "").join("") : ""))
			.join(" ");
		assert.ok(!allText.includes("SECRET EDITED AWAY"), "edited-away content must not feed the summarizer (H15)");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("SUM-01: nothing to summarize → undefined (mirrors prepareCompaction)", () => {
	const dir = mkdtempSync(join(tmpdir(), "sc-prep4-"));
	try {
		const sm = SessionManager.inMemory(dir);
		sm.appendMessage(userMsg("single short turn") as never);
		const settings = { enabled: true, reserveTokens: 16000, keepRecentTokens: 50 };
		const branch = sm.getBranch();
		const oracle = prepareCompaction(branch, settings);
		const projection = buildSessionProjection(branch);
		const last = projection.entries.length - 1;
		const mine = buildPreparation({
			projection,
			cut: {
				firstKeptEntryId: projection.entries[last].sourceEntry.id,
				firstKeptEntryIndex: last,
				isSplitTurn: false,
				turnStartIndex: -1,
				tailTokens: 0,
				boundaryClass: "user",
				score: 0,
			},
			settings,
		});
		// The oracle with the same cut would summarize everything; ours at the
		// last entry has an empty history → undefined is the mirror of the
		// oracle's empty-message guard.
		assert.equal(mine, undefined);
		assert.equal(oracle === undefined || Array.isArray(oracle.messagesToSummarize), true);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("§3.5 file lists: consecutive SC compactions keep earlier modified files, newest first", () => {
	const dir = mkdtempSync(join(tmpdir(), "sc-prep-carry-"));
	try {
		const sm = SessionManager.inMemory(dir);
		sm.appendMessage(userMsg("old turn ".repeat(40)) as never);
		sm.appendMessage(assistantMsg("old reply", [{ name: "edit", path: "/a/old-edit.ts" }]) as never);
		sm.appendMessage(toolResultMsg() as never);
		const keptFrom = sm.getBranch().at(-1)!;
		// SC's own commit carries fromHook + details.ccCore; pi skips it when seeding, SC carries it.
		sm.appendCompaction("prior narrative", (keptFrom as { id: string }).id, 50_000, { readFiles: [], modifiedFiles: ["/a/old-edit.ts"] }, true);
		const last = sm.getBranch().at(-1)! as { details?: unknown };
		last.details = { readFiles: [], modifiedFiles: ["/a/old-edit.ts"], ccCore: { v: 1, origin: "precompute", proposalId: "p1" } };
		sm.appendMessage(userMsg("new turn one ".repeat(30)) as never);
		sm.appendMessage(assistantMsg("new reply one ".repeat(50), [{ name: "edit", path: "/a/new-edit.ts" }]) as never);
		sm.appendMessage(toolResultMsg() as never);
		sm.appendMessage(userMsg("new turn two ".repeat(30)) as never);
		sm.appendMessage(assistantMsg("new reply two ".repeat(50)) as never);
		const settings = { enabled: true, reserveTokens: 16000, keepRecentTokens: 80 };
		const branch = sm.getBranch();
		const projection = buildSessionProjection(branch);
		const oracle = prepareCompaction(branch, settings);
		assert.ok(oracle);
		const mine = buildPreparation({ projection, cut: cutFromOracle(oracle, projection, branch), settings });
		assert.ok(mine);
		assert.deepEqual(mine.previousFileLists, { readFiles: [], modifiedFiles: ["/a/old-edit.ts"] });
		assert.deepEqual(computeFileLists(mine.fileOps, mine.previousFileLists).modifiedFiles, ["/a/new-edit.ts", "/a/old-edit.ts"]);
		assert.deepEqual(computeFileLists(mine.fileOps).modifiedFiles, ["/a/new-edit.ts"], "the previous lists travel separately, never inside fileOps");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
test("§3.5 file lists: caps and ordering are pure functions of the ops; the summary tail is rewritten in pi's format", () => {
	const ops = { read: new Set(["/r/a", "/r/b"]), written: new Set(["/w/a"]), edited: new Set<string>() };
	const previous = { readFiles: Array.from({ length: 80 }, (_, i) => `/prev/read-${i}`), modifiedFiles: Array.from({ length: 150 }, (_, i) => `/prev/mod-${i}`) };
	const lists = computeFileLists(ops, previous);
	assert.equal(lists.modifiedFiles.length, MODIFIED_FILES_CAP);
	assert.equal(lists.readFiles.length, READ_FILES_CAP);
	assert.equal(lists.modifiedFiles[0], "/w/a");
	assert.equal(lists.modifiedFiles[MODIFIED_FILES_CAP - 1], `/prev/mod-${MODIFIED_FILES_CAP - 2}`);
	assert.deepEqual(lists.readFiles.slice(0, 2), ["/r/b", "/r/a"]);
	assert.equal(computeFileLists(ops).modifiedFiles[0], "/w/a");
	assert.equal(formatFileOperations({ readFiles: ["/x"], modifiedFiles: [] }), "\n\n<read-files>\n/x\n</read-files>");
	assert.equal(formatFileOperations({ readFiles: [], modifiedFiles: [] }), "");
	const preparation = {
		firstKeptEntryId: "x", messagesToSummarize: [], turnPrefixMessages: [], isSplitTurn: false, tokensBefore: 1,
		settings: { enabled: true, reserveTokens: 1000, keepRecentTokens: 100 },
	};
	const rewritten = withMergedFileLists("## Goal\nkeep\n\n<read-files>\n/old\n</read-files>\n\n<modified-files>\n/old-mod\n</modified-files>", { ...preparation, fileOps: ops, previousFileLists: previous });
	assert.ok(rewritten.startsWith("## Goal\nkeep"));
	assert.ok(!rewritten.includes("/old-mod"));
	assert.ok(rewritten.includes("\n<read-files>\n/r/b\n/r/a\n"));
	assert.ok(rewritten.endsWith("</modified-files>"));
	const untouched = withMergedFileLists("## Goal\nno lists", { ...preparation, fileOps: { read: new Set(), written: new Set(), edited: new Set() } });
	assert.equal(untouched, "## Goal\nno lists");
});
