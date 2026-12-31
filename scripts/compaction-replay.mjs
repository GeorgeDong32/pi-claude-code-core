#!/usr/bin/env -S tsx
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { DEFAULT_COMPACTION_CORE_SETTINGS } from "../extensions/compaction/settings.ts";
import * as core from "./compaction-replay-core.mjs";
import {
	candidateSchemes,
	cacheMissFractionOf,
	dedupCorpus,
	latencyModel,
	loadLatencyProfile,
	nativePostTokensOf,
	nativeTrimFactorOf,
	paretoFrontier,
	prepTrimFactorOf,
	recommendationFor,
	renderReport,
	resolveThresholds,
	SWEEP,
	simulateFrequency,
	simulateNativeFrequency,
	wilsonCi,
} from "./compaction-replay-economics.mjs";

export const {
	aggregate,
	contextTokensOf,
	cutView,
	dynamicEstimate,
	extractSession,
	isThresholdCompaction,
	namedCandidate,
	nativeCorpusMetrics,
	parseSessionFile,
	SCHEMES,
	sessionCharScale,
	sessionRateMetrics,
	sessionThreshold,
	summaryLatencyMs,
	triggerLevel,
	windowStartTs,
	simulateSession,
} = core;
export { candidateSchemes, dedupCorpus, latencyModel, loadLatencyProfile, nativeTrimFactorOf, paretoFrontier, recommendationFor, renderReport, resolveThresholds, simulateFrequency, simulateNativeFrequency, wilsonCi, SWEEP };

const NAMED = ["fixed-ratio", "fixed-lead-25k", "fixed-lead-50k", "fixed-lead-75k", "rate-adaptive", "lead-adaptive"];
const LARGE_WINDOW_TOKENS = 900_000;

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
	const session = { turns, compactions, messages, entryTsById: new Map(), controllerCommits: 0, modelChanges: [], metricsTn: [] };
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

function median(values) {
	const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
	return sorted.length === 0 ? null : sorted[Math.floor(sorted.length / 2)];
}

export function prepareSessions(files, options = {}) {
	const prepared = [];
	const tally = { sessionsWithThreshold: 0, sessionsWithoutThreshold: 0, sessionsExcludedControllerEra: 0, sessionsExcludedLargeWindow: 0, thresholdSources: {}, prepTrimSamples: [], nativeTrimSamples: [] };
	for (const file of files) {
		let entries;
		try {
			entries = parseSessionFile(file);
		} catch {
			continue;
		}
		const session = extractSession(entries);
		const trim = prepTrimFactorOf(session);
		if (trim !== null) tally.prepTrimSamples.push(trim);
		const nativeTrim = nativeTrimFactorOf(session);
		if (nativeTrim !== null) tally.nativeTrimSamples.push(nativeTrim);
		if (session.controllerCommits > 0) {
			tally.sessionsExcludedControllerEra += 1;
			continue;
		}
		const thresholds = resolveThresholds(session, options);
		if (thresholds === null || session.turns.length < 2) {
			tally.sessionsWithoutThreshold += 1;
			continue;
		}
		if (thresholds.tnMin >= LARGE_WINDOW_TOKENS && session.compactions.length === 0) {
			tally.sessionsExcludedLargeWindow += 1;
			continue;
		}
		tally.sessionsWithThreshold += 1;
		tally.thresholdSources[thresholds.source] = (tally.thresholdSources[thresholds.source] ?? 0) + 1;
		prepared.push({
			session,
			thresholds,
			nativePostTokens: nativePostTokensOf(session, options.keepRecentTokens + DEFAULT_COMPACTION_CORE_SETTINGS.summaryTokenEstimate + DEFAULT_COMPACTION_CORE_SETTINGS.unknownOverheadTokens),
			cacheMissFraction: cacheMissFractionOf(session),
			prepTrimFactor: prepTrimFactorOf(session),
		});
	}
	return { prepared, tally };
}

export function corpusPrices(prepared) {
	const perInput = [];
	const perCacheRead = [];
	for (const { session } of prepared) {
		for (const turn of session.turns) {
			const cost = turn.cost;
			if (!cost || !(turn.input > 0) || !Number.isFinite(cost.input)) continue;
			perInput.push(cost.input / turn.input);
			if (turn.cacheRead > 0 && Number.isFinite(cost.cacheRead)) perCacheRead.push(cost.cacheRead / turn.cacheRead);
		}
	}
	const pIn = median(perInput);
	return pIn === null ? null : { input: pIn, cacheRead: median(perCacheRead) ?? 0 };
}

function runCandidate(prepared, candidate, options) {
	const trackA = [];
	const frequency = { compactionCount: 0, nativeFallbacks: 0, postTokens: [], growth: [], deltaCycles: [], summarizerInputValid: 0, summarizerInputWasted: 0, computesStarted: 0, computesWasted: 0, v8bPass: 0, v8bTotal: 0 };
	let infeasibleSessions = 0;
	for (const item of prepared) {
		const simOptions = {
			keepRecentTokens: options.keepRecentTokens,
			contextWindow: options.contextWindow,
			latency: options.latency,
			tnAt: item.thresholds.tnAt,
			prepTrimFactor: item.prepTrimFactor ?? options.prepTrimFactor,
			latencyP90Ms: options.latencyP90Ms,
			minimalPrecomputeRatio: options.minimalPrecomputeRatio,
			params: DEFAULT_COMPACTION_CORE_SETTINGS,
			targetPostRatio: options.targetPostRatio,
		};
		const a = simulateSession(item.session, item.thresholds.tnMin, candidate, DEFAULT_COMPACTION_CORE_SETTINGS, simOptions);
		trackA.push(a);
		if (a.infeasible) infeasibleSessions += 1;
		const f = simulateFrequency(item.session, candidate, { ...simOptions, nativePostTokens: item.nativePostTokens });
		for (const key of ["compactionCount", "nativeFallbacks", "summarizerInputValid", "summarizerInputWasted", "computesStarted", "computesWasted", "v8bPass", "v8bTotal"]) frequency[key] += f[key];
		frequency.postTokens.push(...f.postTokens);
		frequency.growth.push(...f.growth);
		frequency.deltaCycles.push(...f.deltaCycles);
	}
	return { trackA, frequency, infeasibleSessions };
}

function economicsOf(run, baseline, alpha, prices) {
	const agg = aggregate(run.trackA);
	const served = run.trackA.reduce((s, r) => s + r.crossingOutcomes.precommitted + r.crossingOutcomes.fallbackSupply + r.crossingOutcomes.fallbackWait, 0);
	const schemePost = run.frequency.postTokens.reduce((s, v) => s + v, 0);
	const nativePost = baseline.postTokens.reduce((s, v) => s + v, 0);
	const extraPrefill = alpha * (schemePost - nativePost);
	const summarizerScheme = run.frequency.summarizerInputValid + run.frequency.summarizerInputWasted;
	const summarizerExtra = summarizerScheme - baseline.summarizerInput;
	const totalExtraTokens = extraPrefill + summarizerExtra;
	const usdDelta = prices
		? Object.fromEntries([0.5, 0.8, 0.9].map((d) => [d, extraPrefill * prices.input * (1 - d) + summarizerExtra * prices.input]))
		: null;
	return {
		m1: agg.m1_thresholdPrecommitRate,
		m1b: agg.m1b_takeoverRate,
		m6b: agg.m6b_savedBlockingShare,
		v8b: agg.m3b_v8bAtApplyRate,
		waste: agg.m10_wastedComputeRate,
		crossingOutcomes: agg.crossingOutcomes,
		nativeFullReasons: agg.nativeFullReasons,
		ci: { m1: wilsonCi(agg.raw.precommitted, agg.raw.crossings), m1b: wilsonCi(served, agg.raw.crossings) },
		raw: agg.raw,
		frequency: {
			compactionCount: run.frequency.compactionCount,
			compactionCountRatio: baseline.compactionCount > 0 ? run.frequency.compactionCount / baseline.compactionCount : null,
			nativeFallbacks: run.frequency.nativeFallbacks,
			postCompactionP50: median(run.frequency.postTokens),
			growthMedian: run.frequency.growth.length ? median(run.frequency.growth) : null,
			deltaCycleMedian: run.frequency.deltaCycles.length ? median(run.frequency.deltaCycles) : null,
		},
		cost: { extraUncachedPrefillTokens: extraPrefill, summarizerInputTokens: summarizerScheme, summarizerExtraTokens: summarizerExtra, totalExtraTokens, usdDelta },
	};
}

function summarizeSensitivity(prepared, candidate, options, _baseline, _alpha) {
	const out = {};
	for (const mode of ["p90", "linear"]) {
		const latency = latencyModel(options.profile, mode);
		const run = runCandidate(prepared, candidate, { ...options, latency });
		const agg = aggregate(run.trackA);
		out[mode] = { m1: agg.m1_thresholdPrecommitRate, m1b: agg.m1b_takeoverRate, m6b: agg.m6b_savedBlockingShare, waste: agg.m10_wastedComputeRate, compactionCount: run.frequency.compactionCount };
	}
	return out;
}

// Report aggregates only (INV-7): no session ids, paths or content leave this function.
export function runCorpus(files, options = {}) {
	const dedup = dedupCorpus(files, { enabled: options.dedup !== false });
	const { prepared, tally } = prepareSessions(dedup.files, options);
	const profile = options.profile ?? { samples: [] };
	const latency = latencyModel(profile, options.latencyMode ?? "p50");
	const latencyP90Ms = profile.samples.length > 0 ? latencyModel(profile, "p90")(0) : summaryLatencyMs(0.4 * 500_000) * 1.5;
	const alpha = median(prepared.map((p) => p.cacheMissFraction)) ?? 1;
	const prepTrim = median(tally.prepTrimSamples) ?? 1;
	const nativeTrim = median(tally.nativeTrimSamples) ?? prepTrim;
	const prices = corpusPrices(prepared);
	const simOptions = {
		keepRecentTokens: options.keepRecentTokens ?? 20_000,
		contextWindow: options.contextWindow,
		latency,
		latencyP90Ms,
		prepTrimFactor: prepTrim,
		params: DEFAULT_COMPACTION_CORE_SETTINGS,
	};
	const baselines = prepared.map((item) => simulateNativeFrequency(item.session, { tnAt: item.thresholds.tnAt, nativePostTokens: item.nativePostTokens, keepRecentTokens: simOptions.keepRecentTokens, prepTrimFactor: nativeTrim }));
	const nativeBaseline = {
		compactionCount: baselines.reduce((s, b) => s + b.compactionCount, 0),
		postTokens: baselines.flatMap((b) => b.postTokens),
		summarizerInput: baselines.reduce((s, b) => s + b.summarizerInput, 0),
	};
	const named = NAMED.map((name) => {
		const candidate = namedCandidate(name);
		const run = runCandidate(prepared, candidate, simOptions);
		return { id: candidate.id, label: name, feasible: run.infeasibleSessions < prepared.length, ...economicsOf(run, nativeBaseline, alpha, prices), sensitivity: profile.samples.length > 0 ? summarizeSensitivity(prepared, candidate, { ...simOptions, profile }, nativeBaseline, alpha) : null };
	});
	const grid = options.sweep
		? candidateSchemes().map((candidate) => {
				const run = runCandidate(prepared, candidate, simOptions);
				return { id: candidate.id, feasible: run.infeasibleSessions < prepared.length, ...economicsOf(run, nativeBaseline, alpha, prices) };
			})
		: [];
	const all = [...named, ...grid].map((c) => ({ ...c, x: c.cost.totalExtraTokens, y: Number.isFinite(c.m6b) ? c.m6b : 0, n: c.raw.crossings, guardrailsMet: (c.m1b ?? 0) >= 0.95 && Number.isFinite(c.m6b) && c.m6b >= 0.95 }));
	const frontier = paretoFrontier(all);
	const defaultPoint = all.find((c) => c.id === "ratio-0.60-0.75") ?? null;
	const defaultStatus = defaultPoint
		? {
				status: frontier.some((c) => c.id === defaultPoint.id) ? "on frontier" : "dominated",
				dominatedBy: all.filter((o) => o !== defaultPoint && o.feasible && o.x <= defaultPoint.x && o.y >= defaultPoint.y && (o.x < defaultPoint.x || o.y > defaultPoint.y)).map((o) => o.id),
			}
		: { status: "missing", dominatedBy: [] };
	const blockingAll = prepared.flatMap((item) => nativeCorpusMetrics(item.session, DEFAULT_COMPACTION_CORE_SETTINGS, item.thresholds.tnMin).blockingMs);
	const report = {
		corpus: {
			files: dedup.stats.filesBefore,
			filesAfterDedup: dedup.stats.filesAfter,
			dedup: dedup.stats,
			...tally,
			keepRecentTokens: simOptions.keepRecentTokens,
		},
		latency: { mode: options.latencyMode ?? "p50", samples: profile.samples.length, source: options.profile?.source ?? "linear-default" },
		economics: { cacheMissFraction: alpha, prepTrimFactor: prepTrim, nativeTrimFactor: nativeTrim, prices, nativeBaseline: { compactionCount: nativeBaseline.compactionCount, postTokens: nativeBaseline.postTokens.reduce((s, v) => s + v, 0), summarizerInputTokens: nativeBaseline.summarizerInput } },
		totals: { crossings: named[0]?.raw.crossings ?? 0, nativeBlockingMs: blockingAll.reduce((s, v) => s + v, 0) },
		named,
		grid: options.sweep ? all.slice(named.length) : undefined,
		frontier,
		defaultPoint: defaultStatus,
		recommendation: recommendationFor(frontier, all.slice(0, named.length)),
	};
	if (options.targetPostSensitivity && frontier.length > 0) {
		const top = [...frontier].sort((a, b) => a.x - b.x || b.y - a.y).slice(0, 5);
		report.targetPostSensitivity = top.map((c) => {
			const candidate = candidateSchemes().find((k) => k.id === c.id) ?? namedCandidate(NAMED.find((n) => namedCandidate(n).id === c.id) ?? "fixed-ratio");
			return {
				id: c.id,
				byTargetPost: Object.fromEntries(SWEEP.targetPost.map((tp) => {
					const run = runCandidate(prepared, candidate, { ...simOptions, targetPostRatio: tp });
					return [tp, { compactionCount: run.frequency.compactionCount, extraTokens: alpha * (run.frequency.postTokens.reduce((s, v) => s + v, 0) - nativeBaseline.postTokens.reduce((s, v) => s + v, 0)) + (run.frequency.summarizerInputValid + run.frequency.summarizerInputWasted - nativeBaseline.summarizerInput) }];
				})),
			};
		});
	}
	return report;
}

function parseNumberFlag(args, name) {
	const index = args.indexOf(name);
	if (index < 0) return undefined;
	const value = Number(args[index + 1]);
	return Number.isFinite(value) ? value : undefined;
}

function parsePathFlag(args, name) {
	const index = args.indexOf(name);
	return index < 0 ? undefined : args[index + 1];
}

function main() {
	const args = process.argv.slice(2);
	const flags = ["--tn", "--keep-recent", "--window", "--latency-profile", "--model-windows"];
	const paths = args.filter((a, i) => !a.startsWith("--") && !flags.includes(args[i - 1]));
	if (args.includes("--self-check")) {
		const ok = selfCheck();
		console.log(args.includes("--json") ? JSON.stringify({ selfCheck: ok }) : `self-check: ${ok ? "PASS" : "FAIL"}`);
		process.exit(ok ? 0 : 1);
	}
	if (paths.length === 0) {
		console.error("usage: tsx scripts/compaction-replay.mjs <corpus-dir|file>... [--self-check] [--json] [--sweep] [--tn N] [--keep-recent N] [--window N] [--latency-profile metrics.json] [--model-windows windows.json] [--no-dedup] [--target-post-sensitivity]");
		process.exit(2);
	}
	const files = [];
	for (const path of paths) collectJsonl(path, files);
	const windowsPath = parsePathFlag(args, "--model-windows");
	const profilePath = parsePathFlag(args, "--latency-profile");
	const report = runCorpus(files, {
		forcedTn: parseNumberFlag(args, "--tn"),
		keepRecentTokens: parseNumberFlag(args, "--keep-recent"),
		contextWindow: parseNumberFlag(args, "--window"),
		windows: windowsPath ? JSON.parse(readFileSync(windowsPath, "utf-8")) : undefined,
		profile: loadLatencyProfile(profilePath),
		dedup: !args.includes("--no-dedup"),
		sweep: args.includes("--sweep"),
		targetPostSensitivity: args.includes("--target-post-sensitivity"),
	});
	if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
	else console.log(renderReport(report));
}

if (import.meta.url === `file://${process.argv[1]}`) {
	main();
}
