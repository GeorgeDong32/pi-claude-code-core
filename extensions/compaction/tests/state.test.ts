import assert from "node:assert/strict";
import { test } from "node:test";

import { SessionRuntime, type CompactionOutcomeFields } from "../state.ts";
import type { ReconcileResult } from "../apply.ts";
import { DEFAULT_COMPACTION_CORE_SETTINGS, type CompactionSettings } from "../settings.ts";
import { notifyAfter, notifyBefore, registerCompactionSubscriber, resetCompactionSeam } from "../../../lib/compaction-seam.ts";
import type { PrecomputedSnapshot } from "../types.ts";

function runtime(over: Partial<CompactionSettings> = {}) {
	const emitted: CompactionOutcomeFields[] = [];
	const before: Array<Record<string, unknown>> = [];
	const after: Array<Record<string, unknown>> = [];
	const rt = new SessionRuntime({
		settings: { ...DEFAULT_COMPACTION_CORE_SETTINGS, ...over },
		emitTelemetry: (data) => emitted.push(data),
		notifyBefore: (info) => before.push({ ...info }),
		notifyAfter: (info) => after.push({ ...info }),
	});
	return { rt, emitted, before, after };
}

function snapshot(generation = 0): PrecomputedSnapshot {
	return {
		generation,
		cut: {
			firstKeptEntryId: "e3",
			firstKeptEntryIndex: 3,
			isSplitTurn: false,
			turnStartIndex: -1,
			tailTokens: 5_000,
			boundaryClass: "user",
			score: 80,
		},
		branchPathIds: ["e0", "e1", "e2", "e3"],
		summary: "x".repeat(500),
		summaryTokens: 125,
		tnAtSnapshot: 100_000,
		validated: true,
	};
}

function driveToReady(rt: SessionRuntime) {
	const decision = rt.onBoundary({ type: "boundary", P: 0.7, applySafe: true, isApplyPoint: false, prechecksPassed: true, feasibility: { feasible: true, effectiveSummaryTokens: 12000, expectedGrowth: 3000, tailMax: 9000000, neededTn: 107000 }, mayCompute: true });
	assert.equal(decision.action.type, "start-computing");
	rt.onComputeSucceeded(snapshot(rt.state.generation), { computeMs: 12 });
}

function driveToProposed(rt: SessionRuntime, nonce = "n-1") {
	let decision = rt.onBoundary({ type: "boundary", P: 0.7, applySafe: true, isApplyPoint: false, prechecksPassed: true, feasibility: { feasible: true, effectiveSummaryTokens: 12000, expectedGrowth: 3000, tailMax: 9000000, neededTn: 107000 }, mayCompute: true });
	assert.equal(decision.action.type, "start-computing");
	rt.onComputeSucceeded(snapshot(rt.state.generation), { computeMs: 12 });
	decision = rt.onBoundary({ type: "boundary", P: 0.8, applySafe: true, isApplyPoint: true, prechecksPassed: true, feasibility: { feasible: true, effectiveSummaryTokens: 12000, expectedGrowth: 3000, tailMax: 9000000, neededTn: 107000 }, mayCompute: true, proposalNonce: nonce });
	assert.equal(decision.action.type, "propose");
	rt.onProposed({ midRun: false, summaryChars: 500, tokensBefore: 90_000 });
}

test("boundary clock: observation + apply-time proposal tick once; unsafe/repeated proposals never tick", () => {
	const { rt } = runtime();
	driveToReady(rt);
	const before = rt.state.turns;
	rt.onBoundary({ type: "boundary", P: 0.8, applySafe: true, isApplyPoint: false, prechecksPassed: true, feasibility: null, mayCompute: false });
	for (const P of [null, Number.NaN, 0.1]) {
		assert.equal(rt.onPropose({ type: "propose", P, applySafe: true, prechecksPassed: true }).action.type, "none");
		assert.equal(rt.state.phase, "ready");
		assert.equal(rt.state.turns, before + 1);
	}
	assert.equal(rt.onPropose({ type: "propose", P: 0.8, applySafe: false, prechecksPassed: true }).action.type, "none");
	assert.equal(rt.onPropose({ type: "propose", P: 0.8, applySafe: true, prechecksPassed: true, proposalNonce: "once" }).action.type, "propose");
	assert.equal(rt.state.turns, before + 1);
	assert.equal(rt.state.precomputeGapTurns, 0);
	assert.equal(rt.state.refusedCooldownTurns, 0);
	assert.equal(rt.onPropose({ type: "propose", P: 0.8, applySafe: true, prechecksPassed: true }).action.type, "none");
	assert.equal(rt.state.turns, before + 1);
});

test("W-C5 (SC-ENT-01 read-only): the runtime hands outcome fields to the metrics writer — no standalone telemetry entry, no schema version", () => {
	const { rt, emitted } = runtime();
	rt.onServed();
	assert.deepEqual(emitted, [{ outcome: "served", origin: "native-backfill", validated: true }]);
});

test("APP-05/ST-01: committed — before (intent, no entryId) then after exactly once with the real entryId; telemetry applied", () => {
	const { rt, emitted, before, after } = runtime();
	driveToProposed(rt, "nonce-a");
	assert.equal(before.length, 1);
	assert.equal(before[0].entryId, undefined);
	assert.equal(before[0].midRun, false);

	const committed: ReconcileResult = { status: "committed", entryId: "real-entry-1", conflictEdits: 0 };
	rt.onReconciled(committed, { midRun: false, summaryChars: 500, tokensBefore: 90_000, estPostTokens: 42_000, applyMs: 8, cutClass: "user" });
	assert.equal(after.length, 1);
	assert.equal(after[0].entryId, "real-entry-1");
	assert.equal(rt.snapshot, null);
	assert.equal(emitted.length, 1);
	assert.equal(emitted[0].outcome, "applied");
	assert.equal(emitted[0].estPostTokens, 42_000);
	assert.ok(!JSON.stringify(emitted[0]).includes("x".repeat(50)));
	assert.equal(rt.state.phase, "idle");
});

test("APP-05/INV-5: lost — before fired once, NO after, snapshot voided, telemetry discarded", () => {
	const { rt, emitted, before, after } = runtime();
	driveToProposed(rt, "nonce-b");
	rt.onReconciled({ status: "lost", lostReason: "overridden" }, { midRun: false, summaryChars: 500 });
	assert.equal(before.length, 1);
	assert.equal(after.length, 0);
	assert.equal(rt.snapshot, null);
	assert.equal(emitted[0].outcome, "discarded");
	assert.equal(emitted[0].reason, "overridden");
});

test("APP-08/ST-05: conflict-edit audits accumulate and degrade at conflictEditDegradeAfter", () => {
	const { rt } = runtime({ conflictEditDegradeAfter: 2 });
	driveToProposed(rt);
	rt.onReconciled({ status: "committed", entryId: "e", conflictEdits: 1 }, { midRun: false, summaryChars: 10 });
	assert.equal(rt.degraded, false);
	driveToProposed(rt, "n-2");
	rt.onReconciled({ status: "committed", entryId: "e2", conflictEdits: 1 }, { midRun: false, summaryChars: 10 });
	assert.equal(rt.degraded, true);
});

test("SUM-07: a stale-generation compute success is dropped (no ready transition)", () => {
	const { rt } = runtime();
	const decision = rt.onBoundary({ type: "boundary", P: 0.7, applySafe: true, isApplyPoint: false, prechecksPassed: true, feasibility: { feasible: true, effectiveSummaryTokens: 1, expectedGrowth: 1, tailMax: 1e9, neededTn: 1 }, mayCompute: true });
	assert.equal(decision.action.type, "start-computing");
	rt.onSessionReset();
	rt.onComputeSucceeded(snapshot(0));
	assert.equal(rt.state.phase, "idle");
	assert.equal(rt.snapshot, null);
});

test("SUM-05: compute failure refuses with cooldown + telemetry; repeated refusals degrade", () => {
	const { rt, emitted } = runtime({ degradeAfterRefusals: 2 });
	rt.onBoundary({ type: "boundary", P: 0.7, applySafe: true, isApplyPoint: false, prechecksPassed: true, feasibility: { feasible: true, effectiveSummaryTokens: 1, expectedGrowth: 1, tailMax: 1e9, neededTn: 1 }, mayCompute: true });
	rt.onComputeFailed("validation");
	assert.equal(rt.state.phase, "refused");
	assert.equal(emitted[0].outcome, "refused");
	assert.equal(rt.degraded, false);
	rt.state = { ...rt.state, phase: "computing" };
	rt.onComputeFailed("validation");
	assert.equal(rt.degraded, true);
});

test("session reset clears per-session custody and bumps generation", () => {
	const { rt } = runtime();
	driveToProposed(rt);
	const before = rt.state.generation;
	rt.onSessionReset();
	assert.equal(rt.state.generation, before + 1);
	assert.equal(rt.state.phase, "idle");
	assert.equal(rt.snapshot, null);
});

test("ST-05 degrade is sticky across boundaries until reset", () => {
	const { rt } = runtime();
	rt.degrade();
	rt.onBoundary({ type: "boundary", P: 0.9, applySafe: true, isApplyPoint: false, prechecksPassed: true, feasibility: { feasible: true, effectiveSummaryTokens: 1, expectedGrowth: 1, tailMax: 1e9, neededTn: 1 }, mayCompute: true });
	assert.equal(rt.degraded, true);
	rt.onSessionReset();
	assert.equal(rt.degraded, false);
});

test("runtime notify callbacks route through the real seam when wired", () => {
	resetCompactionSeam();
	const seen: string[] = [];
	registerCompactionSubscriber({
		before: () => seen.push("before"),
		after: () => seen.push("after"),
	});
	const { rt } = runtime({
	});
	const rt2 = new SessionRuntime({
		settings: { ...DEFAULT_COMPACTION_CORE_SETTINGS },
		emitTelemetry: () => {},
		notifyBefore: (info) => notifyBefore(info),
		notifyAfter: (info) => notifyAfter(info),
	});
	void rt;
	driveToProposed(rt2);
	rt2.onReconciled({ status: "committed", entryId: "z-1", conflictEdits: 0 }, { midRun: false, summaryChars: 5 });
	assert.deepEqual(seen, ["before", "after"]);
	resetCompactionSeam();
});

test("A2 rework R4: onServed — from ready → idle + served telemetry; non-ready phase unchanged", () => {
	const mk = () => runtime();
	for (const phase of ["computing", "proposed"] as const) {
		const { rt } = mk();
		const d = rt.onBoundary({ type: "boundary", P: 0.7, applySafe: true, isApplyPoint: false, prechecksPassed: true, feasibility: { feasible: true, effectiveSummaryTokens: 12000, expectedGrowth: 3000, tailMax: 9000000, neededTn: 107000 }, mayCompute: true });
		assert.equal(d.action.type, "start-computing");
		if (phase === "proposed") {
			rt.onComputeSucceeded(snapshot(rt.state.generation), { computeMs: 5 });
			rt.onBoundary({ type: "boundary", P: 0.8, applySafe: true, isApplyPoint: true, prechecksPassed: true, feasibility: { feasible: true, effectiveSummaryTokens: 12000, expectedGrowth: 3000, tailMax: 9000000, neededTn: 107000 }, mayCompute: true, proposalNonce: "sn-1" });
		}
		assert.equal(rt.state.phase, phase);
		rt.onServed();
		assert.equal(rt.state.phase, phase, `served must not move a ${phase} phase`);
	}
	{
		const { rt, emitted } = mk();
		driveToReady(rt);
		assert.equal(rt.state.phase, "ready");
		rt.onServed();
		assert.equal(rt.state.phase, "idle");
		assert.equal(rt.snapshot, null);
		assert.equal(rt.state.lastOutcome?.outcome, "served");
		assert.ok(emitted.some((e) => e.outcome === "served" && e.origin === "native-backfill"));
	}
});

test("A3 rework R3: onOverridden — telemetry every occurrence, degrade at OVERRIDE_DEGRADE_AFTER, phase back to ready, reset clears", () => {
	const { rt, emitted } = runtime();
	driveToProposed(rt, "ov-1");
	rt.onOverridden({ summaryChars: 900 });
	assert.equal(rt.state.phase, "ready");
	assert.equal(rt.degraded, false);
	assert.ok(emitted.some((e) => e.outcome === "discarded" && e.reason === "overridden" && e.origin === "precompute"));
	const again = rt.onBoundary({ type: "boundary", P: 0.8, applySafe: true, isApplyPoint: true, prechecksPassed: true, feasibility: { feasible: true, effectiveSummaryTokens: 12000, expectedGrowth: 3000, tailMax: 9000000, neededTn: 107000 }, mayCompute: true, proposalNonce: "ov-2" });
	assert.equal(again.action.type, "propose");
	rt.onProposed({ midRun: false, summaryChars: 800 });
	rt.onOverridden({ summaryChars: 800, estPostTokens: 1200 });
	assert.equal(rt.degraded, true);
	assert.equal(emitted.filter((e) => e.reason === "overridden").length, 2);
	rt.onSessionReset();
	assert.equal(rt.degraded, false);
});

test("A3/R5: conflictEditTotal reset leak — 1 + reset + 1 does NOT degrade (cross-session leak fixed)", () => {
	const { rt } = runtime();
	rt.noteConflictEdits(1);
	rt.onSessionReset();
	rt.noteConflictEdits(1);
	assert.equal(rt.degraded, false);
});

test("B5 (2026-11-10 review): infeasible / apply-error / fellthrough telemetry (no phase change)", () => {
	const { rt, emitted } = runtime();
	const phaseBefore = rt.state.phase;
	rt.onInfeasible(123_456);
	rt.onInfeasible();
	rt.onApplyError();
	rt.onFellthrough("deadline");
	rt.onFellthrough("aborted");
	assert.equal(rt.state.phase, phaseBefore);
	const outcomes = emitted.map((e) => `${e.outcome}:${e.reason}`);
	assert.ok(outcomes.includes("infeasible:pol-09:needTn=123456"));
	assert.ok(outcomes.includes("infeasible:pol-09"));
	assert.ok(outcomes.includes("discarded:apply-error"));
	assert.ok(outcomes.includes("fellthrough:deadline"));
	assert.ok(outcomes.includes("fellthrough:aborted"));
});

test("D7.2 (2026-11-10 review D): onOverridden outside phase proposed → no telemetry, phase unchanged", () => {
	for (const drive of [(_rt: SessionRuntime) => {}, driveToReady] as const) {
		const { rt, emitted } = runtime();
		drive(rt);
		const phase = rt.state.phase;
		rt.onOverridden({ summaryChars: 900 });
		rt.onOverridden({ summaryChars: 900 });
		assert.equal(rt.state.phase, phase);
		assert.equal(emitted.filter((e) => e.reason === "overridden").length, 0);
		assert.equal(rt.degraded, false);
	}
});

test("D3 (2026-11-10 review D): computing + onComputeFailed(\"no-threshold\") leaves computing (refused + cooldown)", () => {
	const { rt, emitted } = runtime();
	const d = rt.onBoundary({ type: "boundary", P: 0.7, applySafe: true, isApplyPoint: false, prechecksPassed: true, feasibility: { feasible: true, effectiveSummaryTokens: 1, expectedGrowth: 1, tailMax: 1e9, neededTn: 1 }, mayCompute: true });
	assert.equal(d.action.type, "start-computing");
	assert.equal(rt.state.phase, "computing");
	rt.onComputeFailed("no-threshold");
	assert.notEqual(rt.state.phase, "computing");
	assert.equal(rt.state.phase, "refused");
	assert.ok(rt.state.refusedCooldownTurns > 0, "refusal arms the cooldown");
	assert.ok(emitted.some((e) => e.outcome === "refused" && e.reason === "no-threshold"));
});

test("2026-12-17: refused and fellthrough rows carry the ledger self-check diagnostics verbatim", () => {
	const { rt, emitted } = runtime();
	const detail = {
		missing: ["tierB:e12", "ledger-over-budget"],
		missingTotal: 41,
		ledgerChars: 13_820,
		ledger: { tierADegraded: 1, directivesCollapsed: 3, directivesPointerOnly: 2, openOverflow: 0 },
		degradationLevel: 6,
	};
	rt.onComputeFailed("ledger-over-budget", detail);
	assert.deepEqual(emitted.at(-1), { outcome: "refused", reason: "ledger-over-budget", origin: "precompute", validated: false, ...detail });
	driveToReady(rt);
	rt.onFellthrough("ledger-over-budget", detail);
	assert.deepEqual(emitted.at(-1), { outcome: "fellthrough", reason: "ledger-over-budget", origin: "precompute", validated: true, ...detail });
	rt.onComputeFailed("no-threshold");
	assert.deepEqual(emitted.at(-1), { outcome: "refused", reason: "no-threshold", origin: "precompute", validated: false });
});

test("D7.1 (2026-11-10 review D): onFellthrough carries regenerate reason codes, phase/snapshot untouched", () => {
	const { rt, emitted } = runtime();
	driveToReady(rt);
	rt.onFellthrough("ledger-self-check-failed");
	rt.onFellthrough("ledger-compose-error");
	assert.equal(rt.state.phase, "ready");
	assert.notEqual(rt.snapshot, null, "a still-ready snapshot is NOT voided by a regenerate failure");
	assert.deepEqual(emitted.filter((e) => e.outcome === "fellthrough").map((e) => e.reason), ["ledger-self-check-failed", "ledger-compose-error"]);
});

test("§2.3: an on-demand launch moves idle to computing and leaves other phases alone", () => {
	const { rt } = runtime({ minPrecomputeGapTurns: 0 });
	assert.equal(rt.onComputeStart(), true);
	assert.equal(rt.state.phase, "computing");
	rt.onBoundary({ type: "boundary", P: 0.5, applySafe: true, isApplyPoint: false, prechecksPassed: true, feasibility: { feasible: true, effectiveSummaryTokens: 12000, expectedGrowth: 3000, tailMax: 9000000, neededTn: 107000 }, mayCompute: false });
	assert.equal(rt.state.phase, "computing", "a boundary during computing changes nothing");
	rt.onComputeSucceeded(snapshot(rt.state.generation));
	assert.equal(rt.onComputeStart(), false, "ready is not a launchable phase");
	assert.equal(rt.state.phase, "ready");
});

test("§2.3: an explicit request restarts a refused controller and drops the midpoint retry; the automatic path does not", () => {
	const { rt } = runtime({ minPrecomputeGapTurns: 0 });
	rt.onComputeStart();
	rt.onComputeFailed("validation", {}, 0.7);
	assert.equal(rt.state.phase, "refused");
	assert.ok(rt.state.refusedUntilP !== undefined);
	assert.equal(rt.onComputeStart(), false, "automatic launches wait for the cooldown");
	assert.equal(rt.state.phase, "refused");
	assert.equal(rt.onComputeStart(true), true, "the user's request restarts");
	assert.equal(rt.state.phase, "computing");
	assert.equal(rt.state.refusedUntilP, undefined);
	rt.onBoundary({ type: "boundary", P: 0.95, applySafe: true, isApplyPoint: false, prechecksPassed: true, feasibility: { feasible: true, effectiveSummaryTokens: 12000, expectedGrowth: 3000, tailMax: 9000000, neededTn: 107000 }, mayCompute: false });
	rt.onBoundary({ type: "boundary", P: 0.6, applySafe: true, isApplyPoint: false, prechecksPassed: true, feasibility: { feasible: false, effectiveSummaryTokens: 12000, expectedGrowth: 3000, tailMax: 9000000, neededTn: 200000 }, mayCompute: true });
	assert.equal(rt.state.phase, "computing");
});

test("§3.2: the window anchor is set when a snapshot becomes ready and cleared with it", () => {
	const { rt } = runtime({ minPrecomputeGapTurns: 0 });
	rt.onBoundary({ type: "boundary", P: 0.7, applySafe: true, isApplyPoint: false, prechecksPassed: true, feasibility: { feasible: true, effectiveSummaryTokens: 12000, expectedGrowth: 3000, tailMax: 9000000, neededTn: 107000 }, mayCompute: true });
	assert.equal(rt.windowAnchor, undefined);
	rt.onComputeSucceeded(snapshot(rt.state.generation), { computeMs: 12, readyAtTokens: 431_000 });
	assert.equal(rt.windowAnchor, 431_000);
	rt.onDiscarded("dropped");
	assert.equal(rt.windowAnchor, undefined);
	rt.policyOverride = { precomputeRatio: 0.85, applyRatio: 0.97, refusedCooldownTurns: 15, degradeAfterRefusals: 3, minPrecomputeGapTurns: 3 };
	rt.onBoundary({ type: "boundary", P: 0.86, applySafe: true, isApplyPoint: false, prechecksPassed: true, feasibility: { feasible: true, effectiveSummaryTokens: 12000, expectedGrowth: 3000, tailMax: 9000000, neededTn: 107000 }, mayCompute: true });
	assert.equal(rt.state.phase, "computing", "the derived start point replaces the configured ratio");
});
