import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
	aggregate,
	contextTokensOf,
	cutView,
	extractSession,
	isThresholdCompaction,
	parseSessionFile,
	selfCheck,
	sessionThreshold,
	simulateSession,
	SCHEMES,
	summaryLatencyMs,
	windowStartTs,
} from "../../scripts/compaction-replay.mjs";
import { DEFAULT_COMPACTION_CORE_SETTINGS } from "../../extensions/compaction/settings.ts";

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

	it("INV-7: the replay script source emits no per-session identifiers", () => {
		const source = readFileSync(join(__dirname, "..", "..", "scripts", "compaction-replay.mjs"), "utf-8");
		expect(source).not.toMatch(/files:\s*\[.*file/);
		expect(source).toContain("aggregates only");
	});
});

describe("replay fidelity (2026-12-06 fixes)", () => {
	const tn = 500_000;

	it("rate-adaptive starts a slow session no earlier than a fast one, never below the precompute line", () => {
		const slow = SCHEMES["rate-adaptive"](tn, DEFAULT_COMPACTION_CORE_SETTINGS, 1_000, 110_000);
		const fast = SCHEMES["rate-adaptive"](tn, DEFAULT_COMPACTION_CORE_SETTINGS, 200_000, 110_000);
		expect(fast).toBeGreaterThanOrEqual(0.6 * tn);
		expect(slow).toBeGreaterThanOrEqual(fast);
		expect(slow).toBeLessThanOrEqual(tn);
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
		const readyAt = 10_000 + 0.5 * 0.4 * 225_000;
		expect(result.savedBlockingMs).toBe(90_000 - (readyAt - 40_000));
		expect(result.computesWasted).toBe(0);
	});

	it("a draft that becomes ready on the crossing turn itself is supplied with no blocking", () => {
		const result = simulateSession(crossingFixture([0, 30_000, 50_000, 55_000]), 250_000, "fixed-lead-25k");
		expect(result.crossings).toBe(1);
		expect(result.crossingOutcomes.fallbackSupply).toBe(1);
		expect(result.savedBlockingMs).toBe(90_000);
		expect(result.computesWasted).toBe(0);
	});
});
