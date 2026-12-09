import { describe, expect, it } from "vitest";
import { fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall } from "@earendil-works/pi-ai";
import { createCompactionHost } from "./support/compaction-host.ts";
import { COMPACTION_METRICS_ENTRY_TYPE } from "../../extensions/compaction/metrics.ts";

const AGGRESSIVE = {
	targetPostRatio: 0.5,
	precomputeRatio: 0.63,
	applyRatio: 0.7,
	summaryTokenEstimate: 200,
	keepSlackTokens: 1500,
	fallbackDeadlineMs: 150,
	refusedCooldownTurns: 0,
	minPrecomputeGapTurns: 0,
};
const PI_SMALL = { compaction: { enabled: true, reserveTokens: 2000, keepRecentTokens: 100 } };
const grow = (mass: number) => [
	fauxAssistantMessage([fauxText("inspecting"), fauxToolCall("sc_probe_tool", { value: "r".repeat(mass) })], { stopReason: "toolUse" }),
	fauxAssistantMessage(`closing notes for this run — ${"n".repeat(560)}`),
];
const summaries = () => [
	fauxAssistantMessage(`## History\n- SECRET-NARRATIVE-MARKER ${"h".repeat(400)}\n\n## State\n- stable`),
	fauxAssistantMessage(`# P\n${"p".repeat(200)}`),
];
const telemetryEntries = (host: { sessionManager: { getBranch: () => Array<unknown> } }) =>
	host.sessionManager
		.getBranch()
		.filter((e) => (e as { type?: string }).type === "custom" && (e as { customType?: string }).customType === COMPACTION_METRICS_ENTRY_TYPE);
const isOutcome = (entry: unknown) => (entry as { data?: { event?: string } }).data?.event === "outcome";

describe("C6: off mode + INV-7 telemetry hygiene", () => {
	it("mode:'off' — zero controller writes: no telemetry entries, no ccCore compactions", async () => {
		const host = await createCompactionHost({
			model: { contextWindow: 6000, maxTokens: 8000 },
			settingsOverrides: PI_SMALL,
			controllerSettings: { ...AGGRESSIVE, mode: "off" },
			envMode: null,
			probe: { registerTestTool: true },
		});
		try {
			host.faux.setResponses([
				...grow(600),
				...grow(3000).slice(0, 1),
				...summaries(),
				fauxAssistantMessage(`closing notes for this run — ${"n".repeat(560)}`),
				fauxAssistantMessage(`final answer with substance — ${"f".repeat(1200)}`),
			]);
			await host.session.prompt("one");
			await host.session.prompt("two");
			await host.session.prompt("three");
			expect(telemetryEntries(host).length).toBe(0);
			const ccCoreCompactions = host.sessionManager
				.getBranch()
				.filter((e) => e.type === "compaction")
				.filter((e) => (e as { details?: { ccCore?: unknown } }).details?.ccCore !== undefined);
			expect(ccCoreCompactions.length).toBe(0);
		} finally {
			host.cleanup();
		}
	});

	it("D2 (2026-11-10 review D): mode:'off' + a native INVALID summary — the FB-08 audit writes nothing either (G5)", async () => {
		const host = await createCompactionHost({
			model: { contextWindow: 6000, maxTokens: 1000, reasoning: true },
			settingsOverrides: { compaction: { enabled: true, reserveTokens: 3000, keepRecentTokens: 300 } },
			controllerSettings: { ...AGGRESSIVE, mode: "off" },
			envMode: null,
			probe: {},
		});
		try {
			host.faux.setResponses([
				fauxAssistantMessage("x".repeat(12000)),
				fauxAssistantMessage([fauxThinking("only thoughts"), fauxText("")], { stopReason: "stop" }),
			]);
			await host.session.prompt("grow then summarize nothing");
			const native = host.sessionManager.getBranch().filter((e) => e.type === "compaction");
			expect(native.length).toBe(1);
			expect((native[0] as { fromHook?: boolean }).fromHook).toBeFalsy();
			expect(telemetryEntries(host).length).toBe(0);
		} finally {
			host.cleanup();
		}
	});

	it("INV-7: telemetry entries never contain the summary narrative (sentinel marker)", async () => {
		const host = await createCompactionHost({
			model: { contextWindow: 6000, maxTokens: 8000 },
			settingsOverrides: PI_SMALL,
			controllerSettings: AGGRESSIVE,
			probe: { registerTestTool: true },
		});
		try {
			host.faux.setResponses([
				...grow(600),
				...grow(3000).slice(0, 1),
				...summaries(),
				fauxAssistantMessage(`closing notes for this run — ${"n".repeat(560)}`),
				fauxAssistantMessage(`final answer with substance — ${"f".repeat(1200)}`),
			]);
			await host.session.prompt("one");
			await host.session.prompt("two");
			await host.session.prompt("three");
			const drafts = host.sessionManager
				.getBranch()
				.filter((e) => e.type === "compaction" && (e as { details?: { ccCore?: { origin?: string } } }).details?.ccCore?.origin === "precompute");
			expect(drafts.length).toBe(1);
			for (const entry of telemetryEntries(host)) {
				expect(JSON.stringify(entry)).not.toContain("SECRET-NARRATIVE-MARKER");
			}
		} finally {
			host.cleanup();
		}
	});

	it("SC-MET-01: shadow retains native audit but writes no runtime metric entries", async () => {
		const host = await createCompactionHost({
			model: { contextWindow: 6000, maxTokens: 1000, reasoning: true },
			settingsOverrides: { compaction: { enabled: true, reserveTokens: 3000, keepRecentTokens: 300 } },
			controllerSettings: { ...AGGRESSIVE, mode: "shadow" },
			envMode: null,
		});
		try {
			host.faux.setResponses([
				fauxAssistantMessage("x".repeat(12000)),
				fauxAssistantMessage([fauxThinking("only thoughts"), fauxText("")], { stopReason: "stop" }),
			]);
			await host.session.prompt("native invalid summary in passive mode");
			const entries = telemetryEntries(host);
			// The native-summary audit rides the merged log as an outcome row (W-C5); no phase metric is written in shadow.
			expect(entries.filter(isOutcome).length).toBeGreaterThanOrEqual(1);
			expect(entries.filter((entry) => !isOutcome(entry))).toHaveLength(0);
		} finally {
			host.cleanup();
		}
	});
});
