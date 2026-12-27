import type { ProjectedEntry } from "../types.ts";

export interface ToolCallLike {
	name: string;
	arguments: Record<string, unknown>;
	id?: string;
}

export function toolCallsOf(entry: ProjectedEntry | undefined): ToolCallLike[] {
	const out: ToolCallLike[] = [];
	if (!entry) return out;
	for (const message of entry.messages) {
		if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
		for (const block of message.content as Array<{ type?: string; name?: unknown; id?: unknown; arguments?: unknown }>) {
			if (block?.type !== "toolCall" || typeof block.name !== "string") continue;
			out.push({
				name: block.name,
				arguments: (block.arguments ?? {}) as Record<string, unknown>,
				...(typeof block.id === "string" ? { id: block.id } : {}),
			});
		}
	}
	return out;
}

/** Shell commands a tool call runs: `bash.command` plus the verification
 * command an `edit`/`write` call carries in `then_run`. */
export function commandsOfCall(call: ToolCallLike): string[] {
	const args = call.arguments as { command?: unknown; then_run?: unknown };
	const out: string[] = [];
	if (call.name === "bash" && typeof args.command === "string") out.push(args.command);
	const thenRun = args.then_run as { command?: unknown } | undefined;
	if ((call.name === "edit" || call.name === "write") && thenRun && typeof thenRun.command === "string") out.push(thenRun.command);
	return out;
}

const GIT_COMMIT = /\bgit\b(?:\s+-C\s+(?:"[^"\n]*"|'[^'\n]*'|[^\s;|&]+))?\s+commit\b|\bjj\s+(?:commit|describe)\b/;
const TEST_COMMAND = /\b(pnpm\s+(?:run\s+)?(test|check|contracts|typecheck|lint)|npm\s+(?:run\s+)?(test|check|typecheck|lint)|npx\s+tsc|tsc|vitest|node\s+--test|pytest|go\s+test|cargo\s+test|bun\s+(?:run\s+)?test|make\s+(?:test|check))\b/;

export function isGitCommitCommand(command: string): boolean {
	return GIT_COMMIT.test(command);
}

export function isTestCommand(command: string): boolean {
	return TEST_COMMAND.test(command);
}

/** pi's tool-result message (pi-agent-core `ToolResultMessage`): `toolCallId`,
 * `toolName` and `isError` sit on the message; the output is its text blocks. */
export interface ToolResultInfo {
	id?: string;
	toolName?: string;
	isError: boolean;
	text: string;
}

export function toolResultInfo(message: unknown): ToolResultInfo | undefined {
	const record = message as { role?: string; toolCallId?: unknown; toolName?: unknown; isError?: unknown; content?: unknown } | undefined;
	if (!record || record.role !== "toolResult") return undefined;
	const parts: string[] = [];
	if (typeof record.content === "string") parts.push(record.content);
	else if (Array.isArray(record.content)) {
		for (const block of record.content as Array<{ type?: string; text?: unknown }>) {
			if (block?.type === "text" && typeof block.text === "string") parts.push(block.text);
		}
	}
	return {
		...(typeof record.toolCallId === "string" ? { id: record.toolCallId } : {}),
		...(typeof record.toolName === "string" ? { toolName: record.toolName } : {}),
		isError: record.isError === true,
		text: parts.join("\n"),
	};
}

export function outputOf(entry: ProjectedEntry | undefined): string {
	if (!entry) return "";
	for (const message of entry.messages) {
		const info = toolResultInfo(message);
		if (info) return info.text;
	}
	return "";
}

// The tool's exit status is the verdict; the text only catches a failure a pipe or a
// trailing command hid from it (nonzero counts and runner failure marks, never a bare
// "error"/"failed" — successful runs print "0 failed" and commit subjects say "error").
const TEST_FAILED = /\b[1-9]\d*\s+(?:failed|fail|errors?|failing)\b|\bfailed\s+[1-9]\d*\b|^\s*FAIL\b|✖(?!\s*\d+ problems \(\d+ errors)|test result: FAILED|AssertionError|ERR_ASSERTION|Traceback \(most recent call last\)|Command exited with code [1-9]|\bexit(?:ed)?(?:\s+code)?\s*[=:]?\s*[1-9]\d*\b/im;
const NO_COMMIT = /nothing to commit|working tree clean|no changes (?:made|to commit)|Nothing changed\./i;

export function commitSucceeded(result: ToolResultInfo): boolean {
	return !result.isError && !NO_COMMIT.test(result.text);
}

export function testPassed(result: ToolResultInfo): boolean {
	return !result.isError && !TEST_FAILED.test(result.text);
}

export interface OwningToolCall {
	entry: ProjectedEntry;
	calls: ToolCallLike[];
	/** True when the tool result at `resultIndex` is the last result of that call. */
	isLastResult: boolean;
	results: Array<{ entry: ProjectedEntry; info: ToolResultInfo; call?: ToolCallLike }>;
}

/** The assistant tool-call entry that owns the tool result at `resultIndex`,
 * with every result of that call, or undefined when the entry is not a tool result. */
export function owningToolCall(entries: ReadonlyArray<ProjectedEntry>, resultIndex: number): OwningToolCall | undefined {
	const result = entries[resultIndex];
	if (!result || result.messages[0]?.role !== "toolResult") return undefined;
	const results: OwningToolCall["results"] = [];
	let cursor = resultIndex;
	// pi appends usage rows and custom messages between tool results; they carry no tool result.
	const isToolResult = (entry: ProjectedEntry | undefined): boolean => entry?.messages.some((message) => toolResultInfo(message)) === true;
	const isInterleaved = (entry: ProjectedEntry | undefined): boolean => entry !== undefined && entry.messages.length === 0;
	while (cursor >= 0 && (isToolResult(entries[cursor]) || (results.length > 0 && isInterleaved(entries[cursor])))) {
		const entry = entries[cursor]!;
		if (isToolResult(entry)) {
			for (const message of entry.messages) {
				const info = toolResultInfo(message);
				if (info) results.unshift({ entry, info });
			}
		}
		cursor -= 1;
	}
	const callEntry = entries[cursor];
	const calls = toolCallsOf(callEntry);
	if (!callEntry || calls.length === 0) return undefined;
	const byId = new Map(calls.filter((c) => c.id).map((c) => [c.id!, c]));
	for (const result of results) {
		result.call = result.info.id !== undefined ? byId.get(result.info.id) : undefined;
	}
	const answered = calls.filter((call) => call.id === undefined || results.some((r) => r.call?.id === call.id)).length;
	return { entry: callEntry, calls, isLastResult: answered === calls.length && results.length >= calls.length, results };
}

export function commandsOf(entry: ProjectedEntry | undefined): string[] {
	return toolCallsOf(entry).flatMap(commandsOfCall);
}

export function textOf(entry: ProjectedEntry): string {
	const parts: string[] = [];
	for (const message of entry.messages as Array<{ role?: string; content?: unknown }>) {
		const content = message.content;
		if (typeof content === "string") parts.push(content);
		else if (Array.isArray(content)) {
			for (const block of content as Array<{ type?: string; text?: unknown }>) {
				if (block?.type === "text" && typeof block.text === "string") parts.push(block.text);
			}
		}
	}
	return parts.join("\n");
}
