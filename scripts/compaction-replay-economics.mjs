import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { estimateTokens } from "@earendil-works/pi-coding-agent";
import { selectCut } from "../extensions/compaction/cutpoint.ts";
import { estimatePost, evaluate, initialState, jointFeasibility } from "../extensions/compaction/policy.ts";
import { DEFAULT_COMPACTION_CORE_SETTINGS } from "../extensions/compaction/settings.ts";
import { BURST_FLOOR_TOKENS, cutView, dynamicEstimate, minimalPrecomputeRatio, sessionThreshold, summaryLatencyMs, triggerLevel } from "./compaction-replay-core.mjs";

export const GUARDRAILS = { m1b: 0.95, m6b: 0.95 };
export const RECOMMENDATION = { minM6bGain: 0.03, minCostSaving: 0.15, minCrossings: 20 };
export const SWEEP = {
	precompute: [0.5, 0.55, 0.58, 0.62, 0.65, 0.68, 0.72, 0.75],
	apply: [0.65, 0.68, 0.7, 0.72, 0.75, 0.78, 0.8, 0.82, 0.85],
	leads: [25_000, 40_000, 50_000, 75_000],
	minWindow: 0.05,
	targetPost: [0.35, 0.4, 0.45, 0.5],
};

export function sessionHeaderId(bytes) {
	const first = bytes.subarray(0, 4096).toString("utf-8").split("\n")[0] ?? "";
	try {
		const header = JSON.parse(first.trim());
		return header.type === "session" && typeof header.id === "string" ? header.id : null;
	} catch {
		return null;
	}
}

// Same session id on two machines: the synced copy is a line prefix of the newer
// one (possibly torn at the last line); anything else is a fork and both are dropped.
function isLinePrefix(shorter, longer) {
	const complete = shorter.lastIndexOf(0x0a);
	if (complete < 0) return false;
	return longer.subarray(0, complete + 1).equals(shorter.subarray(0, complete + 1));
}

export function dedupCorpus(files, { enabled = true } = {}) {
	const stats = { enabled, filesBefore: files.length, filesAfter: files.length, exactDuplicatesCollapsed: 0, prefixSnapshotsCollapsed: 0, forksResolvedToLongest: 0 };
	if (!enabled) return { files, stats };
	const seenContent = new Set();
	const bySession = new Map();
	const headerless = [];
	for (const file of files) {
		const bytes = readFileSync(file);
		const key = sessionHeaderId(bytes);
		if (key === null) {
			headerless.push(file);
			continue;
		}
		const contentKey = `${key}:${createHash("sha256").update(bytes).digest("hex")}`;
		if (seenContent.has(contentKey)) {
			stats.exactDuplicatesCollapsed += 1;
			continue;
		}
		seenContent.add(contentKey);
		bySession.set(key, [...(bySession.get(key) ?? []), { file, bytes }]);
	}
	const kept = [...headerless];
	for (const group of bySession.values()) {
		if (group.length === 1) {
			kept.push(group[0].file);
			continue;
		}
		const sorted = [...group].sort((a, b) => a.bytes.length - b.bytes.length);
		const chain = sorted.every((entry, i) => i === 0 || isLinePrefix(sorted[i - 1].bytes, entry.bytes));
		// A fork (same session continued from another cwd) keeps its longest branch: the
		// other branches are shorter alternative continuations of the same prefix.
		kept.push(sorted.at(-1).file);
		if (chain) stats.prefixSnapshotsCollapsed += sorted.length - 1;
		else stats.forksResolvedToLongest += sorted.length - 1;
	}
	stats.filesAfter = kept.length;
	return { files: kept, stats };
}

export function resolveThresholds(session, options = {}) {
	if (options.forcedTn !== undefined && options.forcedTn !== null) {
		return { tnAt: () => options.forcedTn, source: "cli", tnMin: options.forcedTn, tnMax: options.forcedTn };
	}
	if (session.metricsTn.length > 0) {
		const rows = [...session.metricsTn].sort((a, b) => a.t - b.t);
		return { tnAt: (t) => (rows.findLast((row) => row.t <= t) ?? rows[0]).tn, source: "metrics", tnMin: Math.min(...rows.map((r) => r.tn)), tnMax: Math.max(...rows.map((r) => r.tn)) };
	}
	const windows = options.windows?.models ?? {};
	if (Object.keys(windows).length > 0 && session.modelChanges.length > 0) {
		const defaultReserve = options.windows?.defaultReserveTokens ?? 16_384;
		const changes = session.modelChanges.map((mc) => {
			const entry = windows[`${mc.provider}/${mc.model}`];
			return { t: mc.t, tn: entry ? entry.contextWindow - (entry.reserveTokens ?? defaultReserve) : null };
		});
		if (changes.every((c) => c.tn !== null && c.tn > 0)) {
			return { tnAt: (t) => (changes.findLast((c) => c.t <= t) ?? changes[0]).tn, source: "windows", tnMin: Math.min(...changes.map((c) => c.tn)), tnMax: Math.max(...changes.map((c) => c.tn)) };
		}
	}
	const inferred = sessionThreshold(session);
	if (inferred === null) return null;
	return { tnAt: () => inferred, source: "native-upper-cluster", tnMin: inferred, tnMax: inferred };
}

export function candidateSchemes(sweep = SWEEP, params = DEFAULT_COMPACTION_CORE_SETTINGS) {
	const out = [];
	for (const pre of sweep.precompute) {
		for (const apply of sweep.apply) {
			if (apply - pre < sweep.minWindow) continue;
			out.push({ id: `ratio-${pre.toFixed(2)}-${apply.toFixed(2)}`, kind: "ratio", precomputeRatio: pre, applyRatio: apply });
		}
	}
	for (const lead of sweep.leads) {
		for (const apply of [0.75, 0.8, 0.85]) {
			out.push({ id: `lead-${Math.round(lead / 1000)}k-${apply.toFixed(2)}`, kind: "lead", leadTokens: lead, precomputeRatio: params.precomputeRatio, applyRatio: apply });
		}
	}
	for (const apply of [0.75, 0.8, 0.85]) {
		out.push({ id: `adaptive-${apply.toFixed(2)}`, kind: "adaptive", precomputeRatio: params.precomputeRatio, applyRatio: apply });
		out.push({ id: `adaptive-tn-${apply.toFixed(2)}`, kind: "adaptive-tn", precomputeRatio: params.precomputeRatio, applyRatio: apply });
	}
	return out;
}

export function latencyModel(profile, mode) {
	const samples = profile?.samples ?? [];
	if (mode === "linear" || samples.length === 0) return (tokens) => summaryLatencyMs(tokens);
	if (mode === "ols") {
		const n = samples.length;
		const sx = samples.reduce((s, p) => s + p.inputTokens, 0);
		const sy = samples.reduce((s, p) => s + p.elapsedMs, 0);
		const sxx = samples.reduce((s, p) => s + p.inputTokens * p.inputTokens, 0);
		const sxy = samples.reduce((s, p) => s + p.inputTokens * p.elapsedMs, 0);
		const slope = (n * sxy - sx * sy) / Math.max(1, n * sxx - sx * sx);
		const intercept = (sy - slope * sx) / n;
		return (tokens) => Math.max(15_000, intercept + slope * tokens);
	}
	const q = mode === "p90" ? 0.9 : 0.5;
	const sorted = [...samples].sort((a, b) => a.elapsedMs - b.elapsedMs);
	const constant = sorted[Math.min(sorted.length - 1, Math.round(q * (sorted.length - 1)))].elapsedMs;
	return () => constant;
}

export function loadLatencyProfile(path) {
	if (!path) return { samples: [], source: "linear-default" };
	const parsed = JSON.parse(readFileSync(path, "utf-8"));
	const samples = (parsed.computeMsSamples ?? parsed.samples ?? [])
		.filter((s) => Number.isFinite(s.inputTokens) && Number.isFinite(s.elapsedMs))
		.map((s) => ({ inputTokens: s.inputTokens, elapsedMs: s.elapsedMs }));
	return { samples, source: path };
}

export function wilsonCi(k, n, z = 1.959964) {
	if (n === 0) return null;
	const p = k / n;
	const denom = 1 + (z * z) / n;
	const center = (p + (z * z) / (2 * n)) / denom;
	const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
	return [Math.max(0, center - half), Math.min(1, center + half)];
}

export function paretoFrontier(candidates) {
	const seen = new Set();
	const eligible = candidates.filter((c) => {
		if (!c.feasible || !c.guardrailsMet || seen.has(c.id)) return false;
		seen.add(c.id);
		return true;
	});
	return eligible.filter((c) => !eligible.some((o) => o !== c && o.x <= c.x && o.y >= c.y && (o.x < c.x || o.y > c.y)));
}

export function recommendationFor(frontier, named, thresholds = RECOMMENDATION) {
	const baseline = named.find((c) => c.id === "ratio-0.60-0.75") ?? named[0];
	if (!baseline || frontier.length === 0) return null;
	const best = [...frontier].sort((a, b) => a.x - b.x || b.y - a.y)[0];
	const m6bGain = (Number.isFinite(best.y) ? best.y : 0) - (Number.isFinite(baseline.y) ? baseline.y : 0);
	const costSaving = baseline.x > 0 ? (baseline.x - best.x) / baseline.x : 0;
	const label = best.n < thresholds.minCrossings || (m6bGain < thresholds.minM6bGain && costSaving < thresholds.minCostSaving) ? "directional-candidate" : "recommend";
	return { id: best.id, m6bGain, costSaving, label, baseline: baseline.id };
}

export function nativePostTokensOf(session, fallback) {
	const posts = [];
	for (const compaction of session.compactions) {
		if (compaction.fromHook) continue;
		const after = session.turns.find((t) => t.t > compaction.t);
		if (after) posts.push(after.tokens);
	}
	if (posts.length === 0) return fallback;
	posts.sort((a, b) => a - b);
	return posts[Math.floor(posts.length / 2)];
}

export function cacheMissFractionOf(session) {
	const ratios = [];
	for (const compaction of session.compactions) {
		if (compaction.fromHook) continue;
		const after = session.turns.find((t) => t.t > compaction.t);
		if (!after || !Number.isFinite(after.input) || !Number.isFinite(after.cacheRead)) continue;
		const total = after.input + after.cacheRead;
		if (total > 0) ratios.push(after.input / total);
	}
	if (ratios.length === 0) return null;
	ratios.sort((a, b) => a - b);
	return ratios[Math.floor(ratios.length / 2)];
}

// Native compaction serializes through the same pi path (tool results truncated
// per call), so its input is also a fraction of the region: measured on native
// compaction entries that carry usage; null when the corpus has none.
export function nativeTrimFactorOf(session, keepRecentTokens = 20_000) {
	const ratios = [];
	for (const compaction of session.compactions) {
		if (compaction.fromHook || !compaction.tokensBefore || compaction.tokensBefore < 50_000) continue;
		if (!Number.isFinite(compaction.summarizerInputTokens) || compaction.summarizerInputTokens <= 0) continue;
		ratios.push(compaction.summarizerInputTokens / Math.max(1, compaction.tokensBefore - keepRecentTokens));
	}
	if (ratios.length === 0) return null;
	ratios.sort((a, b) => a - b);
	return Math.min(1, ratios[Math.floor(ratios.length / 2)]);
}

// The controller's summarizer sees the prepared region (tool output trimmed), so its
// input is a fraction of the context minus the tail. Measured where a controller commit
// is followed by its own usage entry; 1.0 (no trim) when the corpus has none.
export function prepTrimFactorOf(session, keepRecentTokens = 20_000) {
	const ratios = [];
	for (const usage of session.summarizerUsage) {
		if (usage.input < 10_000) continue;
		const start = session.metricsComputeStart.filter((c) => c.t <= usage.t && usage.t - c.t < 30 * 60_000).at(-1);
		if (!start) continue;
		ratios.push(usage.input / Math.max(1, start.tokens - keepRecentTokens));
	}
	if (ratios.length === 0) return null;
	ratios.sort((a, b) => a - b);
	return Math.min(1, ratios[Math.floor(ratios.length / 2)]);
}

// Track B — the synthetic trajectory the real history would have followed under
// the candidate: deltas are the real ones, compactions reset the counter to the
// candidate's own post size, so the count of compactions over a session is comparable.
export function simulateFrequency(session, candidate, options) {
	const { tnAt, latency, params, keepRecentTokens = 20_000, nativePostTokens, prepTrimFactor = 1, contextWindow, targetPostRatio = params.targetPostRatio } = options;
	const result = { compactionCount: 0, nativeFallbacks: 0, postTokens: [], growth: [], deltaCycles: [], summarizerInputValid: 0, summarizerInputWasted: 0, computesStarted: 0, computesWasted: 0, v8bPass: 0, v8bTotal: 0, infeasible: false };
	if (session.turns.length < 2) return result;
	const policySettings = {
		precomputeRatio: candidate.precomputeRatio,
		applyRatio: candidate.applyRatio,
		refusedCooldownTurns: params.refusedCooldownTurns,
		degradeAfterRefusals: params.degradeAfterRefusals,
		minPrecomputeGapTurns: params.minPrecomputeGapTurns,
	};
	const feasibilityCache = new Map();
	const rMinCache = new Map();
	let state = initialState();
	let snapshot = null;
	let sim = session.turns[0].tokens;
	let reduction = 0;
	let turnIdx = 0;
	for (const turn of session.turns) {
		if (turnIdx > 0) sim += turn.increment ?? 0;
		turnIdx += 1;
		const tn = tnAt(turn.t);
		let feasibility = feasibilityCache.get(tn);
		if (!feasibility) {
			feasibility = jointFeasibility({ tn, keepRecentTokens, summaryTokenEstimate: params.summaryTokenEstimate, precomputeRatio: candidate.precomputeRatio, applyRatio: candidate.applyRatio, targetPostRatio });
			feasibilityCache.set(tn, feasibility);
		}
		result.infeasible ||= !feasibility.feasible;
		if (snapshot && state.phase === "computing" && turn.t >= snapshot.readyAt) {
			state = evaluate(state, { type: "compute-ok" }, policySettings).state;
		}
		const effective = Math.max(1, sim - reduction);
		let committedThisTurn = false;
		if (feasibility.feasible) {
			let rMin = rMinCache.get(tn);
			if (rMin === undefined) {
				rMin = minimalPrecomputeRatio(tn, candidate.applyRatio, params, keepRecentTokens);
				rMinCache.set(tn, rMin);
			}
			const recent = session.turns.slice(Math.max(0, turnIdx - 11), turnIdx);
			const rate = ratePerMinute(recent);
			const level = triggerLevel(candidate, tn, { ratePerMin: rate, latencyP90Ms: options.latencyP90Ms, minimalPrecomputeRatio: rMin });
			const event = { type: "boundary", P: effective / tn, applySafe: turn.stopReason === "stop" || turn.stopReason === "toolUse", isApplyPoint: true, prechecksPassed: true, feasibility, mayCompute: true };
			const decision = evaluate(state, event, { ...policySettings, precomputeRatio: Math.min(0.99, level / tn) });
			state = decision.state;
			if (decision.action.type === "start-computing") {
				const started = startCompute(session, turn.t, effective, latency, keepRecentTokens, params, feasibility, prepTrimFactor);
				if (started) {
					result.computesStarted += 1;
					snapshot = { ...started, simAtCompute: effective };
				} else {
					state = { ...state, phase: "infeasible-window" };
				}
			} else if (decision.action.type === "propose" && snapshot) {
				const estimate = dynamicEstimate(session, turn.t, snapshot, effective, contextWindow ?? tn + 16_384, params);
				result.v8bTotal += 1;
				if (estimate !== null && estimate.total <= candidate.precomputeRatio * tn) {
					result.v8bPass += 1;
					committedThisTurn = true;
					result.compactionCount += 1;
					result.postTokens.push(estimate.total);
					result.growth.push(Math.max(0, effective - snapshot.simAtCompute));
					result.deltaCycles.push(effective - estimate.total);
					result.summarizerInputValid += snapshot.inputTokens;
					reduction = Math.max(0, sim - estimate.total);
					snapshot = null;
					state = evaluate(state, { type: "reconcile-committed" }, policySettings).state;
				} else {
					result.computesWasted += 1;
					result.summarizerInputWasted += snapshot.inputTokens;
					state = evaluate(state, { type: "discard", reason: estimate === null ? "v3-cut-invalid" : "v8b-efficiency" }, policySettings).state;
					snapshot = null;
				}
			}
		}
		if (!committedThisTurn && effective >= tn) {
			result.nativeFallbacks += 1;
			result.compactionCount += 1;
			result.postTokens.push(nativePostTokens);
			result.deltaCycles.push(tn - nativePostTokens);
			if (snapshot) {
				result.computesWasted += 1;
				result.summarizerInputWasted += snapshot.inputTokens;
			}
			snapshot = null;
			state = initialState();
			reduction = Math.max(0, sim - nativePostTokens);
		}
	}
	return result;
}

export function simulateNativeFrequency(session, options) {
	const result = { compactionCount: 0, postTokens: [], summarizerInput: 0 };
	if (session.turns.length < 2) return result;
	let sim = session.turns[0].tokens;
	let idx = 0;
	for (const turn of session.turns) {
		if (idx > 0) sim += turn.increment ?? 0;
		idx += 1;
		const tn = options.tnAt(turn.t);
		if (sim >= tn) {
			result.compactionCount += 1;
			result.postTokens.push(options.nativePostTokens);
			result.summarizerInput += Math.max(0, tn - (options.keepRecentTokens ?? 20_000)) * (options.prepTrimFactor ?? 1);
			sim = options.nativePostTokens + (sim - tn);
		}
	}
	return result;
}

export function startCompute(session, uptoTs, tokens, latency, keepRecentTokens, params, feasibility, prepTrimFactor) {
	const view = cutView(session, uptoTs, 1);
	const cutResult = selectCut(view, {
		keepRecentTokens,
		keepSlackTokens: params.keepSlackTokens,
		feasibility,
		weights: params.weights,
		lambda: params.lambda,
		idleGapMs: params.idleGapMs,
		signals: [],
	});
	if (cutResult.status === "infeasible") return null;
	const firstKeptIndex = view.findIndex((entry) => entry.sourceEntry.id === cutResult.cut.firstKeptEntryId);
	const kept = firstKeptIndex >= 0 ? view.slice(firstKeptIndex).flatMap((entry) => entry.messages) : [];
	const tailTokens = kept.reduce((sum, message) => sum + estimateTokens(message), 0);
	const inputTokens = Math.max(0, tokens - tailTokens) * prepTrimFactor;
	return { readyAt: uptoTs + latency(tokens - tailTokens), cut: cutResult.cut, inputTokens };
}

function ratePerMinute(turns) {
	if (turns.length < 2) return 0;
	const minutes = (turns.at(-1).t - turns[0].t) / 60_000;
	return minutes > 0 ? Math.max(0, (turns.at(-1).tokens - turns[0].tokens) / minutes) : 0;
}


export function renderReport(report) {
	const pct = (v) => (v === null || v === undefined ? "n/a" : `${(v * 100).toFixed(1)}%`);
	const num = (v) => (v === null || v === undefined ? "n/a" : Math.round(v).toLocaleString("en-US"));
	const lines = [];
	lines.push(`corpus: ${report.corpus.files} files → ${report.corpus.filesAfterDedup} after dedup (exact ${report.corpus.dedup.exactDuplicatesCollapsed}, prefix ${report.corpus.dedup.prefixSnapshotsCollapsed}, forks→longest ${report.corpus.dedup.forksResolvedToLongest})`);
	lines.push(`sessions: ${report.corpus.sessionsWithThreshold} simulated · ${report.corpus.sessionsWithoutThreshold} without threshold · ${report.corpus.sessionsExcludedControllerEra} controller-era · ${report.corpus.sessionsExcludedLargeWindow} large-window`);
	lines.push(`threshold sources: ${JSON.stringify(report.corpus.thresholdSources)} · keep=${num(report.corpus.keepRecentTokens)} · latency=${report.latency.mode} (${report.latency.samples} samples, ${report.latency.source})`);
	lines.push(`crossings: ${report.totals.crossings} · native blocking ${num(report.totals.nativeBlockingMs)} ms · α=${report.economics.cacheMissFraction?.toFixed(2)} · prepTrim=${report.economics.prepTrimFactor?.toFixed(2)}/native ${report.economics.nativeTrimFactor?.toFixed(2)} · native baseline: ${report.economics.nativeBaseline.compactionCount} compactions, post Σ ${num(report.economics.nativeBaseline.postTokens)}, summarizer Σ ${num(report.economics.nativeBaseline.summarizerInputTokens)}`);
	lines.push("");
	lines.push("scheme                      M1       M1b      M6b      V8b   waste   comps   post p50  growth   Δcycle   extra tokens   usd");
	for (const c of report.named) {
		const ci = c.ci?.m1b ? `±${((c.ci.m1b[1] - c.ci.m1b[0]) / 2 * 100).toFixed(1)}%` : "";
		lines.push(`${c.id.padEnd(26)} ${pct(c.m1).padStart(8)} ${pct(c.m1b).padStart(8)}${ci.padStart(7)} ${pct(c.m6b).padStart(9)} ${pct(c.v8b).padStart(6)} ${pct(c.waste).padStart(7)} ${String(c.frequency.compactionCount).padStart(5)} (${pct(c.frequency.compactionCountRatio).trim()}) ${num(c.frequency.postCompactionP50).padStart(9)} ${num(c.frequency.growthMedian).padStart(8)} ${num(c.frequency.deltaCycleMedian).padStart(9)} ${num(c.cost.totalExtraTokens).padStart(13)} ${c.cost.usdDelta === null ? "n/a" : c.cost.usdDelta["0.8"].toFixed(2)}`);
		if (c.sensitivity) {
			for (const [mode, s] of Object.entries(c.sensitivity)) lines.push(`   ↳ ${mode.padEnd(5)} M1 ${pct(s.m1)}  M1b ${pct(s.m1b)}  M6b ${pct(s.m6b)}  waste ${pct(s.waste)}  comps ${s.compactionCount}`);
		}
	}
	lines.push("");
	lines.push(`default point ratio-0.60-0.75: ${report.defaultPoint.status}` + (report.defaultPoint.dominatedBy.length ? ` (dominated by ${report.defaultPoint.dominatedBy.slice(0, 6).join(", ")}${report.defaultPoint.dominatedBy.length > 6 ? "…" : ""})` : ""));
	if (report.recommendation) {
		const r = report.recommendation;
		lines.push(`recommendation: ${r.label} → ${r.id}  (m6b ${(r.m6bGain * 100).toFixed(1)} pts vs ${r.baseline}; extra-token change ${(r.costSaving * 100).toFixed(1)}%)`);
	} else {
		lines.push("recommendation: none (no candidate passes the guardrails m1b ≥ 0.95, m6b ≥ 0.95)");
	}
	lines.push("");
	lines.push(`frontier (${report.frontier.length} points; x = extra tokens vs native, y = saved blocking share):`);
	for (const p of report.frontier) lines.push(`  ${p.id.padEnd(26)} x=${num(p.x).padStart(10)}  y=${pct(p.y)}  m1b=${pct(p.m1b)}  waste=${pct(p.waste)}  comps=${p.frequency.compactionCount}  n=${p.n}`);
	if (report.targetPostSensitivity) {
		lines.push("");
		lines.push("targetPost sensitivity (top-5 frontier):");
		for (const row of report.targetPostSensitivity) lines.push(`  ${row.id.padEnd(26)} ${Object.entries(row.byTargetPost).map(([tp, v]) => `tp${tp}: comps ${v.compactionCount}, extra ${num(v.extraTokens)}`).join("  ")}`);
	}
	return lines.join("\n");
}
