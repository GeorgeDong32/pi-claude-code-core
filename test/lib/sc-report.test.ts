import { describe, expect, it } from "vitest";
import { buildScReport, percentile, renderScReport, summarizeScReport } from "../../scripts/sc-report.mjs";

const phase = (event: string, data: Record<string, unknown>) => ({ type: "custom", customType: "cc-core-compaction-metrics", timestamp: 0, data: { v: 1, at: 0, ...data, event } });
const outcome = (data: Record<string, unknown>) => ({ type: "custom", customType: "cc-core-compaction-metrics", timestamp: 0, data: { v: 1, at: 0, event: "outcome", ...data } });
const legacyOutcome = (data: Record<string, unknown>) => ({ type: "custom", customType: "cc-core-compaction", timestamp: 0, data: { v: 1, at: 0, ...data } });
const user = () => ({ type: "message", timestamp: 0, message: { role: "user", content: "hi" } });
const assistant = (model: string, usage?: { input: number; cacheRead: number }) => ({ type: "message", timestamp: 0, message: { role: "assistant", provider: "p", model, content: [{ type: "text", text: "ok" }], ...(usage ? { usage } : {}) } });
const readCall = (id: string, path: string, turnText: string) => ({ type: "message", timestamp: 0, message: { role: "assistant", provider: "p", model: "m-a", content: [{ type: "toolCall", id, name: "read", arguments: { path, offset: 1, limit: 400 } }], stopReason: "toolUse" } });
const readResult = (id: string, lines: number) => ({ type: "message", timestamp: 0, message: { role: "toolResult", toolCallId: id, toolName: "read", content: [{ type: "text", text: Array.from({ length: lines }, () => "x".repeat(60)).join("\n") }], isError: false } });

describe("SC §5.2 backtest report (scripts/sc-report.mjs)", () => {
	it("percentile picks the nearest-rank value and ignores non-finite samples", () => {
		expect(percentile([], 0.5)).toBeNull();
		expect(percentile([5, NaN, 1, 3], 0.5)).toBe(3);
		expect(percentile([1, 2, 3, 4, 5], 0.9)).toBe(5);
	});

	it("counts refusals and their reasons from both outcome entry types, waits, natural boundaries and split turns", () => {
		const entries = [
			{ type: "model_change", provider: "p", modelId: "m-a" },
			assistant("m-a", { input: 100, cacheRead: 300_000 }),
			phase("compute-start", { cycleId: "c1", tokens: 400_000, at: 1_000 }),
			phase("compute-ready", { cycleId: "c1", tokens: 410_000, at: 150_000 }),
			phase("proposal", { cycleId: "c1", proposalId: "p1", tokens: 460_000, tn: 500_000, estPostTokens: 100_000, commitReason: "task-end", cutClass: "user", at: 200_000 }),
			phase("applied", { cycleId: "c1", proposalId: "p1", tokens: 460_000, tn: 500_000, estPostTokens: 100_000, at: 200_100 }),
			outcome({ outcome: "applied", origin: "precompute", proposalId: "p1", computeMs: 149_000, summaryChars: 4_000, tokensAfter: 98_000 }),
			{ type: "compaction", summary: "## History\n- x\n\n## State", tokensBefore: 460_000 },
			assistant("m-a", { input: 50, cacheRead: 97_950 }),
			phase("compute-start", { cycleId: "c2", tokens: 420_000, at: 500_000 }),
			outcome({ outcome: "refused", origin: "precompute", cycleId: "c2", reason: "ledger-self-check-failed", failures: ["ledger:self-check"], at: 600_000 }),
			phase("compute-start", { cycleId: "c3", tokens: 430_000, at: 700_000 }),
			phase("compute-ready", { cycleId: "c3", tokens: 440_000, at: 800_000 }),
			phase("proposal", { cycleId: "c3", proposalId: "p3", tokens: 470_000, tn: 500_000, estPostTokens: 110_000, commitReason: "forced", at: 900_000 }),
			phase("applied", { cycleId: "c3", proposalId: "p3", tokens: 470_000, tn: 500_000, estPostTokens: 110_000, at: 900_100 }),
			legacyOutcome({ outcome: "applied", origin: "precompute", computeMs: 90_000, summaryChars: 3_000 }),
			{ type: "compaction", summary: "## Turn Context (split turn)\n- still mid loop", tokensBefore: 470_000 },
			phase("fallback-start", { attemptId: "f1", reason: "threshold", at: 950_000 }),
			phase("fallback-end", { attemptId: "f1", reason: "threshold", elapsedMs: 150_000, at: 1_100_000 }),
		];
		const [row] = summarizeScReport(buildScReport({ sessions: [{ file: "s", entries }], obsSessions: new Set() }));
		expect(row.model).toBe("p/m-a");
		expect(row.cycles).toEqual({ started: 3, applied: 2, refused: 1, fellThrough: 0, refusedRate: 33.3 });
		expect(row.refusalReasons).toEqual({ "ledger-self-check-failed": 1 });
		expect(row.refusalFailures).toEqual({ "ledger:self-check": 1 });
		expect(row.waits.readyHeld).toEqual({ count: 2, p50Ms: 50_100, p90Ms: 100_100 });
		expect(row.waits.blocking).toEqual({ count: 1, p50Ms: 150_000, p90Ms: 150_000, failed: 0, reasons: { threshold: 1 } });
		expect(row.naturalBoundary).toEqual({ natural: 1, total: 2, rate: 50 });
		expect(row.splitTurns).toEqual({ count: 1, of: 2, rate: 50 });
		expect(row.cutClass).toEqual({ user: 1 });
		expect(row.postTokens).toEqual({ p50: 98_000, p90: 110_000 });
		expect(row.summaryTokens).toEqual({ p50: 12, p90: 1_000 });
		const text = renderScReport([row]);
		expect(text).toContain("refused 1 (33.3%)");
		expect(text).toContain("natural boundary 50% (1/2)");
		expect(text).not.toContain("suggested");
	});

	it("repeated reads and the OBS re-read rate follow the research definition", () => {
		const big = 200;
		const entries: Array<Record<string, unknown>> = [{ type: "session", id: "sid-1" }, { type: "model_change", provider: "p", modelId: "m-a" }];
		for (let i = 0; i < 40; i += 1) entries.push(assistant("m-a"));
		entries.splice(2, 0, readCall("r1", "/a.ts", ""), readResult("r1", big));
		entries.splice(6, 0, readCall("r2", "/a.ts", ""), readResult("r2", big));
		entries.splice(12, 0, readCall("r3", "/b.ts", ""), readResult("r3", 100));
		entries.splice(20, 0, { type: "message", timestamp: 0, message: { role: "assistant", provider: "p", model: "m-a", content: [{ type: "toolCall", id: "e1", name: "edit", arguments: { path: "/b.ts" } }] } });
		entries.splice(30, 0, readCall("r4", "/b.ts", ""), readResult("r4", 100));
		const [withPack] = summarizeScReport(buildScReport({ sessions: [{ file: "s", entries }], obsSessions: new Set(["sid-1"]) }));
		expect(withPack.reads).toEqual({ total: 4, repeated: 2, rate: 50 });
		expect(withPack.reread.obs).toEqual({ packed: { n: 2, soon: 0, later: 50 }, near: { n: 0, soon: null, later: null } });
		expect(withPack.reread.noobs).toBeNull();
		const [without] = summarizeScReport(buildScReport({ sessions: [{ file: "s", entries }], obsSessions: new Set() }));
		expect(without.reread.obs).toBeNull();
		expect(without.reread.noobs).toEqual({ packed: { n: 2, soon: 0, later: 50 }, near: { n: 0, soon: null, later: null } });
	});

	it("models without compaction and without packed reads produce no block", () => {
		const rows = summarizeScReport(buildScReport({ sessions: [{ file: "s", entries: [{ type: "model_change", provider: "p", modelId: "quiet" }, assistant("quiet")] }], obsSessions: new Set() }));
		expect(rows).toEqual([]);
	});
});
