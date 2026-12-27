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

export function outputOf(entry: ProjectedEntry | undefined): string {
	if (!entry) return "";
	const parts: string[] = [];
	for (const message of entry.messages) {
		if (message.role !== "toolResult" || !Array.isArray(message.content)) continue;
		for (const block of message.content as Array<{ type?: string; output?: unknown; text?: unknown }>) {
			if (block?.type !== "toolResult") continue;
			parts.push(typeof block.output === "string" ? block.output : typeof block.text === "string" ? block.text : "");
		}
	}
	return parts.join("\n");
}

const PASS = /exit code:\s*0\b|\bexit(ed)? (code )?0\b|✓|\bpass(ed)?\b/i;
const FAIL = /exit code:\s*[1-9]\d*\b|\bfailed\b|\berror\b/i;

export function commitSucceeded(output: string): boolean {
	return !FAIL.test(output);
}

export function testPassed(output: string): boolean {
	return PASS.test(output) && !FAIL.test(output);
}

export interface OwningToolCall {
	entry: ProjectedEntry;
	calls: ToolCallLike[];
	/** True when the tool result at `resultIndex` is the last result of that call. */
	isLastResult: boolean;
	results: Array<{ entry: ProjectedEntry; call?: ToolCallLike }>;
}

/** The assistant tool-call entry that owns the tool result at `resultIndex`,
 * with every result of that call, or undefined when the entry is not a tool result. */
export function owningToolCall(entries: ReadonlyArray<ProjectedEntry>, resultIndex: number): OwningToolCall | undefined {
	const result = entries[resultIndex];
	if (!result || result.messages[0]?.role !== "toolResult") return undefined;
	const results: OwningToolCall["results"] = [];
	let cursor = resultIndex;
	while (cursor >= 0 && entries[cursor]?.messages[0]?.role === "toolResult") {
		results.unshift({ entry: entries[cursor]! });
		cursor -= 1;
	}
	const callEntry = entries[cursor];
	const calls = toolCallsOf(callEntry);
	if (!callEntry || calls.length === 0) return undefined;
	const byId = new Map(calls.filter((c) => c.id).map((c) => [c.id!, c]));
	for (const result of results) {
		const id = toolResultId(result.entry);
		result.call = id !== undefined ? byId.get(id) : undefined;
	}
	const answered = calls.filter((call) => call.id === undefined || results.some((r) => r.call?.id === call.id)).length;
	return { entry: callEntry, calls, isLastResult: answered === calls.length && results.length >= calls.length, results };
}

function toolResultId(entry: ProjectedEntry): string | undefined {
	for (const message of entry.messages) {
		if (message.role !== "toolResult" || !Array.isArray(message.content)) continue;
		for (const block of message.content as Array<{ type?: string; toolCallId?: unknown }>) {
			if (block?.type === "toolResult" && typeof block.toolCallId === "string") return block.toolCallId;
		}
	}
	return undefined;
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
