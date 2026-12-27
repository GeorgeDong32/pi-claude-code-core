import { compact } from "@earendil-works/pi-coding-agent";
import { completeSimple } from "@earendil-works/pi-ai/compat";
import type { AssistantMessage, Usage } from "@earendil-works/pi-ai/compat";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { CompactionSettings } from "./settings.ts";
import { classifySubCall, validateAssembled, validateSubCall, type ValidationThresholds } from "./validate.ts";
import { computeFileLists, formatFileOperations, type BuiltPreparation } from "./preparation.ts";
import type { SubCallKind, SubCallRecord } from "./types.ts";

interface RawCall {
	kind: SubCallKind;
	message: AssistantMessage;
}

export interface SummarizerTransport {
	call?: (model: Model<Api>, context: unknown, options: Record<string, unknown>) => Promise<AssistantMessage>;
}

export interface SummarizerOptions {
	preparation: BuiltPreparation;
	model: Model<Api>;
	apiKey?: string;
	headers?: Record<string, string>;
	summaryThinking: CompactionSettings["summaryThinking"];
	summaryMaxTokens: number | null;
	thresholds: ValidationThresholds;
	closedIds?: string[];
	signal: AbortSignal;
	transport?: SummarizerTransport;
}

export type SummarizerOutcome =
	| {
			ok: true;
			summary: string;
			usage?: Usage;
			subCalls: SubCallRecord[];
			retried: boolean;
	  }
	| { ok: false; reason: "validation"; failures: string[]; attempts: number }
	| { ok: false; reason: "error"; error: string; attempts: number }
	| { ok: false; reason: "aborted" };

function narrativeOf(message: AssistantMessage): string {
	const content = message.content as unknown;
	if (!Array.isArray(content)) return "";
	return (content as Array<{ type?: string; text?: string }>)
		.filter((block) => block?.type === "text" && typeof block.text === "string")
		.map((block) => block.text as string)
		.join("");
}

function hasToolCall(message: AssistantMessage): boolean {
	const content = message.content as unknown;
	if (!Array.isArray(content)) return false;
	return (content as Array<{ type?: string }>).some((block) => block?.type === "toolCall");
}

function usageOf(message: AssistantMessage): SubCallRecord["usage"] {
	const usage = message.usage as { input?: number; output?: number; reasoning?: number } | undefined;
	return usage ? { input: usage.input, output: usage.output, reasoning: usage.reasoning } : undefined;
}

export function collapseSubCalls(raw: RawCall[]): SubCallRecord[] {
	const out: SubCallRecord[] = [];
	for (const call of raw) {
		const record: SubCallRecord = {
			kind: call.kind,
			stopReason: call.message.stopReason ?? "stop",
			narrativeText: narrativeOf(call.message),
			hasToolCall: hasToolCall(call.message),
			usage: usageOf(call.message),
		};
		const previous = out[out.length - 1];
		if (previous && previous.kind === record.kind) out[out.length - 1] = record;
		else out.push(record);
	}
	return out;
}

/**
 * streamFn is pi's compact()'s only per-call observation/injection point;
 * compact()'s retries re-enter it per attempt, so the same logical call is
 * observed once per retry (collapseSubCalls keeps the LAST response).
 */
export function createStreamFnWrapper(
	options: { summaryMaxTokens: number | null; dropReasoning: boolean },
	observed: RawCall[],
	transport: NonNullable<SummarizerTransport["call"]>,
) {
	return async (model: Model<Api>, context: unknown, callOptions: Record<string, unknown>) => {
		const messages = (context as { messages?: Array<{ role?: string; content?: unknown }> }).messages ?? [];
		const userText = messages.find((m) => m.role === "user");
		const text = typeof userText?.content === "string"
			? userText.content
			: Array.isArray(userText?.content)
				? (userText.content as Array<{ text?: string }>).map((b) => b.text ?? "").join("")
				: "";
		const kind = classifySubCall(text.trimStart());
		const injected: Record<string, unknown> = { ...callOptions };
		if (options.summaryMaxTokens !== null) injected.maxTokens = options.summaryMaxTokens;
		if (options.dropReasoning) delete injected.reasoning;
		const message = await transport(model, context, injected);
		observed.push({ kind, message });
		return { result: async () => message };
	};
}

function customInstructions(closedIds: string[] | undefined, hardened: boolean): string | undefined {
	const closed = (closedIds ?? []).filter((id) => id.length > 0).slice(0, 40);
	const lines = [
		"Create a structured checkpoint summary of the work so far.",
		"Focus on: open work and its current state, decisions made and their rationale, open questions.",
		"Do NOT re-narrate completed item ids — list them at most as one-line completions.",
		"Quote the user's most recent request verbatim and state which step of it was reached.",
	];
	if (closed.length > 0) lines.push(`Already completed (do not re-narrate): ${closed.join(", ")}.`);
	if (hardened) {
		lines.push("CRITICAL: your previous attempt was empty, truncated or reasoning-only. You MUST output a complete summary with at least two markdown section headings and substantive narrative prose.");
	}
	return lines.join("\n");
}

// The default transport is completeSimple — the exact transport pi's
// compact() uses when streamFn is absent, keeping the default path identical.
/** Run the compute (attempts ≤ 2). Never throws for abort reasons. */
export async function runSummarizer(input: SummarizerOptions): Promise<SummarizerOutcome> {
	const transport = input.transport?.call ?? ((model: Model<Api>, context: unknown, options: Record<string, unknown>) =>
		completeSimple(model, context as never, options as never) as unknown as Promise<AssistantMessage>);
	const dropReasoning = input.summaryThinking === "off";
	let attempts = 0;
	let lastFailures: string[] = [];
	while (attempts < 2) {
		if (input.signal.aborted) return { ok: false, reason: "aborted" };
		attempts += 1;
		const observed: RawCall[] = [];
		const wrapper = createStreamFnWrapper(
			{ summaryMaxTokens: input.summaryMaxTokens, dropReasoning },
			observed,
			transport,
		);
		try {
			const result = await compact(
				input.preparation as never,
				input.model,
				input.apiKey,
				input.headers,
				customInstructions(input.closedIds, attempts > 1),
				input.signal,
				input.summaryThinking === "default" ? undefined : input.summaryThinking,
				wrapper as never,
			);
			const subCalls = collapseSubCalls(observed);
			const subFailures: string[] = [];
			for (let i = 0; i < subCalls.length; i += 1) {
				const verdict = validateSubCall(subCalls[i], input.thresholds);
				if (!verdict.ok) subFailures.push(...verdict.failures.map((f) => `${f}[${i}]`));
			}
			const assembled = validateAssembled(
				{
					summary: result.summary,
					isSplitTurn: input.preparation.isSplitTurn,
					hasHistory: input.preparation.messagesToSummarize.length > 0,
					subCalls,
				},
				input.thresholds,
			);
			const failures = [...subFailures, ...assembled.failures];
			if (failures.length === 0) {
				return { ok: true, summary: withMergedFileLists(result.summary, input.preparation), usage: result.usage, subCalls, retried: attempts > 1 };
			}
			lastFailures = failures;
			if (input.signal.aborted) return { ok: false, reason: "aborted" };
		} catch (error) {
			if (input.signal.aborted) return { ok: false, reason: "aborted" };
			return { ok: false, reason: "error", error: error instanceof Error ? error.message : String(error), attempts };
		}
	}
	return { ok: false, reason: "validation", failures: lastFailures, attempts };
}


/** Replace the file-list tail pi appended with the lists merged across consecutive
 * compactions (newest first, capped); the narrative above it is untouched. */
export function withMergedFileLists(summary: string, preparation: BuiltPreparation): string {
	return replaceFileTail(summary, formatFileOperations(computeFileLists(preparation.fileOps, preparation.previousFileLists)));
}

function replaceFileTail(summary: string, replacement: string): string {
	const candidates = [summary.lastIndexOf("\n\n<read-files>"), summary.lastIndexOf("\n\n<modified-files>")].filter((i) => i >= 0);
	const start = candidates.length === 0 ? summary.length : Math.min(...candidates);
	return `${summary.slice(0, start)}${replacement}`;
}

export interface SummaryModelResolution {
	model: Model<Api> | undefined;
	fallbackToSession: boolean;
	reason?: string;
}

export function resolveSummaryModel(configured: string | null, registry: { getAll?: () => unknown[] } | undefined, inputTokens: number, sessionModel: Model<Api> | undefined): SummaryModelResolution {
	if (configured === null || configured.trim() === "") return { model: sessionModel, fallbackToSession: false };
	const key = configured.trim().toLowerCase();
	const all = (registry?.getAll?.() ?? []) as Model<Api>[];
	if (all.length === 0) return { model: sessionModel, fallbackToSession: false };
	const canonical = all.filter((m) => `${m.provider}/${m.id}`.toLowerCase() === key);
	const byId = all.filter((m) => m.id.toLowerCase() === key);
	const resolved = canonical.length === 1 ? canonical[0] : byId.length === 1 ? byId[0] : undefined;
	if (!resolved) return { model: sessionModel, fallbackToSession: false, reason: "unknown-model" };
	const window = (resolved as { contextWindow?: number }).contextWindow ?? 0;
	const outputReserve = 16_384;
	if (window > 0 && window < inputTokens * 1.1 + outputReserve) {
		return { model: sessionModel, fallbackToSession: true, reason: "window-too-small" };
	}
	return { model: resolved, fallbackToSession: false };
}
