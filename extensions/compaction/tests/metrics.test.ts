import assert from "node:assert/strict";
import { test } from "node:test";
import { metricFromEntry, recordCompactionMetric, summarizeCompactionMetrics, COMPACTION_METRICS_ENTRY_TYPE, type CompactionMetric, type CompactionPhaseMetric } from "../metrics.ts";
import { SessionRuntime, type CompactionOutcomeFields } from "../state.ts";
import { DEFAULT_COMPACTION_CORE_SETTINGS } from "../settings.ts";
import type { PrecomputedSnapshot } from "../types.ts";

function metric(event: CompactionPhaseMetric["event"], extra: Partial<CompactionPhaseMetric> = {}): CompactionPhaseMetric {
	return { v: 1, event, at: 100, tokens: 80, tn: 100, phase: "ready", degraded: false, precomputeRatio: 0.6, applyRatio: 0.75, cycleId: "cycle-1", ...extra };
}

test("SC-MET-01: writes are fail-open and use a separate v1 display-only schema", () => {
	const written: CompactionMetric[] = [];
	recordCompactionMetric((data) => written.push(data), metric("compute-start"));
	assert.equal(written[0]?.v, 1);
	assert.ok(Number.isFinite(written[0]?.at));
	assert.doesNotThrow(() => recordCompactionMetric(() => { throw new Error("disk failure"); }, metric("compute-start")));
	assert.equal(metricFromEntry({ type: "message", data: metric("applied") }), undefined);
	assert.equal(metricFromEntry({ type: "custom", customType: "cc-core-compaction", data: metric("applied") }), undefined);
	assert.equal(metricFromEntry({ type: "custom", customType: COMPACTION_METRICS_ENTRY_TYPE, data: { ...metric("applied"), v: 2 } }), undefined);
	assert.equal(metricFromEntry({ type: "custom", customType: COMPACTION_METRICS_ENTRY_TYPE, data: metric("applied") })?.event, "applied");
});

test("SC-MET-01: only confirmed early commits count; fallback reasons and unknown pressure stay separate", () => {
	const rows = [
		metric("compute-start"), metric("compute-ready", { elapsedMs: 40 }),
		metric("proposal", { proposalId: "lost" }),
		metric("applied", { proposalId: "early" }),
		metric("applied", { proposalId: "late", tokens: 100 }),
		metric("applied", { proposalId: "unknown", tokens: null }),
		metric("fallback-start", { attemptId: "t", reason: "threshold" }),
		metric("fallback-start", { attemptId: "o", reason: "overflow" }),
		metric("fallback-start", { attemptId: "m", reason: "manual" }),
		metric("fallback-end", { attemptId: "t", reason: "threshold", elapsedMs: 60, fromExtension: true }),
		metric("fallback-end", { attemptId: "o", reason: "overflow", elapsedMs: 10, failed: true }),
	];
	const report = summarizeCompactionMetrics([rows]);
	assert.equal(report.earlyCommits, 1);
	assert.equal(report.lateCommits, 1);
	assert.equal(report.unknownPressureCommits, 1);
	assert.equal(report.observedEarlyTakeoverRate, 1 / 4);
	assert.equal(report.counterfactualM1Available, false);
	assert.equal(report.thresholdFallbacks, 1);
	assert.equal(report.overflowRecoveries, 1);
	assert.equal(report.manualCompactions, 1);
	assert.equal(report.fallbackCompleted, 1);
	assert.equal(report.fallbackFailed, 1);
	assert.deepEqual(report.computeMs, { samples: 1, p50: 40, p90: 40 });
	assert.deepEqual(report.fallbackMs, { samples: 2, p50: 10, p90: 60 });
	assert.deepEqual(summarizeCompactionMetrics([[
		metric("compute-start", { cycleId: "c1", tokens: 150_000, tn: 500_000 }),
		metric("compute-ready", { cycleId: "c1", elapsedMs: 40 }),
		metric("compute-ready", { cycleId: "orphan", elapsedMs: 9 }),
	]]).computeMsSamples, [{ inputTokens: 150_000, elapsedMs: 40 }]);
});

test("SC-MET-01: proposal alone is not success; duplicate rows dedupe within, not across, sessions", () => {
	assert.equal(summarizeCompactionMetrics([[metric("proposal", { proposalId: "p" })]]).observedEarlyTakeoverRate, null);
	const row = metric("applied", { proposalId: "p" });
	assert.equal(summarizeCompactionMetrics([[row, row], [row]]).earlyCommits, 2);
	assert.equal(summarizeCompactionMetrics([]).observedEarlyTakeoverRate, null);
});

test("W-C5 5.1/5.2: outcome rows ride the metrics entry with every former telemetry field; the summarizer ignores them", () => {
	const written: CompactionMetric[] = [];
	recordCompactionMetric((data) => written.push(data), {
		event: "outcome", outcome: "applied", origin: "precompute", validated: true,
		summaryChars: 500, tokensBefore: 9000, tokensAfter: 3000, applyMs: 12, computeMs: 40, summaryModelFallback: true, conflictEdit: 2,
		ledger: { tierADegraded: 0, directivesCollapsed: 1, directivesPointerOnly: 2, openOverflow: 0 },
	});
	const row = written[0]!;
	assert.equal(row.v, 1);
	assert.ok(Number.isFinite(row.at));
	assert.deepEqual(metricFromEntry({ type: "custom", customType: COMPACTION_METRICS_ENTRY_TYPE, data: row }), row);
	assert.equal(metricFromEntry({ type: "custom", customType: COMPACTION_METRICS_ENTRY_TYPE, data: { v: 1, at: 1, event: "outcome", origin: "precompute", validated: true } }), undefined);
	const summary = summarizeCompactionMetrics([[row]]);
	assert.equal(summary.sessionsWithMetrics, 1);
	for (const key of ["computeStarts", "computeReady", "proposals", "earlyCommits", "lateCommits", "thresholdFallbacks"] as const) {
		assert.equal(summary[key], 0, key);
	}
});

test("§5.1 metric fields: start point / force line / commit reason / summary model pass through and old rows still read", () => {
	const written: CompactionPhaseMetric[] = [];
	recordCompactionMetric((data) => written.push(data as CompactionPhaseMetric), metric("proposal", { startTokens: 432_000, forceTokens: 488_000, windowTokens: 45_000, commitReason: "git-commit", summaryModel: "x/y" }));
	assert.equal(written[0]?.startTokens, 432_000);
	assert.equal(written[0]?.forceTokens, 488_000);
	assert.equal(written[0]?.windowTokens, 45_000);
	assert.equal(written[0]?.commitReason, "git-commit");
	assert.equal(written[0]?.summaryModel, "x/y");
	assert.equal(metricFromEntry({ type: "custom", customType: COMPACTION_METRICS_ENTRY_TYPE, data: metric("applied") })?.event, "applied");
	assert.equal(metricFromEntry({ type: "custom", customType: COMPACTION_METRICS_ENTRY_TYPE, data: { v: 1, at: 1, event: "outcome", outcome: "refused", failures: ["assembled:too-long"], attempts: 2, summaryModel: "a/b" } })?.event, "outcome");
});

test("§5.1 metric fields: refused rows carry the failure list, attempts and summary model; applied rows carry the summary model and commit reason", () => {
	const emitted: CompactionOutcomeFields[] = [];
	const rt = new SessionRuntime({ settings: DEFAULT_COMPACTION_CORE_SETTINGS, emitTelemetry: (data) => emitted.push(data), notifyBefore: () => {}, notifyAfter: () => {} });
	rt.onBoundary({ type: "boundary", P: 0.9, applySafe: true, isApplyPoint: false, prechecksPassed: true, mayCompute: true, proposalNonce: "n", feasibility: { feasible: true, effectiveSummaryTokens: 12000, expectedGrowth: 3000, tailMax: 9000000, neededTn: 107000 } });
	rt.onComputeFailed("validation", { failures: ["assembled:too-long", "sub:empty[0]"], attempts: 2, summaryModel: "magpie/muse-ember-1.1" });
	const refused = emitted.find((row) => row.outcome === "refused");
	assert.deepEqual(refused?.failures, ["assembled:too-long", "sub:empty[0]"]);
	assert.equal(refused?.attempts, 2);
	assert.equal(refused?.summaryModel, "magpie/muse-ember-1.1");

	rt.onSessionReset();
	rt.onBoundary({ type: "boundary", P: 0.9, applySafe: true, isApplyPoint: false, prechecksPassed: true, mayCompute: true, proposalNonce: "n2", feasibility: { feasible: true, effectiveSummaryTokens: 12000, expectedGrowth: 3000, tailMax: 9000000, neededTn: 107000 } });
	const cut = { firstKeptEntryId: "e", firstKeptEntryIndex: 1, isSplitTurn: false, turnStartIndex: -1, tailTokens: 10, boundaryClass: "user" as const, score: 1 };
	rt.onComputeSucceeded({ generation: rt.state.generation, cut, branchPathIds: [], summary: "s", summaryTokens: 1, tnAtSnapshot: 100, validated: true } satisfies PrecomputedSnapshot, { computeMs: 5, summaryModel: "magpie/muse-ember-1.1" });
	rt.onPropose({ type: "propose", P: 0.9, applySafe: true, prechecksPassed: true, proposalNonce: "p" });
	rt.onReconciled({ status: "committed", entryId: "c" }, { midRun: false, summaryChars: 10, cutClass: "user", commitReason: "task-end" });
	const applied = emitted.find((row) => row.outcome === "applied");
	assert.equal(applied?.summaryModel, "magpie/muse-ember-1.1");
	assert.equal(applied?.commitReason, "task-end");
});
