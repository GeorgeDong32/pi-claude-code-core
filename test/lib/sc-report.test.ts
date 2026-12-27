import { describe, expect, it } from "vitest";
import { buildScReport, percentile, renderScReport, summarizeScReport } from "../../scripts/sc-report.mjs";

const phase = (event: string, data: Record<string, unknown>) => ({ type: "custom", customType: "cc-core-compaction-metrics", timestamp: data.at ?? 0, data: { v: 1, event, ...data } });
const outcome = (data: Record<string, unknown>) => ({ type: "custom", customType: "cc-core-compaction", timestamp: data.at ?? 0, data: { v: 1, ...data } });
const user = (timestamp: number) => ({ type: "message", timestamp, message: { role: "user", content: "hi" } });

describe("SC §4 backtest report (scripts/sc-report.mjs)", () => {
	it("percentile picks the nearest-rank value and ignores non-finite samples", () => {
		expect(percentile([], 0.5)).toBeNull();
		expect(percentile([5, NaN, 1, 3], 0.5)).toBe(3);
		expect(percentile([1, 2, 3, 4, 5], 0.9)).toBe(5);
	});

	it("reports reuse, latency, interval, sizes, cold/hot and suggested thresholds per model", () => {
		const entries = [
			{ type: "model_change", provider: "p", modelId: "m-a" },
			user(0),
			user(10),
			phase("compute-start", { cycleId: "c1", tokens: 400_000, at: 1_000 }),
			{ type: "usage", kind: "compaction", usage: { input: 200_000, output: 5_000, cacheRead: 0 } },
			phase("compute-ready", { cycleId: "c1", tokens: 410_000, at: 150_000, elapsedMs: 149_000 }),
			user(151_000),
			phase("proposal", { cycleId: "c1", proposalId: "p1", tokens: 460_000, tn: 500_000, estPostTokens: 100_000, commitReason: "task-end", at: 200_000 }),
			phase("applied", { cycleId: "c1", proposalId: "p1", tokens: 460_000, tn: 500_000, estPostTokens: 100_000, elapsedMs: 12, at: 200_100 }),
			outcome({ outcome: "applied", origin: "precompute", proposalId: "p1", computeMs: 149_000, summaryChars: 4_000, at: 200_110 }),
			{ type: "compaction", summary: "x".repeat(4_000), timestamp: 200_120 },
			user(300_000),
			user(400_000),
			{ type: "model_change", provider: "p", modelId: "m-b" },
			phase("compute-start", { cycleId: "c2", tokens: 420_000, at: 500_000 }),
			phase("compute-ready", { cycleId: "c2", tokens: 430_000, at: 600_000 }),
			outcome({ outcome: "refused", origin: "precompute", reason: "validation", at: 600_100 }),
		];
		const rows = summarizeScReport(buildScReport([{ file: "s", entries }]));
		expect(rows.map((row) => row.model)).toEqual(["p/m-a", "p/m-b"]);
		const [a, b] = rows;
		expect(a).toMatchObject({
			cycles: 1, applied: 1, refused: 0, reuseRate: 1,
			computeMs: { p50: 149_000, p90: 149_000 },
			applyMs: { p50: 12 },
			waitedMs: { p50: 50_100 },
			summaryTokens: { p50: 1_000, p90: 1_000 },
			keptTokens: { p50: 100_000 },
			regionTokensP50: 360_000,
			postRatioP90: 0.2,
			coldHot: { coldP50: 205_000, hotP50: 720_000, ratioP50: 3.51 },
			commitReasons: { "task-end": 1 },
			suggested: { summaryTokenEstimate: 1_000, targetPostRatio: 0.3, precomputeRatio: 0.92, applyRatio: 0.976 },
		});
		expect(a.interval).toEqual({ turnsP50: null, tokensP50: null, minutesP50: null });
		expect(b).toMatchObject({ cycles: 1, applied: 0, refused: 1, reuseRate: 0 });
		expect(b.suggested).toBeNull();
		const text = renderScReport(rows);
		expect(text).toContain("== p/m-a: 1 cycles · applied 1 · refused 0");
		expect(text).toContain("suggested thresholds:");
	});

	it("measures the interval between consecutive compactions in turns, tokens and minutes", () => {
		const entries = [
			phase("compute-start", { cycleId: "c1", tokens: 400_000, at: 0 }),
			phase("proposal", { cycleId: "c1", proposalId: "p1", tokens: 460_000, tn: 500_000, estPostTokens: 100_000 }),
			phase("applied", { cycleId: "c1", proposalId: "p1", tokens: 460_000, tn: 500_000, estPostTokens: 100_000, at: 10 }),
			user(20), user(30), user(40),
			phase("compute-start", { cycleId: "c2", tokens: 420_000, at: 3_600_000 }),
			phase("proposal", { cycleId: "c2", proposalId: "p2", tokens: 470_000, tn: 500_000, estPostTokens: 110_000 }),
			phase("applied", { cycleId: "c2", proposalId: "p2", tokens: 470_000, tn: 500_000, estPostTokens: 110_000, at: 3_600_010 }),
		];
		const [row] = summarizeScReport(buildScReport([{ file: "s", entries }]));
		expect(row.interval).toEqual({ turnsP50: 3, tokensP50: 320_000, minutesP50: 60 });
		expect(row.coldHot.ratioP50).toBeNull();
	});
});
