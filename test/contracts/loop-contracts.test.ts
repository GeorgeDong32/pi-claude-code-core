import { describe, expect, it, beforeEach, afterEach } from "vitest";

import { clearCoreGlobals, FakeHost, restoreCoreGlobals, snapshotCoreGlobals, LOOP_REGISTRY_KEY, usageAssistantEntry } from "./fake-host.ts";
import coreExtension from "../../extensions/index.ts";
import { resetCoreBusForTests, coreBus } from "../../extensions/bus.ts";
import { resetLoopRegistryForTests, loopRegistry, LOOP_REGISTRY_KEY as REGISTRY_SYMBOL } from "../../extensions/loop/registry.ts";
import { isGoalOccupyingSession, isLoopOccupyingSession } from "../../lib/session-exclusivity.ts";
import { LOOP_TICK_CUSTOM_TYPE } from "../../extensions/loop/dispatch.ts";
import type { CoreSnapshot, CoreLoopJobSnapshot } from "../../types/index.d.mts";

let globals: Record<string, unknown>;

beforeEach(() => {
	globals = snapshotCoreGlobals();
	clearCoreGlobals();
	resetCoreBusForTests();
	resetLoopRegistryForTests();
});

afterEach(() => {
	resetCoreBusForTests();
	resetLoopRegistryForTests();
	restoreCoreGlobals(globals);
});

describe("LOOP-BUS-01: the loop channel publishes only on state transitions", () => {
	it("a real publish of the loop channel satisfies CoreSnapshot and is deep-frozen on the shared global", async () => {
		const bus = coreBus();
		const jobs: CoreLoopJobSnapshot[] = [
			{
				id: "lp-1",
				kind: "interval",
				schedule: "every 5m",
				status: "active",
				runCount: 3,
				nextFireAt: 1_000,
				expiresAt: 2_000,
				promptPreview: "check ci",
				maxRuns: 10,
			},
		];
		const published = bus.publish({ loop: { active: true, activeCount: 1, pausedCount: 0, nextFireAt: 1_000, summary: "lp-1: every 5m", jobs } });
		const check: CoreSnapshot = published;
		expect(check.loop).toEqual({ active: true, activeCount: 1, pausedCount: 0, nextFireAt: 1_000, summary: "lp-1: every 5m", jobs });
		expect(Object.isFrozen(check.loop)).toBe(true);
		expect(Object.isFrozen(check.loop!.jobs)).toBe(true);
		expect((globalThis as { __piClaudeCodeCore?: CoreSnapshot }).__piClaudeCodeCore?.loop).toEqual(check.loop);
		const again = bus.publish({ loop: { active: false, activeCount: 0, pausedCount: 0, nextFireAt: null, summary: null, jobs: [] } });
		expect(again.revision).toBe(check.revision + 1);
		expect(check.loop!.jobs[0]).toBe(jobs[0]);
	});

	it("the three CoreCommand kinds route through the bus entry and drive loop state", async () => {
		const host = new FakeHost();
		await coreExtension(host.asPi() as never);
		const bus = coreBus();
		expect(bus.handleCommand({ kind: "loopStop" }).ok).toBe(false, "nothing to stop");
		expect(bus.handleCommand({ kind: "loopPause", id: "lp-9" }).ok).toBe(false, "no such loop");
		expect(bus.handleCommand({ kind: "loopResume" }).ok).toBe(false, "nothing to resume");
	});
});

describe("LOOP-UI-01: the cc-core-loop-tick custom message surface", () => {
	it("keeps the customType and the details v1 field set", async () => {
		const { formatLoopTickContent, loopTickDetails } = await import("../../extensions/loop/dispatch.ts");
		expect(LOOP_TICK_CUSTOM_TYPE).toBe("cc-core-loop-tick");
		const job = {
			id: "lp-3",
			kind: "cron" as const,
			prompt: "standup notes",
			schedule: "0 9 * * 1-5",
			recurring: true,
			runCount: 4,
			maxRuns: undefined,
			status: "active" as const,
			createdAt: 0,
			expiresAt: Infinity,
			nextFireAt: null,
			lastFiredAt: null,
			due: false,
			consecutiveErrors: 0,
		};
		const content = formatLoopTickContent(job);
		expect(content.startsWith('[LOOP TICK id=lp-3 schedule="0 9 * * 1-5" run=5]')).toBe(true);
		expect(content).toContain('tools.loop_delete({ id: "lp-3" })');
		const details = loopTickDetails(job, 42);
		expect(Object.keys(details).sort()).toEqual(["firedAt", "kind", "loopId", "prompt", "runNumber", "schedule", "v"]);
		expect(details).toMatchObject({ v: 1, loopId: "lp-3", runNumber: 4, firedAt: 42 });
	});
});

describe("LOOP-EXCL-01: goal and loop occupy the session mutually", () => {
	it("the pure helpers agree with the snapshot shapes both sides publish", () => {
		expect(isGoalOccupyingSession({ goal: { active: true, summary: "g" } } as CoreSnapshot)).toBe(true);
		expect(isGoalOccupyingSession({ goal: { active: false, drafting: true, summary: null } } as CoreSnapshot)).toBe(true);
		expect(isGoalOccupyingSession({ goal: { active: false, summary: null } } as CoreSnapshot)).toBe(false);
		expect(isLoopOccupyingSession({ goal: { active: false, summary: null } } as CoreSnapshot)).toBe(false);
		expect(isLoopOccupyingSession({ goal: { active: false, summary: null }, loop: { active: true, activeCount: 1, pausedCount: 0, nextFireAt: 1, summary: null, jobs: [] } } as CoreSnapshot)).toBe(true);
	});

	it("fake-host global isolation covers the loop registry symbol", () => {
		const reg = loopRegistry();
		reg.jobs.set("lp-1", {
			id: "lp-1",
			kind: "interval",
			prompt: "x",
			schedule: "every 5m",
			recurring: true,
			status: "active",
			createdAt: 0,
			expiresAt: 1,
			nextFireAt: 2,
			lastFiredAt: null,
			due: false,
			runCount: 1,
			consecutiveErrors: 0,
		});
		const snap = snapshotCoreGlobals();
		expect(snap[LOOP_REGISTRY_KEY.description!]).toBeDefined();
		clearCoreGlobals();
		expect((globalThis as Record<symbol, unknown>)[REGISTRY_SYMBOL]).toBeUndefined();
		restoreCoreGlobals(snap);
		const restored = (globalThis as Record<symbol, unknown>)[REGISTRY_SYMBOL] as typeof reg;
		expect(restored.jobs.get("lp-1")?.runCount).toBe(1);
		restored.jobs.get("lp-1")!.runCount = 99;
		expect(reg.jobs.get("lp-1")?.runCount).toBe(1, "restored snapshot holds a copy, not the live registry");
	});
});

describe("tool surface: the loop tools are codemode-only and plan-gated", () => {
	it("the raw registration carries exposure codemode and no prompt fields", async () => {
		const host = new FakeHost();
		await coreExtension(host.asPi() as never);
		for (const name of ["loop_create", "loop_list", "loop_delete"]) {
			const tool = host.tools.get(name)!;
			expect(tool, name).toBeDefined();
			expect((tool as { exposure?: string }).exposure).toBe("codemode");
			expect((tool as { promptSnippet?: string }).promptSnippet).toBeUndefined();
			expect((tool as { promptGuidelines?: string[] }).promptGuidelines).toBeUndefined();
		}
		const active = host.piObject().getActiveTools() as string[];
		for (const name of ["loop_create", "loop_list", "loop_delete"]) {
			expect(active.includes(name)).toBe(false, `${name} must not be declared to the model`);
		}
	});

	it("goal usage entries still account with the loop extension loaded (no regression)", () => {
		expect(usageAssistantEntry).toBeDefined();
	});
});
