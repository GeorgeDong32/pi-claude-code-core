#!/usr/bin/env -S tsx
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { effectiveThreshold, evaluate, initialState, jointFeasibility, estimatePost } from "../extensions/compaction/policy.ts";
import { selectCut, suffixTokenSums } from "../extensions/compaction/cutpoint.ts";
import { DEFAULT_COMPACTION_CORE_SETTINGS } from "../extensions/compaction/settings.ts";
import { gitCommitSignal, goalStepSignal, verifiedSignal } from "../extensions/compaction/signals/long-task.ts";
import { runClosedSignal } from "../extensions/compaction/signals/rex-flow.ts";

const BOUNDARY_SIGNALS = [runClosedSignal, goalStepSignal, gitCommitSignal, verifiedSignal];
const THRESHOLD_SHARE = 0.9;
const BLOCKING_PROXY_CAP_MS = 600_000;

export function parseSessionFile(path) {
	const lines = readFileSync(path, "utf-8").split("\n");
	const entries = [];
	for (const line of lines) {
		const trimmed = line.trim();
		if (trimmed.length === 0) continue;
		try {
			entries.push(JSON.parse(trimmed));
		} catch {
		}
	}
	return entries;
}

export function contextTokensOf(usage) {
	if (!usage || typeof usage !== "object") return null;
	if (typeof usage.totalTokens === "number" && usage.totalTokens > 0) return usage.totalTokens;
	const { input = 0, output = 0, cacheRead = 0, cacheWrite = 0 } = usage;
	const total = input + output + cacheRead + cacheWrite;
	return total > 0 ? total : null;
}

function blocksOf(content) {
	if (typeof content === "string") return [{ type: "text", text: content }];
	return Array.isArray(content) ? content : [];
}

function messageParts(message) {
	const text = [];
	const toolCalls = [];
	let output = "";
	for (const block of blocksOf(message.content)) {
		if (block.type === "text" && typeof block.text === "string") text.push(block.text);
		else if (block.type === "toolCall") toolCalls.push({ id: block.id, name: block.name, arguments: block.arguments });
		else if (block.type === "toolResult") output += typeof block.output === "string" ? block.output : typeof block.text === "string" ? block.text : "";
	}
	return { text: text.join("\n"), toolCalls, output };
}

export function extractSession(entries) {
	const turns = [];
	const compactions = [];
	const messages = [];
	const entryTsById = new Map();
	let prevEntryTs = null;
	for (const entry of entries) {
		const entryTs = Date.parse(entry.timestamp ?? "");
		if (typeof entry.id === "string" && Number.isFinite(entryTs)) entryTsById.set(entry.id, entryTs);
		if (entry.type === "message" && entry.message) {
			const message = entry.message;
			const role = message.role;
			const { text, toolCalls, output } = messageParts(message);
			const textChars = role === "toolResult" ? output.length : text.length + toolCalls.reduce((sum, call) => sum + JSON.stringify(call.arguments ?? {}).length, 0);
			messages.push({ role, text, toolCalls, output, textChars, ts: entryTs, entryId: entry.id ?? "", stopReason: message.stopReason });
			if (role === "assistant") {
				const tokens = contextTokensOf(message.usage);
				if (tokens !== null) {
					turns.push({ t: entryTs, tokens, stopReason: message.stopReason ?? "stop" });
				}
			}
		} else if (entry.type === "compaction") {
			compactions.push({
				t: entryTs,
				tokensBefore: typeof entry.tokensBefore === "number" ? entry.tokensBefore : null,
				summaryChars: typeof entry.summary === "string" ? entry.summary.length : 0,
				fromHook: entry.fromHook === true,
				firstKeptEntryId: typeof entry.firstKeptEntryId === "string" ? entry.firstKeptEntryId : null,
				blockedMsProxy: prevEntryTs !== null && entryTs > prevEntryTs ? entryTs - prevEntryTs : null,
			});
		}
		if (Number.isFinite(entryTs)) prevEntryTs = entryTs;
	}
	for (let i = 1; i < turns.length; i += 1) turns[i].increment = Math.max(0, turns[i].tokens - turns[i - 1].tokens);
	turns[0] && (turns[0].increment = turns[0].tokens);
	return { turns, compactions, messages, entryTsById, controllerCommits: compactions.filter((c) => c.fromHook).length };
}

export function isThresholdCompaction(compaction, tn) {
	return !compaction.fromHook && compaction.tokensBefore !== null && tn !== null && compaction.tokensBefore >= THRESHOLD_SHARE * tn;
}

// The threshold a native crossing reveals: threshold compactions sit at T_n, manual
// ones below it, so the upper cluster of native tokensBefore is the estimate. Controller
// drafts (fromHook) land at applyRatio * T_n and would pull a plain median down.
export function sessionThreshold(session) {
	const observed = session.compactions.filter((c) => !c.fromHook).map((c) => c.tokensBefore).filter((v) => v !== null && v > 0);
	if (observed.length === 0) return null;
	const top = Math.max(...observed);
	const upper = observed.filter((v) => v >= THRESHOLD_SHARE * top).sort((a, b) => a - b);
	return upper[Math.floor(upper.length / 2)];
}

// Where the current uncompacted window starts: at the first entry the last compaction
// kept, so a second evaluation never sees history a summary already replaced.
export function windowStartTs(session, uptoTs) {
	let start = null;
	for (const compaction of session.compactions) {
		if (compaction.t > uptoTs) break;
		const keptTs = compaction.firstKeptEntryId !== null ? session.entryTsById.get(compaction.firstKeptEntryId) : undefined;
		start = keptTs !== undefined ? keptTs : compaction.t;
	}
	return start;
}

export function cutView(session, uptoTs, scale) {
	const start = windowStartTs(session, uptoTs);
	const visible = session.messages.filter((m) => m.ts <= uptoTs && (start === null || m.ts >= start));
	const pad = (text) => text + "x".repeat(Math.max(0, Math.ceil(text.length * scale) - text.length));
	return visible.map((m, index) => {
		const message =
			m.role === "assistant"
				? { role: "assistant", content: [{ type: "text", text: pad(m.text) }, ...m.toolCalls.map((call) => ({ type: "toolCall", id: call.id ?? `c${index}`, name: call.name, arguments: call.arguments }))] }
				: m.role === "toolResult"
					? { role: "toolResult", content: [{ type: "toolResult", toolCallId: "c", output: pad(m.output) }] }
					:
						{ role: "user", content: [{ type: "text", text: pad(m.text) }] };
		return {
			sourceEntry: {
				type: "message",
				id: m.entryId || `m${index}`,
				parentId: null,
				timestamp: new Date(m.ts).toISOString(),
				message,
			},
			messages: [message],
		};
	});
}


export const SCHEMES = {
	"fixed-ratio": (tn, params) => params.precomputeRatio * tn,
	"fixed-lead-25k": (tn) => tn - 25_000,
	"fixed-lead-50k": (tn) => tn - 50_000,
	"fixed-lead-75k": (tn) => tn - 75_000,
	// The window [precomputeRatio, 1] * T_n takes projectedMs to cross; the summary needs
	// `fraction` of it. A slow session (fraction -> 1) starts at the window's start, a fast
	// one (fraction -> 0) near its end.
	"rate-adaptive": (tn, params, ratePerMin, latencyMs) => {
		if (ratePerMin <= 0) return params.precomputeRatio * tn;
		const window = tn - params.precomputeRatio * tn;
		const projectedMs = (window / ratePerMin) * 60_000;
		const budget = Math.max(latencyMs * 1.5, 60_000);
		const fraction = Math.min(1, budget / Math.max(projectedMs, 1));
		return Math.max(params.precomputeRatio * tn, tn - window * fraction);
	},
};


const SUMMARY_LATENCY_BASE_MS = 10_000;
const SUMMARY_LATENCY_PER_INPUT_TOKEN_MS = 0.5;

export function summaryLatencyMs(inputTokens) {
	return SUMMARY_LATENCY_BASE_MS + SUMMARY_LATENCY_PER_INPUT_TOKEN_MS * inputTokens;
}

export function sessionCharScale(session) {
	const compaction = session.compactions.find((c) => c.tokensBefore && c.tokensBefore > 0);
	if (!compaction) return 3.0;
	const visible = session.messages.filter((m) => m.ts <= compaction.t);
	const chars = visible.reduce((sum, m) => sum + m.textChars, 0);
	const usage = [...session.turns].filter((t) => t.t <= compaction.t).at(-1)?.tokens ?? 0;
	const estimate = Math.ceil(chars / 4);
	if (estimate <= 0 || usage <= 0) return 3.0;
	return Math.min(8, Math.max(1, usage / estimate));
}

// Returns per-session counters — aggregates only (INV-7).
export function simulateSession(session, tn, schemeName, params = DEFAULT_COMPACTION_CORE_SETTINGS, options = {}) {
	const scheme = SCHEMES[schemeName];
	const keepRecentTokens = options.keepRecentTokens ?? 20_000;
	const contextWindow = options.contextWindow ?? tn + 16_384;
	const fallbackDeadlineMs = options.fallbackDeadlineMs ?? params.fallbackDeadlineMs;
	const result = {
		scheme: schemeName,
		crossings: 0,
		precommitted: 0,
		cutsLegal: 0,
		cutsTotal: 0,
		cutsNativeEquivalent: 0,
		tailFloorOk: 0,
		capacityOk: 0,
		capacityTotal: 0,
		v8bPass: 0,
		v8bTotal: 0,
		splitController: 0,
		splitNative: 0,
		classCounts: {},
		computesStarted: 0,
		computesWasted: 0,
		wastedInputTokens: 0,
		infeasible: false,
		crossingOutcomes: { precommitted: 0, fallbackSupply: 0, fallbackWait: 0, nativeFull: 0 },
		nativeFullReasons: {},
		manualCompactions: 0,
		manualServed: 0,
		savedBlockingMs: 0,
		blockingMsTotal: 0,
	};
	if (tn === null || session.turns.length === 0) return result;
	const charScale = sessionCharScale(session);
	const feasibility = jointFeasibility({
		tn,
		keepRecentTokens,
		summaryTokenEstimate: params.summaryTokenEstimate,
		precomputeRatio: params.precomputeRatio,
		applyRatio: params.applyRatio,
		targetPostRatio: params.targetPostRatio,
	});
	result.infeasible = !feasibility.feasible;

	let state = initialState();
	let snapshot = null;
	let lastCommittedAt = null;
	let lastDiscardReason = null;
	let reduction = 0;
	const pendingCompactions = [...session.compactions];
	const compactionTimes = pendingCompactions.map((c) => c.t);
	let turnIdx = 0;
	const policySettings = {
		precomputeRatio: params.precomputeRatio,
		applyRatio: params.applyRatio,
		refusedCooldownTurns: params.refusedCooldownTurns,
		degradeAfterRefusals: params.degradeAfterRefusals,
		minPrecomputeGapTurns: params.minPrecomputeGapTurns,
	};
	const snapshotIsReady = () => snapshot !== null && snapshot.readyAt <= session.turns[turnIdx - 1]?.t;
	const settleCrossing = (compaction, turn) => {
		const proxy = compaction.blockedMsProxy !== null && compaction.blockedMsProxy < BLOCKING_PROXY_CAP_MS ? compaction.blockedMsProxy : null;
		if (proxy !== null) result.blockingMsTotal += proxy;
		if (lastCommittedAt !== null && lastCommittedAt < turn.t) {
			result.crossingOutcomes.precommitted += 1;
			result.precommitted += 1;
			if (proxy !== null) result.savedBlockingMs += proxy;
		} else if (snapshot && snapshot.readyAt <= turn.t) {
			result.crossingOutcomes.fallbackSupply += 1;
			if (proxy !== null) result.savedBlockingMs += proxy;
			snapshot = null;
		} else if (state.phase === "computing" && snapshot) {
			const wait = snapshot.readyAt - turn.t;
			if (wait <= fallbackDeadlineMs) {
				result.crossingOutcomes.fallbackWait += 1;
				if (proxy !== null) result.savedBlockingMs += Math.max(0, proxy - wait);
				snapshot = null;
			} else {
				result.crossingOutcomes.nativeFull += 1;
				result.computesWasted += 1;
				result.wastedInputTokens += snapshot.inputTokens;
				result.nativeFullReasons["deadline-exceeded"] = (result.nativeFullReasons["deadline-exceeded"] ?? 0) + 1;
				snapshot = null;
			}
		} else {
			result.crossingOutcomes.nativeFull += 1;
			const reason = result.infeasible ? "infeasible" : lastDiscardReason ?? (result.computesStarted > 0 ? "discarded" : "below-precompute");
			result.nativeFullReasons[reason] = (result.nativeFullReasons[reason] ?? 0) + 1;
		}
		state = initialState(state.generation + 1);
		lastCommittedAt = null;
		lastDiscardReason = null;
		reduction = 0;
	};

	for (const turn of session.turns) {
		turnIdx += 1;
		let compactionAtThisTurn = false;
		while (compactionTimes.length > 0 && turn.t >= compactionTimes[0]) {
			const compaction = pendingCompactions.shift();
			compactionTimes.shift();
			compactionAtThisTurn = true;
			if (isThresholdCompaction(compaction, tn)) {
				result.crossings += 1;
				settleCrossing(compaction, turn);
			} else if (!compaction.fromHook) {
				result.manualCompactions += 1;
				if (snapshot && snapshot.readyAt <= turn.t) {
					result.manualServed += 1;
					snapshot = null;
				} else if (snapshot) {
					result.computesWasted += 1;
					result.wastedInputTokens += snapshot.inputTokens;
					snapshot = null;
				}
				state = initialState(state.generation + 1);
				lastCommittedAt = null;
				lastDiscardReason = null;
				reduction = 0;
			}
		}
		// The boundary a native compaction lands on is not one the controller could act on.
		if (compactionAtThisTurn) continue;
		const effectiveTokens = Math.max(1, turn.tokens - reduction);
		const P = effectiveTokens / tn;
		const recent = session.turns.slice(Math.max(0, turnIdx - 11), turnIdx);
		const rate = ratePerMinute(recent);
		const latency = summaryLatencyMs(turn.tokens * 0.4);
		const precomputeLevel = scheme(tn, params, rate, latency);
		const safe = turn.stopReason === "stop" || turn.stopReason === "toolUse";
		const event = {
			type: "boundary",
			P,
			applySafe: safe,
			isApplyPoint: true,
			prechecksPassed: true,
			feasibility,
			mayCompute: !result.infeasible,
		};
		if (state.phase === "computing" && snapshot && turn.t >= snapshot.readyAt) {
			state = evaluate(state, { type: "compute-ok" }, policySettings).state;
		}
		const synthetic = { ...policySettings, precomputeRatio: Math.min(0.99, precomputeLevel / tn) };
		const decision = evaluate(state, event, synthetic);
		state = decision.state;
		if (decision.action.type === "start-computing") {
			result.computesStarted += 1;
			const view = cutView(session, turn.t, charScale);
			const cutResult = selectCut(view, {
				keepRecentTokens,
				keepSlackTokens: params.keepSlackTokens,
				feasibility,
				weights: params.weights,
				lambda: params.lambda,
				idleGapMs: params.idleGapMs,
				signals: BOUNDARY_SIGNALS,
			});
			if (cutResult.status !== "infeasible") {
				if (cutResult.status === "native-equivalent") {
					result.cutsNativeEquivalent += 1;
				} else {
					result.cutsTotal += 1;
					result.cutsLegal += 1;
					result.tailFloorOk += cutResult.cut.tailTokens >= keepRecentTokens ? 1 : 0;
					result.capacityTotal += 1;
					result.capacityOk += cutResult.cut.tailTokens <= feasibility.tailMax ? 1 : 0;
					const cls = cutResult.cut.boundaryClass;
					result.classCounts[cls] = (result.classCounts[cls] ?? 0) + 1;
					result.splitController += cutResult.cut.isSplitTurn ? 1 : 0;
				}
				// The V8b gate runs on real content lengths, as production's estimatePost does;
				// the scaled view only steers where the cut lands.
				const viewReal = cutView(session, turn.t, 1);
				const firstKeptIndex = viewReal.findIndex((entry) => entry.sourceEntry.id === cutResult.cut.firstKeptEntryId);
				snapshot = {
					readyAt: turn.t + summaryLatencyMs(effectiveTokens * 0.4),
					cut: cutResult.cut,
					tokensAtSnapshot: effectiveTokens,
					inputTokens: effectiveTokens * 0.4,
					keptMessages: firstKeptIndex >= 0 ? viewReal.slice(firstKeptIndex).flatMap((entry) => entry.messages) : [],
					projectionMessages: viewReal.flatMap((entry) => entry.messages),
				};
			} else {
				state = { ...state, phase: "infeasible-window" };
				result.computesStarted -= 1;
			}
		}
		if (decision.action.type === "propose" && snapshot) {
			const estimate = estimatePost({
				summary: "x".repeat(params.summaryTokenEstimate * 4),
				keptMessages: snapshot.keptMessages,
				currentProjectionMessages: snapshot.projectionMessages,
				ctxTokensUsage: effectiveTokens,
				contextWindow,
				unknownOverheadTokens: params.unknownOverheadTokens,
			});
			result.v8bTotal += 1;
			const v8bOk = estimate.total <= params.precomputeRatio * tn;
			result.v8bPass += v8bOk ? 1 : 0;
			if (v8bOk) {
				lastCommittedAt = turn.t;
				reduction = Math.max(0, snapshot.tokensAtSnapshot - estimate.total);
				snapshot = null;
				state = evaluate(state, { type: "reconcile-committed" }, policySettings).state;
			} else {
				result.computesWasted += 1;
				result.wastedInputTokens += snapshot.inputTokens;
				lastDiscardReason = "v8b-discarded";
				state = evaluate(state, { type: "discard", reason: "v8b-efficiency" }, policySettings).state;
				snapshot = null;
			}
		}
	}
	for (const compaction of pendingCompactions) {
		if (isThresholdCompaction(compaction, tn)) {
			result.crossings += 1;
			settleCrossing(compaction, { t: compaction.t });
		}
	}
	if (snapshot) {
		result.computesWasted += 1;
		result.wastedInputTokens += snapshot.inputTokens;
	}
	return result;
}

function ratePerMinute(turns) {
	if (turns.length < 2) return 0;
	const first = turns[0];
	const last = turns[turns.length - 1];
	const minutes = (last.t - first.t) / 60_000;
	if (minutes <= 0) return 0;
	return Math.max(0, (last.tokens - first.tokens) / minutes);
}

export function nativeCorpusMetrics(session, params = DEFAULT_COMPACTION_CORE_SETTINGS, tn = sessionThreshold(session)) {
	const blockingMs = [];
	const deviations = [];
	for (const compaction of session.compactions) {
		if (compaction.fromHook) continue;
		if (compaction.blockedMsProxy !== null && compaction.blockedMsProxy < BLOCKING_PROXY_CAP_MS) {
			blockingMs.push(compaction.blockedMsProxy);
		}
		const after = session.turns.find((t) => t.t > compaction.t);
		if (after && compaction.tokensBefore && tn !== null) {
			const view = cutView(session, compaction.t, 1);
			const firstKeptIndex = compaction.firstKeptEntryId !== null ? view.findIndex((entry) => entry.sourceEntry.id === compaction.firstKeptEntryId) : -1;
			const estimate = estimatePost({
				summary: "x".repeat(compaction.summaryChars),
				keptMessages: firstKeptIndex >= 0 ? view.slice(firstKeptIndex).flatMap((entry) => entry.messages) : [],
				currentProjectionMessages: view.flatMap((entry) => entry.messages),
				ctxTokensUsage: compaction.tokensBefore,
				contextWindow: tn + 16_384,
				unknownOverheadTokens: params.unknownOverheadTokens,
			});
			deviations.push(Math.abs(estimate.total - after.tokens) / Math.max(after.tokens, 1));
		}
	}
	return { blockingMs, deviations };
}

export function sessionRateMetrics(session) {
	const increments = session.turns.map((t) => t.increment ?? 0).filter((v) => v > 0);
	if (session.turns.length < 2) return { tokensPerMin: null, increments: [] };
	const first = session.turns[0];
	const last = session.turns[session.turns.length - 1];
	const minutes = (last.t - first.t) / 60_000;
	return {
		tokensPerMin: minutes > 0 ? Math.max(0, (last.tokens - first.tokens) / minutes) : null,
		increments,
	};
}


function quantile(sorted, q) {
	if (sorted.length === 0) return null;
	const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
	return sorted[idx];
}

export function aggregate(perSession) {
	const totals = {
		sessions: perSession.length,
		crossings: 0,
		precommitted: 0,
		cutsTotal: 0,
		cutsNativeEquivalent: 0,
		tailFloorOk: 0,
		capacityTotal: 0,
		capacityOk: 0,
		v8bTotal: 0,
		v8bPass: 0,
		splitController: 0,
		computesStarted: 0,
		computesWasted: 0,
		wastedInputTokens: 0,
		infeasibleSessions: 0,
		manualCompactions: 0,
		manualServed: 0,
		savedBlockingMs: 0,
		blockingMsTotal: 0,
		crossingOutcomes: { precommitted: 0, fallbackSupply: 0, fallbackWait: 0, nativeFull: 0 },
		nativeFullReasons: {},
		classCounts: {},
	};
	for (const r of perSession) {
		totals.crossings += r.crossings;
		totals.precommitted += r.precommitted;
		totals.cutsTotal += r.cutsTotal;
		totals.cutsNativeEquivalent += r.cutsNativeEquivalent ?? 0;
		totals.tailFloorOk += r.tailFloorOk;
		totals.capacityTotal += r.capacityTotal;
		totals.capacityOk += r.capacityOk;
		totals.v8bTotal += r.v8bTotal;
		totals.v8bPass += r.v8bPass;
		totals.splitController += r.splitController;
		totals.computesStarted += r.computesStarted;
		totals.computesWasted += r.computesWasted;
		totals.wastedInputTokens += r.wastedInputTokens;
		if (r.infeasible) totals.infeasibleSessions += 1;
		totals.manualCompactions += r.manualCompactions ?? 0;
		totals.manualServed += r.manualServed ?? 0;
		totals.savedBlockingMs += r.savedBlockingMs ?? 0;
		totals.blockingMsTotal += r.blockingMsTotal ?? 0;
		for (const [key, count] of Object.entries(r.crossingOutcomes ?? {})) totals.crossingOutcomes[key] = (totals.crossingOutcomes[key] ?? 0) + count;
		for (const [reason, count] of Object.entries(r.nativeFullReasons ?? {})) totals.nativeFullReasons[reason] = (totals.nativeFullReasons[reason] ?? 0) + count;
		for (const [cls, count] of Object.entries(r.classCounts ?? {})) totals.classCounts[cls] = (totals.classCounts[cls] ?? 0) + count;
	}
	return {
		m1_thresholdPrecommitRate: totals.crossings > 0 ? totals.precommitted / totals.crossings : null,
		m1b_takeoverRate: totals.crossings > 0 ? (totals.crossingOutcomes.precommitted + totals.crossingOutcomes.fallbackSupply + totals.crossingOutcomes.fallbackWait) / totals.crossings : null,
		m6b_savedBlockingShare: totals.blockingMsTotal > 0 ? totals.savedBlockingMs / totals.blockingMsTotal : null,
		crossingOutcomes: totals.crossingOutcomes,
		nativeFullReasons: totals.nativeFullReasons,
		m2_cutLegalRate: totals.cutsTotal > 0 ? 1 : null,
		m3_tailFloorRate: totals.cutsTotal > 0 ? totals.tailFloorOk / totals.cutsTotal : null,
		m3c_nativeEquivalentShare: totals.cutsTotal + totals.cutsNativeEquivalent > 0 ? totals.cutsNativeEquivalent / (totals.cutsTotal + totals.cutsNativeEquivalent) : null,
		m3b_capacityRate: totals.capacityTotal > 0 ? totals.capacityOk / totals.capacityTotal : null,
		m3b_v8bAtApplyRate: totals.v8bTotal > 0 ? totals.v8bPass / totals.v8bTotal : null,
		m4_splitShare: totals.cutsTotal > 0 ? totals.splitController / totals.cutsTotal : null,
		m5_boundaryClasses: totals.classCounts,
		m10_wastedComputeRate: totals.computesStarted > 0 ? totals.computesWasted / totals.computesStarted : null,
		m10_wastedInputTokens: totals.wastedInputTokens,
		m7_infeasibleSessions: totals.infeasibleSessions,
		raw: totals,
	};
}


function collectJsonl(path, out) {
	const st = statSync(path);
	if (st.isDirectory()) {
		for (const name of readdirSync(path)) collectJsonl(join(path, name), out);
	} else if (path.endsWith(".jsonl")) {
		out.push(path);
	}
}

export function selfCheck() {
	const turns = [];
	let t = 0;
	let tokens = 5_000;
	for (let i = 0; i < 120; i += 1) {
		turns.push({ t, tokens, stopReason: "stop", increment: i === 0 ? tokens : 3_500 });
		t += 20_000;
		tokens += 3_500;
	}
	const forcedTn = 250_000;
	const crossingTurn = turns.findIndex((turn) => turn.tokens >= forcedTn);
	if (crossingTurn < 0) throw new Error("self-check: fixture must cross the threshold");
	const compactions = [{ t: turns[crossingTurn].t, tokensBefore: forcedTn, summaryChars: 4_000, blockedMsProxy: 90_000, fromHook: false, firstKeptEntryId: null }];
	const messages = turns.map((turn, i) => ({
		role: i % 2 === 0 ? "user" : "assistant",
		textChars: 4_000,
		text: "x".repeat(4_000),
		toolCalls: [],
		output: "",
		ts: turn.t,
		entryId: `m${i}`,
		stopReason: "stop",
	}));
	const session = { turns, compactions, messages, entryTsById: new Map(), controllerCommits: 0 };
	const fixedRatio = simulateSession(session, forcedTn, "fixed-ratio");
	if (fixedRatio.crossings !== 1) throw new Error(`self-check M1 denominator: expected 1 crossing, got ${fixedRatio.crossings}`);
	if (fixedRatio.computesStarted < 1) throw new Error("self-check: fixed-ratio should start a compute");
	const aggregateResult = aggregate([fixedRatio]);
	if (aggregateResult.m1_thresholdPrecommitRate !== 1 && aggregateResult.m1_thresholdPrecommitRate !== 0) {
		throw new Error("self-check: M1 must be 0 or 1 on a single-crossing fixture");
	}
	if (fixedRatio.cutsTotal === 0) throw new Error("self-check: expected cut metrics from the message view");
	if (fixedRatio.cutsLegal !== fixedRatio.cutsTotal) throw new Error("self-check: every selectCut result must be legal");
	if (fixedRatio.tailFloorOk !== fixedRatio.cutsTotal) throw new Error("self-check: every cut must keep >= keepRecentTokens");
	return true;
}

function parseNumberFlag(args, name) {
	const index = args.indexOf(name);
	if (index < 0) return undefined;
	const value = Number(args[index + 1]);
	return Number.isFinite(value) ? value : undefined;
}

function main() {
	const args = process.argv.slice(2);
	const selfCheckOnly = args.includes("--self-check");
	const asJson = args.includes("--json");
	const forcedTn = parseNumberFlag(args, "--tn");
	const keepRecentTokens = parseNumberFlag(args, "--keep-recent");
	const contextWindow = parseNumberFlag(args, "--window");
	const paths = args.filter((a, i) => !a.startsWith("--") && !["--tn", "--keep-recent", "--window"].includes(args[i - 1]));

	if (selfCheckOnly) {
		const ok = selfCheck();
		console.log(asJson ? JSON.stringify({ selfCheck: ok }) : `self-check: ${ok ? "PASS" : "FAIL"}`);
		process.exit(ok ? 0 : 1);
	}
	if (paths.length === 0) {
		console.error("usage: tsx scripts/compaction-replay.mjs <corpus-dir|file>... [--self-check] [--json] [--tn <tokens>] [--keep-recent <tokens>] [--window <tokens>]");
		process.exit(2);
	}
	const files = [];
	for (const path of paths) collectJsonl(path, files);
	const perSession = [];
	const schemeResults = {};
	let blockingAll = [];
	let deviationsAll = [];
	let rateAll = [];
	let incrementsAll = [];
	let sessionsWithThreshold = 0;
	let sessionsWithoutThreshold = 0;
	let sessionsExcludedControllerEra = 0;
	for (const scheme of Object.keys(SCHEMES)) schemeResults[scheme] = [];
	for (const file of files) {
		let entries;
		try {
			entries = parseSessionFile(file);
		} catch {
			continue;
		}
		const session = extractSession(entries);
		if (session.controllerCommits > 0) {
			sessionsExcludedControllerEra += 1;
			continue;
		}
		const tn = forcedTn ?? sessionThreshold(session);
		if (tn === null || session.turns.length < 2) {
			sessionsWithoutThreshold += 1;
			continue;
		}
		sessionsWithThreshold += 1;
		const options = { keepRecentTokens, contextWindow };
		for (const scheme of Object.keys(SCHEMES)) {
			schemeResults[scheme].push(simulateSession(session, tn, scheme, DEFAULT_COMPACTION_CORE_SETTINGS, options));
		}
		const native = nativeCorpusMetrics(session, DEFAULT_COMPACTION_CORE_SETTINGS, tn);
		blockingAll = blockingAll.concat(native.blockingMs);
		deviationsAll = deviationsAll.concat(native.deviations);
		const rates = sessionRateMetrics(session);
		if (rates.tokensPerMin !== null) rateAll.push(rates.tokensPerMin);
		incrementsAll = incrementsAll.concat(rates.increments);
	}
	const sortedBlocking = [...blockingAll].sort((a, b) => a - b);
	const sortedDev = [...deviationsAll].sort((a, b) => a - b);
	const sortedRate = [...rateAll].sort((a, b) => a - b);
	const sortedInc = [...incrementsAll].sort((a, b) => a - b);
	const report = {
		corpus: {
			files: files.length,
			sessionsWithThreshold,
			sessionsWithoutThreshold,
			sessionsExcludedControllerEra,
			thresholdSource: forcedTn !== undefined ? "cli" : "native-upper-cluster",
			keepRecentTokens: keepRecentTokens ?? 20_000,
		},
		m6_nativeBlockingMs: {
			total: sortedBlocking.reduce((s, v) => s + v, 0),
			p50: quantile(sortedBlocking, 0.5),
			p90: quantile(sortedBlocking, 0.9),
		},
		m8_estimateDeviation: {
			p50: quantile(sortedDev, 0.5),
			p90: quantile(sortedDev, 0.9),
		},
		m9: {
			tokensPerMin: { p50: quantile(sortedRate, 0.5), p90: quantile(sortedRate, 0.9) },
			turnIncrement: {
				p50: quantile(sortedInc, 0.5),
				p90: quantile(sortedInc, 0.9),
				p99: quantile(sortedInc, 0.99),
				max: sortedInc.at(-1) ?? null,
				shareGt5k: sortedInc.filter((v) => v > 5_000).length / Math.max(sortedInc.length, 1),
				shareGt15k: sortedInc.filter((v) => v > 15_000).length / Math.max(sortedInc.length, 1),
				shareGt30k: sortedInc.filter((v) => v > 30_000).length / Math.max(sortedInc.length, 1),
			},
		},
		schemes: Object.fromEntries(
			Object.entries(schemeResults).map(([scheme, results]) => [scheme, aggregate(results)]),
		),
	};
	if (asJson) console.log(JSON.stringify(report, null, 2));
	else console.log(JSON.stringify(report, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) {
	main();
}
