import { describe, expect, it, vi } from "vitest";
import { appendSessionUsage, withUsageRecording } from "../../lib/usage-report.ts";

describe("appendSessionUsage", () => {
	const message = { provider: "p", model: "m", usage: { input: 10, output: 5, cost: { total: 0.01 } } };

	it("hands the response to sessionManager.appendUsage with kind and note", () => {
		const appendUsage = vi.fn();
		expect(appendSessionUsage({ sessionManager: { appendUsage } }, "classifier", message, "bash")).toBe(true);
		expect(appendUsage).toHaveBeenCalledWith("classifier", "p", "m", message.usage, "bash");
	});

	it("is a no-op on a host without appendUsage (pi < 1.8) or on a response without usage", () => {
		expect(appendSessionUsage({ sessionManager: {} }, "classifier", message)).toBe(false);
		expect(appendSessionUsage({}, "classifier", message)).toBe(false);
		expect(appendSessionUsage({ sessionManager: { appendUsage: vi.fn() } }, "classifier", { provider: "p" })).toBe(false);
	});
});

describe("withUsageRecording", () => {
	it("reports every complete() response and forwards everything else", async () => {
		const response = { provider: "p", model: "m", usage: { input: 1, output: 2 } };
		const complete = vi.fn(async (..._args: unknown[]) => response);
		const registry = { complete, find: (provider: string) => ({ provider }) };
		const seen: unknown[] = [];
		const recorded = withUsageRecording(registry, (m) => seen.push(m));
		expect(recorded.find("x")).toEqual({ provider: "x" });
		expect(await recorded.complete("a", {}, {})).toBe(response);
		expect(seen).toEqual([response]);
		expect(complete).toHaveBeenCalledWith("a", {}, {});
	});
});
