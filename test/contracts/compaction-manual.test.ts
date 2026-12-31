import { describe, expect, it } from "vitest";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { createCompactionHost, type CompactionHost } from "./support/compaction-host.ts";

const WINDOW = { contextWindow: 60_000, maxTokens: 8_000 };
const PI = { compaction: { enabled: true, reserveTokens: 2_000, keepRecentTokens: 200 } };
const SETTINGS = {
	targetPostRatio: 0.5,
	precomputeRatio: 0.9,
	applyRatio: 0.95,
	summaryTokenEstimate: 200,
	keepSlackTokens: 1500,
	fallbackDeadlineMs: 2_000,
	refusedCooldownTurns: 0,
	minPrecomputeGapTurns: 0,
};

const grow = (mass: number) => [
	fauxAssistantMessage([fauxToolCall("sc_probe_tool", { value: "r".repeat(mass) })], { stopReason: "toolUse" }),
	fauxAssistantMessage(`closing notes ${"n".repeat(560)}`),
];
const precompute = (entry: unknown) => (entry as { details?: { ccCore?: { origin?: string } } }).details?.ccCore?.origin === "precompute";

async function waitFor(host: CompactionHost, predicate: () => boolean, ms = 3_000): Promise<boolean> {
	const until = Date.now() + ms;
	while (Date.now() < until) {
		if (predicate()) return true;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	return predicate();
}

describe("SC §2.3: background compaction on demand (SC-CMD-NOW)", () => {
	it("/smart-compact now generates in the background and commits at the next safe boundary", async () => {
		const host = await createCompactionHost({
			model: WINDOW,
			settingsOverrides: PI,
			controllerSettings: SETTINGS,
			probe: { registerTestTool: true },
		});
		try {
			host.faux.setResponses([...grow(600), ...grow(600), fauxAssistantMessage(`## History\n- ${"did the first two tasks; ".repeat(20)}\n\n## State\n- stable`), fauxAssistantMessage(`third answer ${"t".repeat(300)}`)]);
			await host.session.prompt("one");
			await host.session.prompt("two");
			expect(host.sessionManager.getBranch().filter((e) => e.type === "compaction").length).toBe(0);
			await host.session.prompt("/smart-compact now");
			const ready = await waitFor(host, () => host.sessionManager.getBranch().some((e) => (e as { type?: string; customType?: string; data?: { event?: string } }).customType === "cc-core-compaction-metrics" && (e as { data?: { event?: string } }).data?.event === "compute-ready"));
			expect(ready, "the summary is computed in the background").toBe(true);
			expect(host.sessionManager.getBranch().filter((e) => e.type === "compaction").length).toBe(0);
			await host.session.prompt("three");
			const committed = await waitFor(host, () => host.sessionManager.getBranch().some((e) => e.type === "compaction" && precompute(e)));
			expect(committed, "the ready summary commits at the next safe boundary").toBe(true);
			const branch = host.sessionManager.getBranch();
			const rows = branch.filter((e) => (e as { customType?: string }).customType === "cc-core-compaction-metrics").map((e) => (e as { data?: { event?: string; commitReason?: string; tokens?: number } }).data!);
			expect(rows.map((row) => row.event)).toContain("applied");
			expect(rows.find((row) => row.event === "applied")?.tokens).toBeLessThan(60_000 * 0.9);
		} finally {
			host.cleanup();
		}
	});
});

const metricRows = (host: CompactionHost) => host.sessionManager.getBranch()
	.filter((e) => (e as { customType?: string }).customType === "cc-core-compaction-metrics")
	.map((e) => (e as { data?: { event?: string; outcome?: string; summaryModel?: string; commitReason?: string } }).data!);
const GOOD_SUMMARY = fauxAssistantMessage(`## History\n- ${"did the first two tasks; ".repeat(20)}\n\n## State\n- stable`);

describe("SC §2.3: /smart-compact now tells the truth (SC-CMD-NOW)", () => {
	it("a refused generation resets the asap flag; a second request restarts from refused and commits", async () => {
		const host = await createCompactionHost({ model: WINDOW, settingsOverrides: PI, controllerSettings: SETTINGS, probe: { registerTestTool: true } });
		try {
			host.faux.setResponses([...grow(600), ...grow(600), fauxAssistantMessage("too short"), fauxAssistantMessage(`third answer ${"t".repeat(300)}`)]);
			await host.session.prompt("one");
			await host.session.prompt("two");
			await host.session.prompt("/smart-compact now");
			await waitFor(host, () => metricRows(host).some((_row) => host.sessionManager.getBranch().some((e) => (e as { customType?: string }).customType === "cc-core-compaction" && (e as { data?: { outcome?: string } }).data?.outcome === "refused")));
			expect(metricRows(host).filter((row) => row.event === "compute-start").length).toBe(1);
			await host.session.prompt("three");
			expect(metricRows(host).some((row) => row.event === "proposal"), "a failed on-demand generation leaves nothing pending").toBe(false);
			host.faux.setResponses([GOOD_SUMMARY, fauxAssistantMessage(`fourth answer ${"t".repeat(300)}`)]);
			await host.session.prompt("/smart-compact now");
			await waitFor(host, () => metricRows(host).some((row) => row.event === "compute-ready"));
			expect(metricRows(host).filter((row) => row.event === "compute-start").length).toBe(2);
			await host.session.prompt("four");
			const committed = await waitFor(host, () => host.sessionManager.getBranch().some((e) => e.type === "compaction" && precompute(e)));
			expect(committed).toBe(true);
		} finally {
			host.cleanup();
		}
	});

	it("an infeasible window is reported as cannot-start, never as generating", async () => {
		// A 4K keep cannot fit a 7.8K window (POL-09): once pressure passes the start point the
		// controller parks in infeasible-window, and an explicit request must say so.
		const host = await createCompactionHost({
			model: { contextWindow: 8_000, maxTokens: 2_000 },
			settingsOverrides: { compaction: { enabled: true, reserveTokens: 200, keepRecentTokens: 4_000 } },
			controllerSettings: SETTINGS,
			probe: { registerTestTool: true },
		});
		try {
			host.faux.setResponses([...grow(600), ...Array.from({ length: 6 }, () => grow(3000)).flat()]);
			for (const text of ["one", "two", "three", "four", "five", "six", "seven"]) await host.session.prompt(text);
			expect(metricRows(host).some((row) => row.event === "outcome" && row.outcome === "infeasible"), "the first boundary reports the infeasible window").toBe(true);
			const startsBefore = metricRows(host).filter((row) => row.event === "compute-start").length;
			await host.session.prompt("/smart-compact now");
			await new Promise((resolve) => setTimeout(resolve, 200));
			expect(metricRows(host).filter((row) => row.event === "compute-start").length).toBe(startsBefore);
			expect(metricRows(host).some((row) => row.event === "proposal"), "nothing was left pending").toBe(false);
		} finally {
			host.cleanup();
		}
	});
});

describe("SC §2.3: a model switch to a smaller window (SC-CMD-NOW)", () => {
	it("model_select launches on the window plan only under commitWindow auto; off keeps the static ratio", async () => {
		// Before the switch: Tn 98K, window start 57K, static start 88K — 14 turns stay below both.
		// After the switch to a 47K window: Tn 45K, window start 10.6K (reached), static start 40.5K (not).
		const run = async (commitWindow: "off" | "auto") => {
			const host = await createCompactionHost({
				model: { contextWindow: 100_000, maxTokens: 4_000 },
				settingsOverrides: { compaction: { enabled: true, reserveTokens: 2_000, keepRecentTokens: 200 } },
				controllerSettings: { ...SETTINGS, targetPostRatio: 0.6, commitWindow },
				probe: { registerTestTool: true },
			});
			try {
				host.faux.setResponses([...Array.from({ length: 14 }, () => grow(3000)).flat(), GOOD_SUMMARY]);
				for (let i = 0; i < 14; i += 1) await host.session.prompt(`turn ${i}`);
				const before = metricRows(host).filter((row) => row.event === "compute-start").length;
				const tokens = host.session.getContextUsage()?.tokens ?? 0;
				const base = host.faux.getModel() as unknown as Record<string, unknown>;
				expect(await host.session.setModel({ ...base, id: `faux-${commitWindow}`, contextWindow: 47_000 } as never)).not.toBe(false);
				await new Promise((resolve) => setTimeout(resolve, 400));
				return { before, tokens, after: metricRows(host).filter((row) => row.event === "compute-start").length };
			} finally {
				host.cleanup();
			}
		};
		const off = await run("off");
		const auto = await run("auto");
		expect(off.before).toBe(0);
		expect(off.tokens).toBeGreaterThan(11_000);
		expect(off.tokens).toBeLessThan(40_500);
		expect(off.after, "commitWindow off: the static ratio decides, nothing starts").toBe(0);
		expect(auto.before).toBe(0);
		expect(auto.after, "commitWindow auto: the switch puts the context past the window start").toBe(1);
	});

	it("the pre-switch model writes only the first summary; the next one uses the current model", async () => {
		const host = await createCompactionHost({ model: WINDOW, settingsOverrides: PI, controllerSettings: SETTINGS, probe: { fakeBash: () => ({ text: "(no output)" }) } });
		try {
			const bigTurns = (n: number) => Array.from({ length: n }, () => grow(3000)).flat();
			host.faux.setResponses([...bigTurns(4), GOOD_SUMMARY, ...grow(600), ...bigTurns(3), GOOD_SUMMARY, fauxAssistantMessage("final")]);
			for (const text of ["one", "two", "three", "four"]) await host.session.prompt(text);
			const base = host.faux.getModel() as unknown as Record<string, unknown>;
			expect(await host.session.setModel({ ...base, id: "faux-small", contextWindow: 18_000 } as never)).not.toBe(false);
			await host.session.prompt("/smart-compact now");
			await waitFor(host, () => metricRows(host).filter((row) => row.event === "compute-ready").length >= 1);
			await host.session.prompt("five");
			await waitFor(host, () => host.sessionManager.getBranch().some((e) => e.type === "compaction" && precompute(e)));
			for (const text of ["six", "seven", "eight"]) await host.session.prompt(text);
			await host.session.prompt("/smart-compact now");
			const ready = await waitFor(host, () => metricRows(host).filter((row) => row.event === "compute-ready").length >= 2);
			expect(ready).toBe(true);
			expect(metricRows(host).filter((row) => row.event === "compute-ready").map((row) => row.summaryModel)).toEqual(["faux/faux-1", "faux/faux-small"]);
		} finally {
			host.cleanup();
		}
	});
});
