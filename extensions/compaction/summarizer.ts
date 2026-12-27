import { compact } from "@earendil-works/pi-coding-agent";
import { completeSimple } from "@earendil-works/pi-ai/compat";
import type { AssistantMessage, Usage } from "@earendil-works/pi-ai/compat";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { CompactionSettings } from "./settings.ts";
import { classifySubCall, isPureFileListing, validateAssembled, validateSubCall, type ValidationThresholds } from "./validate.ts";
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

export const SUMMARY_TARGET_CHARS = 20_000;
export const SOFT_LENGTH_FACTOR = 1.5;
const SOFT_FAILURES = new Set(["assembled:headings", "assembled:max-length"]);
const EMPTY_FAILURES = new Set(["assembled:file-listing-only", "assembled:narrative", "sub:reasoning-only", "sub:narrative", "sub:stopReason"]);

/** A summary that only misses a soft gate (few headings, or at most 1.5× the
 * cap) is accepted after the retry so a near-miss never costs the wait of a
 * native compaction; the gates are recorded with the cycle. */
export function softAcceptable(failures: readonly string[], summary: string, thresholds: ValidationThresholds): boolean {
	const codes = failures.map((f) => f.replace(/\[\d+\]$/, ""));
	if (codes.length === 0 || !codes.every((f) => SOFT_FAILURES.has(f))) return false;
	const text = summary.trim();
	if (text.length === 0 || isPureFileListing(text) || text.length < thresholds.minNarrativeChars) return false;
	return !codes.includes("assembled:max-length") || text.length <= SOFT_LENGTH_FACTOR * thresholds.maxSummaryChars;
}

/** The retry prompt names what actually went wrong, so the model shortens a
 * long summary instead of being told to write more. */
export function retryHint(failures: readonly string[], thresholds: ValidationThresholds): string {
	const codes = failures.map((f) => f.replace(/\[\d+\]$/, ""));
	if (codes.includes("assembled:max-length")) {
		return `Your previous attempt was TOO LONG (over ${thresholds.maxSummaryChars} characters). Shorten it to under ${SUMMARY_TARGET_CHARS.toLocaleString("en-US")} characters: merge the previous summary, drop detail, keep open work, decisions and next steps.`;
	}
	if (codes.some((f) => EMPTY_FAILURES.has(f))) {
		return "CRITICAL: your previous attempt was empty, truncated or reasoning-only. You MUST output a complete summary with at least two markdown section headings and substantive narrative prose.";
	}
	if (codes.includes("assembled:headings")) {
		return "Your previous attempt lacked markdown section headings; use the required section headings.";
	}
	return "Your previous attempt failed validation; output a complete, concise summary in the required format.";
}

export type SummarizerOutcome =
	| {
			ok: true;
			summary: string;
			usage?: Usage;
			subCalls: SubCallRecord[];
			retried: boolean;
			softFailures?: string[];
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

function customInstructions(closedIds: string[] | undefined, thresholds: ValidationThresholds, previousFailures?: readonly string[]): string | undefined {
	const closed = (closedIds ?? []).filter((id) => id.length > 0).slice(0, 40);
	const lines = [
		"Create a structured checkpoint summary of the work so far.",
		"Focus on: open work and its current state, decisions made and their rationale, open questions.",
		`Keep the whole summary under ${SUMMARY_TARGET_CHARS.toLocaleString("en-US")} characters (hard limit ${thresholds.maxSummaryChars}). If a previous summary is given, merge and condense it — do not copy it wholesale.`,
		"Do NOT re-narrate completed item ids — list them at most as one-line completions.",
		"Quote the user's most recent request verbatim and state which step of it was reached.",
	];
	if (closed.length > 0) lines.push(`Already completed (do not re-narrate): ${closed.join(", ")}.`);
	if (previousFailures && previousFailures.length > 0) lines.push(retryHint(previousFailures, thresholds));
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
	let lastSummary = "";
	let lastUsage: Usage | undefined;
	let lastSubCalls: SubCallRecord[] = [];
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
				customInstructions(input.closedIds, input.thresholds, attempts > 1 ? lastFailures : undefined),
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
			lastSummary = result.summary;
			lastUsage = result.usage;
			lastSubCalls = subCalls;
			if (input.signal.aborted) return { ok: false, reason: "aborted" };
		} catch (error) {
			if (input.signal.aborted) return { ok: false, reason: "aborted" };
			return { ok: false, reason: "error", error: error instanceof Error ? error.message : String(error), attempts };
		}
	}
	if (softAcceptable(lastFailures, lastSummary, input.thresholds)) {
		return { ok: true, summary: withMergedFileLists(lastSummary, input.preparation), usage: lastUsage, subCalls: lastSubCalls, retried: attempts > 1, softFailures: lastFailures };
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

const SUMMARY_OUTPUT_RESERVE = 16_384;

function fitsContext(model: Model<Api> | undefined, inputTokens: number): boolean {
	const window = (model as { contextWindow?: number } | undefined)?.contextWindow ?? 0;
	return model !== undefined && (window === 0 || window >= inputTokens * 1.1 + SUMMARY_OUTPUT_RESERVE);
}

/** The summary must be written by a model whose window holds the context being
 * summarized: after a switch to a smaller model the previous one is preferred
 * while it fits, and a session model that cannot fit is replaced the same way. */
export function resolveSummaryModel(configured: string | null, registry: { getAll?: () => unknown[] } | undefined, inputTokens: number, sessionModel: Model<Api> | undefined, previousModel?: Model<Api>): SummaryModelResolution {
	if (configured === null || configured.trim() === "") {
		// The pre-switch model produced the context so far; it writes the summary whenever it still fits.
		if (previousModel && previousModel !== sessionModel && fitsContext(previousModel, inputTokens)) {
			return { model: previousModel, fallbackToSession: false, reason: "previous-model" };
		}
		return { model: sessionModel, fallbackToSession: false };
	}
	const key = configured.trim().toLowerCase();
	const all = (registry?.getAll?.() ?? []) as Model<Api>[];
	if (all.length === 0) return { model: sessionModel, fallbackToSession: false };
	const canonical = all.filter((m) => `${m.provider}/${m.id}`.toLowerCase() === key);
	const byId = all.filter((m) => m.id.toLowerCase() === key);
	const resolved = canonical.length === 1 ? canonical[0] : byId.length === 1 ? byId[0] : undefined;
	if (!resolved) return { model: sessionModel, fallbackToSession: false, reason: "unknown-model" };
	if (!fitsContext(resolved, inputTokens)) {
		const fallback = fitsContext(previousModel, inputTokens) ? previousModel : sessionModel;
		return { model: fallback, fallbackToSession: fallback === sessionModel, reason: "window-too-small" };
	}
	return { model: resolved, fallbackToSession: false };
}
