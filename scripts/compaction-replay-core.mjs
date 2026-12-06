import { readFileSync } from "node:fs";

import { estimateTokens } from "@earendil-works/pi-coding-agent";
import { selectCut } from "../extensions/compaction/cutpoint.ts";
import { evaluate, initialState, jointFeasibility, estimatePost } from "../extensions/compaction/policy.ts";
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

// The persisted shapes pi's estimator counts: assistant text / thinking / toolCall
// arguments, tool results and user messages as text blocks, images as fixed-size blocks.
function messageParts(message) {
	const text = [];
	const thinking = [];
	const toolCalls = [];
	let output = "";
	let images = 0;
	for (const block of blocksOf(message.content)) {
		if (block.type === "text" && typeof block.text === "string") {
			if (message.role === "toolResult") output += block.text;
			else text.push(block.text);
		} else if (block.type === "thinking" && typeof block.thinking === "string") thinking.push(block.thinking);
		else if (block.type === "toolCall") toolCalls.push({ id: block.id, name: block.name, arguments: block.arguments });
		else if (block.type === "image") images += 1;
	}
	return { text: text.join("\n"), thinking, toolCalls, output, images };
}

export function extractSession(entries) {
	const turns = [];
	const compactions = [];
	const messages = [];
	const modelChanges = [];
	const metricsTn = [];
	const metricsComputeStart = [];
	const summarizerUsage = [];
	const entryTsById = new Map();
	let prevEntryTs = null;
	let lastModelKey = null;
	for (const entry of entries) {
		const entryTs = Date.parse(entry.timestamp ?? "");
		if (typeof entry.id === "string" && Number.isFinite(entryTs)) entryTsById.set(entry.id, entryTs);
		if (entry.type === "model_change" && entry.provider && entry.modelId) {
			const key = `${entry.provider}/${entry.modelId}`;
			if (key !== lastModelKey) modelChanges.push({ t: entryTs, provider: entry.provider, model: entry.modelId });
			lastModelKey = key;
		} else if (entry.type === "custom" && entry.customType === "cc-core-compaction-metrics" && entry.data && typeof entry.data.tn === "number" && entry.data.tn > 0) {
			metricsTn.push({ t: entryTs, tn: entry.data.tn });
			if (entry.data.event === "compute-start" && typeof entry.data.tokens === "number") metricsComputeStart.push({ t: entryTs, tokens: entry.data.tokens });
		} else if (entry.type === "usage" && entry.kind === "compaction" && entry.usage && typeof entry.usage === "object") {
			const u = entry.usage;
			const input = (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
			if (input > 0) summarizerUsage.push({ t: entryTs, input, cost: u.cost ?? null });
		}
		if (entry.type === "message" && entry.message) {
			const message = entry.message;
			const role = message.role;
			const parts = messageParts(message);
			const textChars = parts.text.length + parts.thinking.reduce((sum, t) => sum + t.length, 0) + parts.toolCalls.reduce((sum, call) => sum + call.name.length + JSON.stringify(call.arguments ?? {}).length, 0) + parts.output.length + parts.images * 4800;
			messages.push({ role, ...parts, textChars, ts: entryTs, entryId: entry.id ?? "", stopReason: message.stopReason });
			if (role === "assistant") {
				const tokens = contextTokensOf(message.usage);
				if (tokens !== null) {
					const usage = message.usage ?? {};
					turns.push({ t: entryTs, tokens, stopReason: message.stopReason ?? "stop", input: typeof usage.input === "number" ? usage.input : NaN, cacheRead: typeof usage.cacheRead === "number" ? usage.cacheRead : NaN, cost: usage.cost ?? null });
				}
				if (message.provider && message.model) {
					const key = `${message.provider}/${message.model}`;
					if (key !== lastModelKey) modelChanges.push({ t: entryTs, provider: message.provider, model: message.model });
					lastModelKey = key;
				}
			}
		} else if (entry.type === "compaction") {
			const usage = entry.usage;
			const summarizerInputTokens = usage && typeof usage === "object" ? (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0) : NaN;
			compactions.push({
				t: entryTs,
				tokensBefore: typeof entry.tokensBefore === "number" ? entry.tokensBefore : null,
				summaryChars: typeof entry.summary === "string" ? entry.summary.length : 0,
				fromHook: entry.fromHook === true,
				firstKeptEntryId: typeof entry.firstKeptEntryId === "string" ? entry.firstKeptEntryId : null,
				blockedMsProxy: prevEntryTs !== null && entryTs > prevEntryTs ? entryTs - prevEntryTs : null,
				summarizerInputTokens,
			});
		}
		if (Number.isFinite(entryTs)) prevEntryTs = entryTs;
	}
	for (let i = 1; i < turns.length; i += 1) turns[i].increment = Math.max(0, turns[i].tokens - turns[i - 1].tokens);
	turns[0] && (turns[0].increment = turns[0].tokens);
	return { turns, compactions, messages, entryTsById, controllerCommits: compactions.filter((c) => c.fromHook).length, modelChanges, metricsTn, metricsComputeStart, summarizerUsage };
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
	const images = (count) => Array.from({ length: count }, () => ({ type: "image", data: "", mimeType: "image/png" }));
	return visible.map((m, index) => {
		const message =
			m.role === "assistant"
				? { role: "assistant", content: [{ type: "text", text: pad(m.text) }, ...(m.thinking ?? []).map((t) => ({ type: "thinking", thinking: pad(t) })), ...m.toolCalls.map((call) => ({ type: "toolCall", id: call.id ?? `c${index}`, name: call.name, arguments: call.arguments }))] }
				: m.role === "toolResult"
					? { role: "toolResult", content: [{ type: "text", text: pad(m.output) }, ...images(m.images ?? 0)] }
					:
						{ role: "user", content: [{ type: "text", text: pad(m.text) }, ...images(m.images ?? 0)] };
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


export const BURST_FLOOR_TOKENS = 15_000;
export const ADAPTIVE_LATENCY_FACTOR = 1.25;

export const SCHEMES = {
	"fixed-ratio": (p) => ({ id: `ratio-${p.precomputeRatio.toFixed(2)}-${p.applyRatio.toFixed(2)}`, kind: "ratio", precomputeRatio: p.precomputeRatio, applyRatio: p.applyRatio }),
	"fixed-lead-25k": (p) => ({ id: `lead-25k-${p.applyRatio.toFixed(2)}`, kind: "lead", leadTokens: 25_000, precomputeRatio: p.precomputeRatio, applyRatio: p.applyRatio }),
	"fixed-lead-50k": (p) => ({ id: `lead-50k-${p.applyRatio.toFixed(2)}`, kind: "lead", leadTokens: 50_000, precomputeRatio: p.precomputeRatio, applyRatio: p.applyRatio }),
	"fixed-lead-75k": (p) => ({ id: `lead-75k-${p.applyRatio.toFixed(2)}`, kind: "lead", leadTokens: 75_000, precomputeRatio: p.precomputeRatio, applyRatio: p.applyRatio }),
	"rate-adaptive": (p) => ({ id: `adaptive-${p.applyRatio.toFixed(2)}`, kind: "adaptive", precomputeRatio: p.precomputeRatio, applyRatio: p.applyRatio }),
	"lead-adaptive": (p) => ({ id: `adaptive-tn-${p.applyRatio.toFixed(2)}`, kind: "adaptive-tn", precomputeRatio: p.precomputeRatio, applyRatio: p.applyRatio }),
};

export function namedCandidate(name, params = DEFAULT_COMPACTION_CORE_SETTINGS) {
	const make = SCHEMES[name];
	if (!make) throw new Error(`unknown scheme: ${name}`);
	return make(params);
}

// The adaptive trigger looks the summary's latency ahead of the apply line, never
// closer than the burst floor and never below the smallest feasible precompute ratio.
export function triggerLevel(candidate, tn, context) {
	if (candidate.kind === "lead") return tn - candidate.leadTokens;
	if (candidate.kind === "adaptive") {
		const tApply = candidate.applyRatio * tn;
		const lead = Math.max(BURST_FLOOR_TOKENS, (context.ratePerMin / 60_000) * context.latencyP90Ms * ADAPTIVE_LATENCY_FACTOR + BURST_FLOOR_TOKENS);
		const rMin = context.minimalPrecomputeRatio ?? candidate.precomputeRatio;
		return Math.min(tApply - BURST_FLOOR_TOKENS, Math.max(rMin * tn, tApply - lead));
	}
	// Fixed-lead with a rate-aware floor: slow sessions keep the burst floor as the
	// lead, fast ones widen it to cover the summary latency, anchored at the threshold.
	if (candidate.kind === "adaptive-tn") {
		const lead = Math.max(BURST_FLOOR_TOKENS, (context.ratePerMin / 60_000) * context.latencyP90Ms * ADAPTIVE_LATENCY_FACTOR + BURST_FLOOR_TOKENS);
		const rMin = context.minimalPrecomputeRatio ?? candidate.precomputeRatio;
		return Math.min(tn - BURST_FLOOR_TOKENS, Math.max(rMin * tn, tn - lead));
	}
	return candidate.precomputeRatio * tn;
}

export function minimalPrecomputeRatio(tn, applyRatio, params = DEFAULT_COMPACTION_CORE_SETTINGS, keepRecentTokens = 20_000) {
	for (let p = 0.3; p <= applyRatio; p += 0.01) {
		const f = jointFeasibility({ tn, keepRecentTokens, summaryTokenEstimate: params.summaryTokenEstimate, precomputeRatio: p, applyRatio, targetPostRatio: params.targetPostRatio });
		if (f.feasible) return Math.round(p * 100) / 100;
	}
	return applyRatio;
}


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

// Track A — the counterfactual on the real trajectory, aligned to the real native
// crossings: would the candidate have had a draft ready before each crossing?
export function simulateSession(session, tn, scheme, params = DEFAULT_COMPACTION_CORE_SETTINGS, options = {}) {
	const candidate = typeof scheme === "string" ? namedCandidate(scheme, params) : scheme;
	const keepRecentTokens = options.keepRecentTokens ?? 20_000;
	const contextWindow = options.contextWindow ?? tn + 16_384;
	const fallbackDeadlineMs = options.fallbackDeadlineMs ?? params.fallbackDeadlineMs;
	const latency = options.latency ?? summaryLatencyMs;
	const prepTrimFactor = options.prepTrimFactor ?? 1;
	const result = {
		scheme: candidate.id,
		crossings: 0,
		precommitted: 0,
		cutsLegal: 0,
		cutsTotal: 0,
		cutsNativeEquivalent: 0,
		cutsV3Invalid: 0,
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
		summarizerInputValid: 0,
		summarizerInputWasted: 0,
		infeasible: false,
		crossingOutcomes: { precommitted: 0, fallbackSupply: 0, fallbackWait: 0, nativeFull: 0 },
		nativeFullReasons: {},
		manualCompactions: 0,
		manualServed: 0,
		savedBlockingMs: 0,
		blockingMsTotal: 0,
		postTokens: [],
		growth: [],
		computeStartTokens: [],
	};
	if (tn === null || session.turns.length === 0) return result;
	const charScale = sessionCharScale(session);
	const tnAtTurn = options.tnAt ?? (() => tn);
	const feasibilityCache = new Map();
	const rMinCache = new Map();
	const feasibilityFor = (tnNow) => {
		let f = feasibilityCache.get(tnNow);
		if (!f) {
			f = jointFeasibility({
				tn: tnNow,
				keepRecentTokens,
				summaryTokenEstimate: params.summaryTokenEstimate,
				precomputeRatio: candidate.precomputeRatio,
				applyRatio: candidate.applyRatio,
				targetPostRatio: params.targetPostRatio,
			});
			feasibilityCache.set(tnNow, f);
		}
		return f;
	};
	const rMinFor = (tnNow) => {
		let r = rMinCache.get(tnNow);
		if (r === undefined) {
			r = minimalPrecomputeRatio(tnNow, candidate.applyRatio, params, keepRecentTokens);
			rMinCache.set(tnNow, r);
		}
		return r;
	};
	const feasibility = feasibilityFor(tn);
	result.infeasible = !feasibility.feasible;

	let state = initialState();
	let snapshot = null;
	let lastCommittedAt = null;
	let lastDiscardReason = null;
	let reduction = 0;
	let crossingHandled = false;
	const pendingCompactions = [...session.compactions];
	const compactionTimes = pendingCompactions.map((c) => c.t);
	let turnIdx = 0;
	const policySettings = {
		precomputeRatio: candidate.precomputeRatio,
		applyRatio: candidate.applyRatio,
		refusedCooldownTurns: params.refusedCooldownTurns,
		degradeAfterRefusals: params.degradeAfterRefusals,
		minPrecomputeGapTurns: params.minPrecomputeGapTurns,
	};
	const resetAfterCompaction = () => {
		state = initialState(state.generation + 1);
		lastCommittedAt = null;
		lastDiscardReason = null;
		reduction = 0;
		crossingHandled = false;
	};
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
			result.summarizerInputValid += snapshot.inputTokens;
			snapshot = null;
		} else if (state.phase === "computing" && snapshot) {
			const wait = snapshot.readyAt - turn.t;
			if (wait <= fallbackDeadlineMs) {
				result.crossingOutcomes.fallbackWait += 1;
				if (proxy !== null) result.savedBlockingMs += Math.max(0, proxy - wait);
				result.summarizerInputValid += snapshot.inputTokens;
				snapshot = null;
			} else {
				result.crossingOutcomes.nativeFull += 1;
				result.computesWasted += 1;
				result.summarizerInputWasted += snapshot.inputTokens;
				result.wastedInputTokens += snapshot.inputTokens;
				result.nativeFullReasons["deadline-exceeded"] = (result.nativeFullReasons["deadline-exceeded"] ?? 0) + 1;
				snapshot = null;
			}
		} else {
			result.crossingOutcomes.nativeFull += 1;
			const reason = result.infeasible ? "infeasible" : lastDiscardReason ?? (result.computesStarted > 0 ? "discarded" : "below-precompute");
			result.nativeFullReasons[reason] = (result.nativeFullReasons[reason] ?? 0) + 1;
		}
		resetAfterCompaction();
	};

	for (const turn of session.turns) {
		turnIdx += 1;
		let compactionAtThisTurn = false;
		while (compactionTimes.length > 0 && turn.t >= compactionTimes[0]) {
			const compaction = pendingCompactions.shift();
			compactionTimes.shift();
			compactionAtThisTurn = true;
			if (isThresholdCompaction(compaction, tnAtTurn(compaction.t))) {
				result.crossings += 1;
				settleCrossing(compaction, turn);
			} else if (!compaction.fromHook) {
				result.manualCompactions += 1;
				if (snapshot && snapshot.readyAt <= turn.t) {
					result.manualServed += 1;
					result.summarizerInputValid += snapshot.inputTokens;
					snapshot = null;
				} else if (snapshot) {
					result.computesWasted += 1;
					result.summarizerInputWasted += snapshot.inputTokens;
					result.wastedInputTokens += snapshot.inputTokens;
					snapshot = null;
				}
				resetAfterCompaction();
			}
		}
		// The boundary a native compaction lands on is not one the controller could act on.
		if (compactionAtThisTurn) continue;
		const effectiveTokens = Math.max(1, turn.tokens - reduction);
		if (state.phase === "computing" && snapshot && turn.t >= snapshot.readyAt) {
			state = evaluate(state, { type: "compute-ok" }, policySettings).state;
		}
		if (crossingHandled) continue;
		const tnNow = tnAtTurn(turn.t);
		const tnFeasibility = feasibilityFor(tnNow);
		const P = effectiveTokens / tnNow;
		const recent = session.turns.slice(Math.max(0, turnIdx - 11), turnIdx);
		const rate = ratePerMinute(recent);
		const latencyP90Ms = options.latencyP90Ms ?? latency(Math.max(0, effectiveTokens - keepRecentTokens)) * 1.5;
		const precomputeLevel = triggerLevel(candidate, tnNow, { ratePerMin: rate, latencyP90Ms, minimalPrecomputeRatio: rMinFor(tnNow) });
		const safe = turn.stopReason === "stop" || turn.stopReason === "toolUse";
		const event = {
			type: "boundary",
			P,
			applySafe: safe,
			isApplyPoint: true,
			prechecksPassed: true,
			feasibility: tnFeasibility,
			mayCompute: !result.infeasible,
		};
		const synthetic = { ...policySettings, precomputeRatio: Math.min(0.99, precomputeLevel / tnNow) };
		const decision = evaluate(state, event, synthetic);
		state = decision.state;
		if (decision.action.type === "start-computing") {
			result.computesStarted += 1;
			result.computeStartTokens.push(effectiveTokens);
			const view = cutView(session, turn.t, charScale);
			const cutResult = selectCut(view, {
				keepRecentTokens,
				keepSlackTokens: params.keepSlackTokens,
				feasibility: tnFeasibility,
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
					result.capacityOk += cutResult.cut.tailTokens <= tnFeasibility.tailMax ? 1 : 0;
					const cls = cutResult.cut.boundaryClass;
					result.classCounts[cls] = (result.classCounts[cls] ?? 0) + 1;
					result.splitController += cutResult.cut.isSplitTurn ? 1 : 0;
				}
				// Tail and summarizer input are measured on real content lengths; the scaled
				// view only steers where the cut lands.
				const viewReal = cutView(session, turn.t, 1);
				const firstKeptIndex = viewReal.findIndex((entry) => entry.sourceEntry.id === cutResult.cut.firstKeptEntryId);
				const kept = firstKeptIndex >= 0 ? viewReal.slice(firstKeptIndex).flatMap((entry) => entry.messages) : [];
				const tailTokens = kept.reduce((sum, message) => sum + estimateTokens(message), 0);
				snapshot = {
					readyAt: turn.t + latency(Math.max(0, effectiveTokens - tailTokens)),
					cut: cutResult.cut,
					tokensAtSnapshot: effectiveTokens,
					inputTokens: Math.max(0, effectiveTokens - tailTokens) * prepTrimFactor,
				};
			} else {
				state = { ...state, phase: "infeasible-window" };
				result.computesStarted -= 1;
			}
		}
		if (decision.action.type === "propose" && snapshot) {
			const estimate = dynamicEstimate(session, turn.t, snapshot, effectiveTokens, contextWindow, params);
			result.v8bTotal += 1;
			const v8bOk = estimate !== null && estimate.total <= candidate.precomputeRatio * tnNow;
			result.v8bPass += v8bOk ? 1 : 0;
			if (v8bOk) {
				lastCommittedAt = turn.t;
				reduction = Math.max(0, effectiveTokens - estimate.total);
				result.postTokens.push(estimate.total);
				result.growth.push(Math.max(0, effectiveTokens - snapshot.tokensAtSnapshot));
				crossingHandled = true;
				snapshot = null;
				state = evaluate(state, { type: "reconcile-committed" }, policySettings).state;
			} else {
				result.computesWasted += 1;
				result.summarizerInputWasted += snapshot.inputTokens;
				result.wastedInputTokens += snapshot.inputTokens;
				if (estimate === null) result.cutsV3Invalid += 1;
				lastDiscardReason = estimate === null ? "v3-cut-invalid" : "v8b-discarded";
				state = evaluate(state, { type: "discard", reason: estimate === null ? "v3-cut-invalid" : "v8b-efficiency" }, policySettings).state;
				snapshot = null;
			}
		}
	}
	for (const compaction of pendingCompactions) {
		if (isThresholdCompaction(compaction, tnAtTurn(compaction.t))) {
			result.crossings += 1;
			settleCrossing(compaction, { t: compaction.t });
		}
	}
	if (snapshot) {
		result.computesWasted += 1;
		result.summarizerInputWasted += snapshot.inputTokens;
		result.wastedInputTokens += snapshot.inputTokens;
	}
	return result;
}

// Production re-cuts at propose time: the kept tail runs to the current turn and
// the overhead is measured against the current projection, so the compute→apply
// growth lands in the tail, not in the overhead.
export function dynamicEstimate(session, uptoTs, snapshot, ctxTokensUsage, contextWindow, params) {
	const view = cutView(session, uptoTs, 1);
	const firstKeptIndex = view.findIndex((entry) => entry.sourceEntry.id === snapshot.cut.firstKeptEntryId);
	if (firstKeptIndex < 0) return null;
	const kept = view.slice(firstKeptIndex).flatMap((entry) => entry.messages);
	const projection = view.flatMap((entry) => entry.messages);
	return estimatePost({
		summary: "x".repeat(params.summaryTokenEstimate * 4),
		keptMessages: kept,
		currentProjectionMessages: projection,
		ctxTokensUsage,
		contextWindow,
		unknownOverheadTokens: params.unknownOverheadTokens,
	});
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
		tailFloorOk: 0,
		capacityTotal: 0,
		capacityOk: 0,
		v8bTotal: 0,
		v8bPass: 0,
		splitController: 0,
		computesStarted: 0,
		computesWasted: 0,
		wastedInputTokens: 0,
		summarizerInputValid: 0,
		summarizerInputWasted: 0,
		cutsNativeEquivalent: 0,
		cutsV3Invalid: 0,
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
		totals.summarizerInputValid += r.summarizerInputValid ?? 0;
		totals.summarizerInputWasted += r.summarizerInputWasted ?? 0;
		totals.cutsV3Invalid += r.cutsV3Invalid ?? 0;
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
