import type { AgentMessage } from "@earendil-works/pi-agent-core";

import {
	createObservation,
	estimateTokens,
	FULL_SENDS,
	isPureTextResult,
	observationMeta,
	placeholderFor,
	RECALL_TOOL_NAME,
	textFromResult,
	type Observation,
	type ObservationMeta,
} from "./observation.ts";

export const SENTINEL_STREAK_LIMIT = 3;

export interface ProjectionPorts {
	readonly store: (observation: Observation) => Promise<void>;
	readonly appendLedger: (entry: Record<string, unknown>) => Promise<void>;
}

export interface ProjectionState {
	readonly sentCounts: Map<string, number>;
	/** toolCallId alone is NOT unique — different tools can share call ids
	 * across messages (pi transcript data); the key adds root + toolName. */
	readonly identity: Map<string, ObservationMeta | null>;
	readonly stored: Set<string>;
	readonly placeholder: Map<string, { text: string; tokens: number }>;
	placeholderConstructions: number;
	readonly placeholderLedgered: Set<string>;
	sentinelWarned: boolean;
	sentinelStreak: number;
	placeholderCount: number;
	savedTokens: number;
}

export function createProjectionState(): ProjectionState {
	return {
		sentCounts: new Map<string, number>(),
		identity: new Map<string, ObservationMeta | null>(),
		stored: new Set<string>(),
		placeholder: new Map<string, { text: string; tokens: number }>(),
		placeholderConstructions: 0,
		placeholderLedgered: new Set<string>(),
		sentinelWarned: false,
		sentinelStreak: 0,
		placeholderCount: 0,
		savedTokens: 0,
	};
}

export interface ProjectionOutcome {
	readonly messages: readonly AgentMessage[];
	readonly replacedThisRequest: number;
	readonly failOpenReasons: readonly string[];
	readonly sentinelWarning: string | null;
	readonly counters: {
		readonly tokensAvoided: number;
		readonly placeholders: number;
		readonly sites: ReadonlyArray<{ readonly tool: string; readonly id: string; readonly avoidedTokens: number; readonly toolCallId?: string }>;
	} | null;
}

export async function projectContext(args: {
	readonly messages: readonly AgentMessage[];
	readonly root: string;
	readonly state: ProjectionState;
	readonly ports: ProjectionPorts;
	/** Whether the session declares `obs_recall` (from `pi.getActiveTools()`); default true. */
	readonly recall?: boolean;
}): Promise<ProjectionOutcome> {
	const projected = [...args.messages];
	let replacedThisRequest = 0;
	let eligiblePastFullSends = 0;
	const firstReplacementSites: Array<{ tool: string; id: string; avoidedTokens: number; toolCallId?: string }> = [];
	const failOpenReasons: string[] = [];

	const priorAssistantCounts = Array.from<number>({ length: args.messages.length });
	let assistantCount = 0;
	for (let index = args.messages.length - 1; index >= 0; index -= 1) {
		priorAssistantCounts[index] = assistantCount;
		if (args.messages[index]?.role === "assistant") assistantCount += 1;
	}

	for (let index = 0; index < args.messages.length; index += 1) {
		const message = args.messages[index];
		try {
			if (!message || !isPureTextResult(message) || message.toolName === RECALL_TOOL_NAME) continue;
			const memoKey = `${args.root}\0${message.toolName}\0${message.toolCallId}`;
			let meta = args.state.identity.get(memoKey);
			if (meta === undefined) {
				const created = createObservation(message, args.root);
				meta = created ? observationMeta(created) : null;
				args.state.identity.set(memoKey, meta);
			}
			if (!meta) continue;
			if (!args.state.stored.has(meta.id)) {
				await args.ports.store({ ...meta, text: textFromResult(message) });
				args.state.stored.add(meta.id);
			}

			const sendCountKey = `${args.root}\0${meta.id}`;
			const previousSends = args.state.sentCounts.get(sendCountKey) ?? priorAssistantCounts[index] ?? 0;
			if (previousSends >= FULL_SENDS) eligiblePastFullSends += 1;
			if (previousSends < FULL_SENDS) {
				await args.ports.appendLedger({
					event: "full",
					id: meta.id,
					tool: meta.toolName,
					originalBytes: meta.bytes,
					originalLines: meta.lines,
					originalTokens: meta.tokens,
					contentHash: meta.contentHash,
				});
				args.state.sentCounts.set(sendCountKey, previousSends + 1);
				continue;
			}

			let memo = args.state.placeholder.get(memoKey);
			if (memo === undefined) {
				const text = placeholderFor({ ...meta, text: textFromResult(message) }, { recall: args.recall ?? true });
				memo = { text, tokens: estimateTokens(text) };
				args.state.placeholder.set(memoKey, memo);
				args.state.placeholderConstructions += 1;
			}
			const placeholder = memo.text;
			const placeholderTokens = memo.tokens;
			const removedTokens = Math.max(0, meta.tokens - placeholderTokens);
			if (!args.state.placeholderLedgered.has(sendCountKey)) {
				await args.ports.appendLedger({
					event: "placeholder",
					id: meta.id,
					sendNumber: previousSends + 1,
					tool: meta.toolName,
					originalBytes: meta.bytes,
					originalTokens: meta.tokens,
					placeholderTokens,
					removedTokens,
				});
				args.state.placeholderLedgered.add(sendCountKey);
			}
			projected[index] = { ...message, content: [{ type: "text", text: placeholder }] };
			args.state.sentCounts.set(sendCountKey, previousSends + 1);
			replacedThisRequest += 1;
			if (previousSends === FULL_SENDS) {
				args.state.placeholderCount += 1;
				args.state.savedTokens += removedTokens;
				firstReplacementSites.push({
					tool: meta.toolName,
					id: meta.id,
					avoidedTokens: removedTokens,
					...(typeof message.toolCallId === "string" ? { toolCallId: message.toolCallId } : {}),
				});
			}
		} catch (error) {
			failOpenReasons.push(error instanceof Error ? error.message : String(error));
		}
	}

	let sentinelWarning: string | null = null;
	if (!args.state.sentinelWarned && eligiblePastFullSends > 0 && replacedThisRequest === 0) {
		args.state.sentinelStreak += 1;
		if (args.state.sentinelStreak >= SENTINEL_STREAK_LIMIT) {
			args.state.sentinelWarned = true;
			sentinelWarning =
				"[observation-pack] projection appears ineffective (candidates past FULL_SENDS but no placeholders) — check pi context-event semantics";
		}
	} else {
		args.state.sentinelStreak = 0;
	}

	return {
		messages: projected,
		replacedThisRequest,
		failOpenReasons,
		sentinelWarning,
		counters:
			firstReplacementSites.length > 0
				? { tokensAvoided: args.state.savedTokens, placeholders: args.state.placeholderCount, sites: firstReplacementSites }
				: null,
	};
}

export function resetProjectionState(state: ProjectionState): void {
	state.sentCounts.clear();
	state.identity.clear();
	state.stored.clear();
	state.placeholder.clear();
	state.placeholderLedgered.clear();
	state.placeholderConstructions = 0;
	state.placeholderCount = 0;
	state.savedTokens = 0;
	state.sentinelWarned = false;
	state.sentinelStreak = 0;
}

// After a compaction the window no longer carries every memo key; what fell out
// cannot be projected again, so its identity, placeholder and send counts go.
// Cumulative counters and disk facts stay.
export function pruneProjectionState(state: ProjectionState, activeMemoKeys: ReadonlySet<string>): void {
	const activeIds = new Set<string>();
	for (const key of state.identity.keys()) {
		if (!activeMemoKeys.has(key)) state.identity.delete(key);
	}
	for (const meta of state.identity.values()) if (meta) activeIds.add(meta.id);
	for (const key of state.placeholder.keys()) if (!activeMemoKeys.has(key)) state.placeholder.delete(key);
	for (const key of state.sentCounts.keys()) if (!activeIds.has(key.slice(key.lastIndexOf("\0") + 1))) state.sentCounts.delete(key);
	for (const key of state.placeholderLedgered.keys()) if (!activeIds.has(key.slice(key.lastIndexOf("\0") + 1))) state.placeholderLedgered.delete(key);
}

export function activeMemoKeys(messages: readonly AgentMessage[], root: string): Set<string> {
	const keys = new Set<string>();
	for (const message of messages) {
		if (message?.role === "toolResult" && typeof message.toolName === "string" && typeof message.toolCallId === "string") {
			keys.add(`${root}\0${message.toolName}\0${message.toolCallId}`);
		}
	}
	return keys;
}
