import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type {
	CompactionSettings as PiCompactionSettings,
	SessionEntry,
	SessionProjection,
} from "@earendil-works/pi-coding-agent";
import { estimateMessages } from "./policy.ts";
import type { CutSelection } from "./types.ts";

export interface FileOpSets {
	read: Set<string>;
	written: Set<string>;
	edited: Set<string>;
}

export const MODIFIED_FILES_CAP = 100;
export const READ_FILES_CAP = 50;

export interface FileLists {
	readFiles: string[];
	modifiedFiles: string[];
}

export interface BuiltPreparation {
	firstKeptEntryId: string;
	messagesToSummarize: AgentMessage[];
	turnPrefixMessages: AgentMessage[];
	isSplitTurn: boolean;
	tokensBefore: number;
	previousSummary?: string;
	/** This cycle's extraction only — identical to pi's own extraction (SUM-02). */
	fileOps: FileOpSets;
	/** The previous compaction's lists, kept so consecutive compactions do not
	 * forget files that were touched earlier (spec §3.5). */
	previousFileLists?: FileLists;
	settings: PiCompactionSettings;
}

function createFileOps(): FileOpSets {
	return { read: new Set(), written: new Set(), edited: new Set() };
}

function addFileOp(toolName: unknown, args: unknown, fileOps: FileOpSets): void {
	const path = (args as { path?: unknown } | undefined)?.path;
	if (typeof path !== "string" || path.length === 0) return;
	if (toolName === "read") fileOps.read.add(path);
	else if (toolName === "write") fileOps.written.add(path);
	else if (toolName === "edit") fileOps.edited.add(path);
}

export function extractFileOpsFromMessage(message: AgentMessage, fileOps: FileOpSets): void {
	const record = message as {
		role?: string;
		content?: unknown;
		nestedCalls?: { calls?: Array<{ name?: unknown; arguments?: unknown }> };
	};
	if (record.role === "toolResult") {
		for (const call of record.nestedCalls?.calls ?? []) addFileOp(call.name, call.arguments, fileOps);
		return;
	}
	if (record.role !== "assistant" || !Array.isArray(record.content)) return;
	for (const block of record.content as Array<{ type?: string; name?: unknown; arguments?: unknown }>) {
		if (block?.type === "toolCall") addFileOp(block.name, block.arguments, fileOps);
	}
}

const dedupe = (files: readonly string[]): string[] => [...new Set(files)];

/** Newest first (this cycle's files in reverse first-use order, then whatever
 * the previous compaction recorded), capped at MODIFIED_FILES_CAP / READ_FILES_CAP. */
export function computeFileLists(fileOps: FileOpSets, previous?: FileLists): FileLists {
	const modifiedNow = dedupe([...fileOps.edited, ...fileOps.written]).reverse();
	const modifiedFiles = dedupe([...modifiedNow, ...(previous?.modifiedFiles ?? [])]).slice(0, MODIFIED_FILES_CAP);
	const modifiedSet = new Set(modifiedFiles);
	const readNow = [...fileOps.read].reverse().filter((f) => !modifiedSet.has(f));
	const readFiles = dedupe([...readNow, ...(previous?.readFiles ?? [])]).filter((f) => !modifiedSet.has(f)).slice(0, READ_FILES_CAP);
	return { readFiles, modifiedFiles };
}

/** The `<read-files>` / `<modified-files>` tail pi appends to a summary. */
export function formatFileOperations(lists: FileLists): string {
	const sections: string[] = [];
	if (lists.readFiles.length > 0) sections.push(`<read-files>\n${lists.readFiles.join("\n")}\n</read-files>`);
	if (lists.modifiedFiles.length > 0) sections.push(`<modified-files>\n${lists.modifiedFiles.join("\n")}\n</modified-files>`);
	return sections.length === 0 ? "" : `\n\n${sections.join("\n\n")}`;
}

function messagesOf(entries: { sourceEntry: SessionEntry; messages: AgentMessage[] }[]): AgentMessage[] {
	const out: AgentMessage[] = [];
	for (const entry of entries) {
		if (entry.sourceEntry.type === "compaction") continue;
		for (const message of entry.messages) {
			if (message.role !== "system") out.push(message);
		}
	}
	return out;
}

function fileListsOfCompaction(entry: SessionEntry): FileLists | undefined {
	const prev = entry as { fromHook?: boolean; details?: { readFiles?: unknown; modifiedFiles?: unknown; ccCore?: unknown } };
	if (!prev.details || (prev.fromHook && !prev.details.ccCore)) return undefined;
	const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((f): f is string => typeof f === "string") : []);
	return { readFiles: strings(prev.details.readFiles), modifiedFiles: strings(prev.details.modifiedFiles) };
}

export interface BuildPreparationInput {
	projection: SessionProjection;
	cut: CutSelection;
	settings: PiCompactionSettings;
	previousSummaryNarrative?: string;
}

function prevCompactionIndex(projection: SessionProjection): number {
	return projection.entries.findIndex(
		(entry) => entry.sourceEntry.type === "compaction" && entry.messages.length > 0,
	);
}

export function buildPreparation(input: BuildPreparationInput): BuiltPreparation | undefined {
	const { projection, cut, settings } = input;
	const entries = projection.entries;
	const prevIndex = prevCompactionIndex(projection);
	const boundaryStart = prevIndex >= 0 ? prevIndex + 1 : 0;
	const historyEnd = cut.isSplitTurn ? cut.turnStartIndex : cut.firstKeptEntryIndex;

	const messagesToSummarize = messagesOf(entries.slice(boundaryStart, historyEnd));
	const turnPrefixMessages = cut.isSplitTurn ? messagesOf(entries.slice(cut.turnStartIndex, cut.firstKeptEntryIndex)) : [];
	if (messagesToSummarize.length === 0 && turnPrefixMessages.length === 0) return undefined;

	const fileOps = createFileOps();
	for (const message of messagesToSummarize) extractFileOpsFromMessage(message, fileOps);
	for (const message of turnPrefixMessages) extractFileOpsFromMessage(message, fileOps);
	// pi seeds the previous lists only when pi wrote the previous compaction; SC's own
	// commits carry `details.ccCore` and `fromHook`, so recognise both.
	const previousFileLists = prevIndex >= 0 ? fileListsOfCompaction(entries[prevIndex]!.sourceEntry) : undefined;

	// pi does not export estimateProjectedContextTokens and the host re-estimates
	// tokens on commit, so this projection-sum value is informational only.
	const tokensBefore = estimateMessages(projection.messages);

	return {
		firstKeptEntryId: cut.firstKeptEntryId,
		messagesToSummarize,
		turnPrefixMessages,
		isSplitTurn: cut.isSplitTurn,
		tokensBefore,
		previousSummary: input.previousSummaryNarrative,
		fileOps,
		...(previousFileLists ? { previousFileLists } : {}),
		settings,
	};
}
