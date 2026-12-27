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
