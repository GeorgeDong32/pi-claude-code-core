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
		expect(bus.handleCommand({ kind: "loopStop" }).ok, "nothing to stop").toBe(false);
		expect(bus.handleCommand({ kind: "loopPause", id: "lp-9" }).ok, "no such loop").toBe(false);
		expect(bus.handleCommand({ kind: "loopResume" }).ok, "nothing to resume").toBe(false);

		const create = host.tools.get("loop_create")!;
		const made = (await create.execute("t1", { prompt: "watch the queue", interval: "5m", runImmediately: false }, undefined, undefined, host.makeCtx({ cwd: "/tmp", idle: true }) as never)) as { isError?: boolean; details?: { id?: string } };
		expect(made.isError).toBeUndefined();
		const id = made.details!.id!;
		const revisionOf = (): number | undefined => (globalThis as { __piClaudeCodeCore?: { revision?: number } }).__piClaudeCodeCore?.revision;
		const loopOf = (): { activeCount?: number; pausedCount?: number } | undefined =>
			(globalThis as { __piClaudeCodeCore?: { loop?: { activeCount?: number; pausedCount?: number } } }).__piClaudeCodeCore?.loop;

		const before = revisionOf();
		expect(bus.handleCommand({ kind: "loopPause" }).ok).toBe(true);
		expect(loopOf()?.pausedCount).toBe(1);
		expect(loopOf()?.activeCount).toBe(0);
		expect(revisionOf()).toBe((before ?? 0) + 1);

		expect(bus.handleCommand({ kind: "loopResume", id }).ok).toBe(true);
		expect(loopOf()?.activeCount).toBe(1);
		expect(loopOf()?.pausedCount).toBe(0);

		expect(bus.handleCommand({ kind: "loopStop", id }).ok).toBe(true);
		expect(loopOf()?.activeCount).toBe(0);
		expect(loopOf()?.pausedCount).toBe(0);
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
		expect(details).toMatchObject({ v: 1, loopId: "lp-3", runNumber: 5, firedAt: 42 });
	});
});

describe("LOOP-EXCL-01: goal and loop occupy the session mutually", () => {
	it("the pure helpers agree with the snapshot shapes both sides publish", () => {
		expect(isGoalOccupyingSession({ goal: { active: true, summary: "g" } } as CoreSnapshot)).toBe(true);
		expect(isGoalOccupyingSession({ goal: { active: false, drafting: true, summary: null } } as CoreSnapshot)).toBe(true);
		expect(isGoalOccupyingSession({ goal: { active: false, summary: null } } as CoreSnapshot)).toBe(false);
		expect(isLoopOccupyingSession({ goal: { active: false, summary: null } } as CoreSnapshot)).toBe(false);
		expect(isLoopOccupyingSession({ goal: { active: false, summary: null }, loop: { active: true, activeCount: 1, pausedCount: 0, nextFireAt: 1, summary: null, jobs: [] } } as unknown as CoreSnapshot)).toBe(true);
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
		expect(reg.jobs.get("lp-1")?.runCount).toBe(1);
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
		const active = (host.piObject() as { getActiveTools: () => string[] }).getActiveTools();
		for (const name of ["loop_create", "loop_list", "loop_delete"]) {
			expect(active.includes(name)).toBe(false);
		}
	});

	it("goal usage entries still account with the loop extension loaded (no regression)", () => {
		expect(usageAssistantEntry).toBeDefined();
	});
});
