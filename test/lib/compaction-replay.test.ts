import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
	aggregate,
	contextTokensOf,
	cutView,
	dedupCorpus,
	extractSession,
	isThresholdCompaction,
	namedCandidate,
	parseSessionFile,
	prepareSessions,
	resolveThresholds,
	selfCheck,
	sessionThreshold,
	simulateFrequency,
	simulateNativeFrequency,
	simulateSession,
	nativeTrimFactorOf,
	SCHEMES,
	summaryLatencyMs,
	triggerLevel,
	windowStartTs,
} from "../../scripts/compaction-replay.mjs";
import { DEFAULT_COMPACTION_CORE_SETTINGS } from "../../extensions/compaction/settings.ts";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const fixtures = join(__dirname, "..", "fixtures", "compaction", "synthetic");

function loadFixture(name: string) {
	return extractSession(parseSessionFile(join(fixtures, name)));
}

describe("replay pipeline on synthetic fixtures", () => {
	it("extracts turns, compactions and threshold from session-a", () => {
		const session = loadFixture("session-a.jsonl");
		expect(session.turns.length).toBeGreaterThan(50);
		expect(session.compactions).toHaveLength(1);
		expect(session.compactions[0].tokensBefore).toBe(250_000);
		expect(sessionThreshold(session)).toBe(250_000);
		expect(session.turns[0].tokens).toBeGreaterThan(0);
	});

	it("contextTokensOf prefers totalTokens and falls back to components", () => {
		expect(contextTokensOf({ totalTokens: 42, input: 1, output: 2 })).toBe(42);
		expect(contextTokensOf({ input: 10, output: 5, cacheRead: 1, cacheWrite: 1 })).toBe(17);
		expect(contextTokensOf(undefined)).toBeNull();
		expect(contextTokensOf({})).toBeNull();
	});

	it("summaryLatencyMs matches the spec model (10s + 0.5ms/input token)", () => {
		expect(summaryLatencyMs(0)).toBe(10_000);
		expect(summaryLatencyMs(100_000)).toBe(60_000);
	});

	it("simulateSession counts the crossing and a precommit under fixed-ratio", () => {
		const session = loadFixture("session-a.jsonl");
		const result = simulateSession(session, 250_000, "fixed-ratio");
		expect(result.crossings).toBe(1);
		expect(result.computesStarted).toBeGreaterThanOrEqual(1);
		const agg = aggregate([result]);
		expect(agg.m1_thresholdPrecommitRate).toBeGreaterThanOrEqual(0);
		expect(agg.m1_thresholdPrecommitRate).toBeLessThanOrEqual(1);
		expect(agg.m3_tailFloorRate).toBe(1);
	});

	it("burst session-b: idle gaps + toolUse turns still produce legal simulations", () => {
		const session = loadFixture("session-b.jsonl");
		const result = simulateSession(session, 160_000, "fixed-ratio");
		expect(result.crossings).toBe(1);
		expect(result.computesStarted).toBeGreaterThanOrEqual(1);
	});

	it("every registered scheme reports M1/M3b/M10 (O1/O2 comparison surface)", () => {
		const session = loadFixture("session-a.jsonl");
		for (const scheme of Object.keys(SCHEMES)) {
			const agg = aggregate([simulateSession(session, 250_000, scheme)]);
			expect(agg).toHaveProperty("m1_thresholdPrecommitRate");
			expect(agg).toHaveProperty("m3b_capacityRate");
			expect(agg).toHaveProperty("m10_wastedComputeRate");
		}
	});

	it("aggregate sums waste and class counts across sessions", () => {
		const a = simulateSession(loadFixture("session-a.jsonl"), 250_000, "fixed-ratio");
		const b = simulateSession(loadFixture("session-b.jsonl"), 160_000, "fixed-ratio");
		const agg = aggregate([a, b]);
		expect(agg.raw.crossings).toBe(a.crossings + b.crossings);
		expect(agg.raw.computesStarted).toBe(a.computesStarted + b.computesStarted);
		expect(agg.raw.wastedInputTokens).toBe(a.wastedInputTokens + b.wastedInputTokens);
	});

	it("self-check passes (the --self-check entry point)", () => {
		expect(selfCheck()).toBe(true);
	});

	it("INV-7: the replay sources emit no per-session identifiers", () => {
		for (const name of ["compaction-replay.mjs", "compaction-replay-core.mjs", "compaction-replay-economics.mjs"]) {
			const source = readFileSync(join(__dirname, "..", "..", "scripts", name), "utf-8");
			expect(source, name).not.toMatch(/files:\s*\[.*file/);
			expect(source, name).not.toMatch(/sessionId|session_id/);
		}
		const entry = readFileSync(join(__dirname, "..", "..", "scripts", "compaction-replay.mjs"), "utf-8");
		expect(entry).toContain("aggregates only");
	});
});

describe("replay fidelity (2026-12-06 fixes)", () => {
	const tn = 500_000;

	it("rate-adaptive starts a slow session no earlier than a fast one, never below the feasible floor", () => {
		const candidate = namedCandidate("rate-adaptive");
		const applyLine = candidate.applyRatio * tn;
		const rMin = 0.36;
		const slow = triggerLevel(candidate, tn, { ratePerMin: 1_000, latencyP90Ms: 110_000, minimalPrecomputeRatio: rMin });
		const fast = triggerLevel(candidate, tn, { ratePerMin: 200_000, latencyP90Ms: 110_000, minimalPrecomputeRatio: rMin });
		expect(fast).toBeGreaterThanOrEqual(rMin * tn);
		expect(slow).toBeGreaterThanOrEqual(fast);
		expect(slow).toBeLessThanOrEqual(applyLine - 15_000);
		expect(slow).toBeGreaterThan(0);
	});

	it("a second evaluation never sees history the previous compaction already summarized", () => {
		const t0 = Date.parse("2026-11-01T10:00:00Z");
		const minute = 60_000;
		const messages = [0, 1, 2, 3, 4, 5].map((i) => ({ role: i % 2 === 0 ? "user" : "assistant", text: "x".repeat(400), toolCalls: [], output: "", textChars: 400, ts: t0 + i * minute, entryId: `m${i}`, stopReason: "stop" }));
		const entryTsById = new Map(messages.map((m) => [m.entryId, m.ts]));
		const session = { turns: [], messages, entryTsById, compactions: [{ t: t0 + 3.5 * minute, tokensBefore: 250_000, summaryChars: 100, fromHook: false, firstKeptEntryId: "m3", blockedMsProxy: null }] };
		expect(windowStartTs(session, t0 + 6 * minute)).toBe(t0 + 3 * minute);
		expect(cutView(session, t0 + 6 * minute, 1).map((entry: { sourceEntry: { id: string } }) => entry.sourceEntry.id)).toEqual(["m3", "m4", "m5"]);
		expect(windowStartTs(session, t0 + 2 * minute)).toBeNull();
	});

	it("controller drafts and manual compactions do not shape the inferred threshold or count as crossings", () => {
		const compactions = [
			{ t: 1, tokensBefore: 375_372, summaryChars: 10, fromHook: true, firstKeptEntryId: null, blockedMsProxy: null },
			{ t: 2, tokensBefore: 122_572, summaryChars: 10, fromHook: false, firstKeptEntryId: null, blockedMsProxy: null },
			{ t: 3, tokensBefore: 500_480, summaryChars: 10, fromHook: false, firstKeptEntryId: null, blockedMsProxy: null },
			{ t: 4, tokensBefore: 502_058, summaryChars: 10, fromHook: false, firstKeptEntryId: null, blockedMsProxy: null },
		];
		const session = { turns: [], compactions, messages: [], entryTsById: new Map(), controllerCommits: 1 };
		const inferred = sessionThreshold(session);
		expect(inferred).toBe(502_058);
		expect(isThresholdCompaction(compactions[0]!, inferred)).toBe(false);
		expect(isThresholdCompaction(compactions[1]!, inferred)).toBe(false);
		expect(isThresholdCompaction(compactions[2]!, inferred)).toBe(true);
	});

	const crossingFixture = (turnTimes: number[]) => {
		const t0 = Date.parse("2026-11-01T10:00:00Z");
		const tokensAt = [225_000, 230_000, 240_000, 250_000];
		const turns = turnTimes.map((offset, i) => ({ t: t0 + offset, tokens: tokensAt[i]!, stopReason: "stop", increment: i === 0 ? tokensAt[i]! : tokensAt[i]! - tokensAt[i - 1]! }));
		const last = turns[turns.length - 1]!;
		const compactions = [{ t: last.t, tokensBefore: 250_000, summaryChars: 4_000, fromHook: false, firstKeptEntryId: null, blockedMsProxy: 90_000 }];
		const messages = turns.map((turn, i) => ({ role: i % 2 === 0 ? "user" : "assistant", text: "x".repeat(4_000), toolCalls: [], output: "", textChars: 4_000, ts: turn.t, entryId: `m${i}`, stopReason: "stop" }));
		return { turns, compactions, messages, entryTsById: new Map(), controllerCommits: 0 };
	};

	it("a draft still computing at the crossing is served by wait-for-ready: the wait is the only blocking left", () => {
		const result = simulateSession(crossingFixture([0, 30_000, 40_000]), 250_000, "fixed-lead-25k");
		expect(result.crossings).toBe(1);
		expect(result.crossingOutcomes).toEqual({ precommitted: 0, fallbackSupply: 0, fallbackWait: 1, nativeFull: 0 });
		const readyAt = 10_000 + 0.5 * (225_000 - 1_000);
		expect(result.savedBlockingMs).toBe(90_000 - (readyAt - 40_000));
		expect(result.savedBlockingMs).toBeGreaterThanOrEqual(0);
		expect(result.computesWasted).toBe(0);
	});

	it("a draft that becomes ready on the crossing turn itself is supplied with no blocking", () => {
		const readyAt = 10_000 + 0.5 * (225_000 - 1_000);
		const result = simulateSession(crossingFixture([0, 30_000, 60_000, readyAt]), 250_000, "fixed-lead-25k");
		expect(result.crossings).toBe(1);
		expect(result.crossingOutcomes.fallbackSupply).toBe(1);
		expect(result.savedBlockingMs).toBe(90_000);
		expect(result.computesWasted).toBe(0);
	});
});

describe("phase 2 economics (W2-1…W2-3)", () => {
	const tn = 500_000;
	const t0 = Date.parse("2026-11-01T10:00:00Z");
	const header = (id: string) => `${JSON.stringify({ type: "session", version: 3, id, timestamp: "2026-11-01T10:00:00.000Z", cwd: "/tmp/x" })}\n`;
	const msg = (i: number) => `${JSON.stringify({ type: "message", id: `e${i}`, timestamp: new Date(t0 + i * 1000).toISOString(), message: { role: "user", content: [{ type: "text", text: "x".repeat(400) }] } })}\n`;

	it("R2-01 dedup folds exact copies and synced prefixes, and drops forks", () => {
		const dir = mkdtempSync(join(tmpdir(), "replay-dedup-"));
		try {
			const full = header("s1") + [1, 2, 3, 4].map(msg).join("");
			const torn = header("s1") + [1, 2, 3].map(msg).join("") + '{"type":"message","id":"e4","times';
			writeFileSync(join(dir, "a.jsonl"), full);
			writeFileSync(join(dir, "b.jsonl"), full);
			writeFileSync(join(dir, "c.jsonl"), torn);
			writeFileSync(join(dir, "d.jsonl"), header("s2") + [1, 2].map(msg).join(""));
			writeFileSync(join(dir, "e.jsonl"), header("s2") + [1, 9].map(msg).join(""));
			const { files, stats } = dedupCorpus(["a", "b", "c", "d", "e"].map((n) => join(dir, `${n}.jsonl`)));
			expect(files).toEqual([join(dir, "a.jsonl"), join(dir, "e.jsonl")]);
			expect(stats.exactDuplicatesCollapsed).toBe(1);
			expect(stats.prefixSnapshotsCollapsed).toBe(1);
			expect(stats.forksResolvedToLongest).toBe(1);
			expect(dedupCorpus([join(dir, "a.jsonl"), join(dir, "b.jsonl")], { enabled: false }).files).toHaveLength(2);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("lead-adaptive keeps the burst floor when growth is slow and widens the lead when growth is fast", () => {
		const candidate = namedCandidate("lead-adaptive");
		const slow = triggerLevel(candidate, tn, { ratePerMin: 1_000, latencyP90Ms: 110_000 });
		const fast = triggerLevel(candidate, tn, { ratePerMin: 60_000, latencyP90Ms: 110_000 });
		expect(slow).toBeLessThanOrEqual(tn - 15_000);
		expect(slow).toBeGreaterThan(tn - 25_000);
		expect(fast).toBeLessThan(slow);
		expect(tn - fast).toBeGreaterThanOrEqual((60_000 / 60_000) * 110_000 * 1.25 + 15_000);
	});

	it("review P1-1: the native baseline's summarizer input scales with the trim factor", () => {
		const turns = [];
		for (let i = 0; i <= 300; i += 1) turns.push({ t: t0 + i * 20_000, tokens: (i + 1) * 1_000, stopReason: "stop", increment: 1_000 });
		const session = { turns, compactions: [], messages: [], entryTsById: new Map(), controllerCommits: 0, modelChanges: [], metricsTn: [], metricsComputeStart: [], summarizerUsage: [] };
		const options = { tnAt: () => 250_000, nativePostTokens: 40_000, keepRecentTokens: 20_000 };
		const full = simulateNativeFrequency(session, options);
		const trimmed = simulateNativeFrequency(session, { ...options, prepTrimFactor: 0.5 });
		expect(full.summarizerInput).toBe(230_000);
		expect(trimmed.summarizerInput).toBe(115_000);
		const measured = { ...session, compactions: [{ t: 1, tokensBefore: 500_000, fromHook: false, summarizerInputTokens: 300_000 }, { t: 2, tokensBefore: 500_000, fromHook: false, summarizerInputTokens: 400_000 }, { t: 3, tokensBefore: 40_000, fromHook: false, summarizerInputTokens: 2_000 }, { t: 4, tokensBefore: 500_000, fromHook: true, summarizerInputTokens: 50_000 }, { t: 5, tokensBefore: 480_000, fromHook: false, summarizerInputTokens: 240_000 }] };
		expect(nativeTrimFactorOf(measured)).toBe(300_000 / 480_000);
		expect(nativeTrimFactorOf(session)).toBeNull();
	});

	it("review P1-2: a burst growth rate never pushes the lead-adaptive trigger below the feasible floor", () => {
		const candidate = namedCandidate("lead-adaptive");
		const rMin = 0.36;
		const burst = triggerLevel(candidate, tn, { ratePerMin: 500_000, latencyP90Ms: 110_000, minimalPrecomputeRatio: rMin });
		expect(burst).toBeGreaterThanOrEqual(rMin * tn);
		expect(burst).toBeGreaterThan(0);
		expect(triggerLevel(candidate, tn, { ratePerMin: 0, latencyP90Ms: 110_000, minimalPrecomputeRatio: rMin })).toBe(tn - 15_000);
	});

	it("review P2-1: Track A's adaptive trigger consumes the caller's p90 latency", () => {
		const turns = [];
		for (let i = 0; i <= 300; i += 1) turns.push({ t: t0 + i * 20_000, tokens: (i + 1) * 1_000, stopReason: "stop", increment: 1_000 });
		const compactions = [{ t: turns[250]!.t, tokensBefore: 250_000, summaryChars: 4_000, fromHook: false, firstKeptEntryId: null, blockedMsProxy: 90_000 }];
		const messages = turns.map((turn, i) => ({ role: i % 2 === 0 ? "user" : "assistant", text: "x".repeat(3_900), toolCalls: [], output: "", textChars: 3_900, ts: turn.t, entryId: `m${i}`, stopReason: "stop" }));
		const session = { turns, compactions, messages, entryTsById: new Map(), controllerCommits: 0, modelChanges: [], metricsTn: [], metricsComputeStart: [], summarizerUsage: [] };
		const late = simulateSession(session, 250_000, "lead-adaptive", DEFAULT_COMPACTION_CORE_SETTINGS, { latencyP90Ms: 10, latency: () => 10 });
		const early = simulateSession(session, 250_000, "lead-adaptive", DEFAULT_COMPACTION_CORE_SETTINGS, { latencyP90Ms: 10_000_000, latency: () => 10 });
		expect(late.computeStartTokens[0]).toBeGreaterThan(200_000);
		expect(early.computeStartTokens[0]).toBeLessThan(120_000);
	});

	it("review P2-2: aggregate counts native-equivalent cuts once", () => {
		const agg = aggregate([{ cutsTotal: 1, cutsNativeEquivalent: 1, tailFloorOk: 1, capacityTotal: 1, capacityOk: 1 }]);
		expect(agg.raw.cutsNativeEquivalent).toBe(1);
		expect(agg.m3c_nativeEquivalentShare).toBe(0.5);
	});

	it("R2-02 thresholds resolve cli > metrics > model windows > native upper cluster", () => {
		const base = { turns: [], messages: [], entryTsById: new Map(), controllerCommits: 0 };
		const native = { ...base, modelChanges: [], metricsTn: [], compactions: [{ t: 1, tokensBefore: 500_000, fromHook: false, firstKeptEntryId: null }] };
		expect(resolveThresholds(native)?.source).toBe("native-upper-cluster");
		expect(resolveThresholds(native)?.tnMin).toBe(500_000);
		const windows = { models: { "p/m": { contextWindow: 1_000_000, reserveTokens: 500_000 } }, defaultReserveTokens: 16_384 };
		const withModel = { ...native, modelChanges: [{ t: 0, provider: "p", model: "m" }] };
		expect(resolveThresholds(withModel, { windows })?.source).toBe("windows");
		expect(resolveThresholds(withModel, { windows })?.tnMin).toBe(500_000);
		const withMetrics = { ...withModel, metricsTn: [{ t: 0, tn: 200_000 }, { t: 10, tn: 300_000 }] };
		const resolved = resolveThresholds(withMetrics, { windows });
		expect(resolved?.source).toBe("metrics");
		expect(resolved?.tnAt(5)).toBe(200_000);
		expect(resolved?.tnAt(15)).toBe(300_000);
		expect(resolveThresholds(withMetrics, { forcedTn: 123_000, windows })?.tnAt(15)).toBe(123_000);
	});

	it("R2-03 dynamic re-cut: growth lands in the tail, the commit holds until the crossing, no re-compute", () => {
		const turns = [];
		for (let i = 0; i <= 250; i += 1) turns.push({ t: t0 + i * 20_000, tokens: (i + 1) * 1_000, stopReason: "stop", increment: 1_000 });
		for (let i = 251; i <= 300; i += 1) turns.push({ t: t0 + i * 20_000, tokens: 50_000 + (i - 250) * 1_000, stopReason: "stop", increment: 1_000 });
		const crossing = turns[250]!;
		const compactions = [{ t: crossing.t, tokensBefore: 250_000, summaryChars: 4_000, fromHook: false, firstKeptEntryId: null, blockedMsProxy: 90_000 }];
		const messages = turns.map((turn, i) => ({ role: i % 2 === 0 ? "user" : "assistant", text: "x".repeat(3_900), toolCalls: [], output: "", textChars: 3_900, ts: turn.t, entryId: `m${i}`, stopReason: "stop" }));
		const session = { turns, compactions, messages, entryTsById: new Map(), controllerCommits: 0, modelChanges: [], metricsTn: [] };
		const result = simulateSession(session, 250_000, "fixed-ratio");
		expect(result.computesStarted).toBe(1);
		expect(result.crossings).toBe(1);
		expect(result.crossingOutcomes.precommitted).toBe(1);
		expect(result.postTokens).toHaveLength(1);
		expect(result.growth[0]).toBeGreaterThan(0);
		expect(result.postTokens[0]).toBeGreaterThan(20_000 + 12_000);
		expect(result.computesWasted).toBe(0);
	});

	it("R2-04 track B counts compactions over the whole session: a narrower window compacts less often", () => {
		const turns = [];
		for (let i = 0; i <= 800; i += 1) turns.push({ t: t0 + i * 20_000, tokens: (i + 1) * 1_000, stopReason: "stop", increment: 1_000 });
		const messages = turns.map((turn, i) => ({ role: i % 2 === 0 ? "user" : "assistant", text: "x".repeat(3_900), toolCalls: [], output: "", textChars: 3_900, ts: turn.t, entryId: `m${i}`, stopReason: "stop" }));
		const session = { turns, compactions: [], messages, entryTsById: new Map(), controllerCommits: 0, modelChanges: [], metricsTn: [] };
		const options = { tnAt: () => 250_000, latency: summaryLatencyMs, nativePostTokens: 40_000, prepTrimFactor: 1, params: DEFAULT_COMPACTION_CORE_SETTINGS };
		const native = simulateNativeFrequency(session, options);
		expect(native.compactionCount).toBeGreaterThanOrEqual(1);
		const wide = simulateFrequency(session, { id: "ratio-0.60-0.65", kind: "ratio", precomputeRatio: 0.6, applyRatio: 0.65 }, options);
		const narrow = simulateFrequency(session, { id: "ratio-0.72-0.85", kind: "ratio", precomputeRatio: 0.72, applyRatio: 0.85 }, options);
		expect(wide.compactionCount).toBeGreaterThan(0);
		expect(narrow.compactionCount).toBeLessThan(wide.compactionCount);
		expect(narrow.nativeFallbacks).toBe(0);
		expect(native.compactionCount).toBeGreaterThanOrEqual(1);
		expect(wide.compactionCount).toBeGreaterThan(native.compactionCount);
	});

	it("R2-05 prepareSessions attributes controller-era, threshold-less and large-window sessions", () => {
		const dir = mkdtempSync(join(tmpdir(), "replay-prep-"));
		try {
			writeFileSync(join(dir, "hook.jsonl"), header("h") + JSON.stringify({ type: "compaction", id: "c", timestamp: new Date(t0).toISOString(), tokensBefore: 1, fromHook: true }) + "\n");
			writeFileSync(join(dir, "plain.jsonl"), header("p") + [1, 2].map(msg).join(""));
			const assistant = (i: number, tokens: number) => `${JSON.stringify({ type: "message", id: `a${i}`, timestamp: new Date(t0 + i * 60_000).toISOString(), message: { role: "assistant", content: [{ type: "text", text: "y".repeat(400) }], usage: { input: tokens, output: 10 } } })}\n`;
			writeFileSync(join(dir, "crossed.jsonl"), header("c") + assistant(1, 400_000) + assistant(2, 500_000) + JSON.stringify({ type: "compaction", id: "c2", timestamp: new Date(t0 + 3 * 60_000).toISOString(), tokensBefore: 500_000, fromHook: false }) + "\n" + assistant(4, 50_000));
			const { prepared, tally } = prepareSessions([join(dir, "hook.jsonl"), join(dir, "plain.jsonl"), join(dir, "crossed.jsonl")], {});
			expect(tally.sessionsExcludedControllerEra).toBe(1);
			expect(tally.sessionsWithoutThreshold).toBe(1);
			expect(tally.sessionsWithThreshold).toBe(1);
			expect(prepared[0]!.thresholds.source).toBe("native-upper-cluster");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("merged compaction log (W-C5, 2026-12-09)", () => {
	it("outcome rows in cc-core-compaction-metrics are not threshold observations; phase rows still are", () => {
		const session = extractSession([
			{ type: "custom", timestamp: "2026-12-09T00:00:00.000Z", customType: "cc-core-compaction-metrics", data: { v: 1, at: 1, event: "outcome", outcome: "applied", origin: "precompute", validated: true, tokensBefore: 9000, tokensAfter: 3000 } },
			{ type: "custom", timestamp: "2026-12-09T00:00:01.000Z", customType: "cc-core-compaction-metrics", data: { v: 1, at: 2, event: "applied", tokens: 400, tn: 500, phase: "ready", degraded: false, precomputeRatio: 0.6, applyRatio: 0.75 } },
		]);
		expect(session.metricsTn).toEqual([{ t: Date.parse("2026-12-09T00:00:01.000Z"), tn: 500 }]);
	});
});
