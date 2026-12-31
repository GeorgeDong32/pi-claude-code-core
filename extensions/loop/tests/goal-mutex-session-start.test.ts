import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { FakeHost, clearCoreGlobals, restoreCoreGlobals, snapshotCoreGlobals } from "../../../test/contracts/fake-host.ts";
import { coreBus, resetCoreBusForTests } from "../../bus.ts";
import coreExtension from "../../index.ts";
import goalExtension from "../../goal/goal.ts";
import { createGoal } from "../../goal/goal-record.ts";
import { writeActiveGoalFile } from "../../goal/storage/goal-files.ts";
import { LOOP_MUTEX_MESSAGE } from "../../../lib/session-exclusivity.ts";
import { createLoopScheduler } from "../scheduler.ts";
import { loopRegistry } from "../registry.ts";
import { ManualClock, freshRegistry } from "./support/harness.ts";

let prevHome: string | undefined;
let globalsSnapshot: Record<string, unknown>;

test.beforeEach(() => {
	globalsSnapshot = snapshotCoreGlobals();
	clearCoreGlobals();
	resetCoreBusForTests();
	prevHome = process.env.HOME;
});

test.afterEach(() => {
	if (prevHome === undefined) delete process.env.HOME;
	else process.env.HOME = prevHome;
	restoreCoreGlobals(globalsSnapshot);
});

interface Scene {
	host: FakeHost;
	ctx: Record<string, unknown>;
	cwd: string;
	home: string;
	cleanup: () => void;
}

function occupyLoop(): void {
	freshRegistry();
	const clock = new ManualClock();
	const scheduler = createLoopScheduler({
		clock,
		ui: { sync: () => {}, clear: () => {}, stop: () => {}, dispose: () => {} },
		api: { sendMessage: () => {}, sendUserMessage: () => {} },
		notify: () => {},
		publish: (loop) => {
			coreBus().publish({ loop });
		},
		hasBlockingGoal: () => false,
		isSubagentChild: () => false,
	});
	scheduler.handleSessionStart({ type: "session_start", reason: "startup" }, { cwd: "/tmp", hasUI: false } as never);
	scheduler.createJob({
		prompt: "check ci",
		plan: { kind: "interval", intervalMs: 300_000, schedule: "every 5m", humanSchedule: "every 5m" },
		recurring: true,
		runImmediately: false,
	}, null);
}

function drainLoopMutexWarnings(): Array<{ level: string; msg: string }> {
	const queue = (coreBus().snapshot().notifications ?? []) as Array<{ id: number; level: string; msg: string }>;
	return queue.filter((n) => n.msg === LOOP_MUTEX_MESSAGE).map(({ level, msg }) => ({ level, msg }));
}

function goalKinds(host: FakeHost): string[] {
	return host.sentMessages
		.map((m) => m.message as { customType?: string; details?: { kind?: string } })
		.filter((m) => m.customType === "pi-goal-event")
		.map((m) => m.details?.kind ?? "?");
}

function scene(status: "active" | "paused", confirmAnswer: boolean): Scene {
	const home = mkdtempSync(join(tmpdir(), "loop-mutex-home-"));
	process.env.HOME = home;
	const cwd = mkdtempSync(join(tmpdir(), "loop-mutex-proj-"));
	const host = new FakeHost();
	goalExtension(host.asPi(), {} as never);
	const base = host.makeCtx({ cwd, ui: true, idle: true });
	const ctx = {
		...base,
		ui: { ...(base as { ui: Record<string, unknown> }).ui, confirm: async () => confirmAnswer },
	};
	const record = createGoal({ objective: "Ship it:\n[C1] first criterion", autoContinue: false }, Date.UTC(2026, 11, 30));
	writeActiveGoalFile({ cwd }, { ...record, status });
	return {
		host,
		ctx,
		cwd,
		home,
		cleanup: () => {
			rmSync(home, { recursive: true, force: true });
			rmSync(cwd, { recursive: true, force: true });
		},
	};
}

test("AC-09: a resume-confirm of a paused goal is refused while loops occupy the session", async () => {
	occupyLoop();
	const f = scene("paused", true);
	try {
		await f.host.fire("session_start", { reason: "resume" }, f.ctx);
		assert.ok(!goalKinds(f.host).includes("active"), "the paused goal stayed paused: no activation");
		const warnings = drainLoopMutexWarnings();
		assert.ok(warnings.length >= 1, "the declined resume warned about the occupied session");
		assert.ok(warnings.every((w) => w.level === "warning"));
	} finally {
		f.cleanup();
	}
});

test("AC-09: session_start with a focused goal warns and skips the adoption continuation while loops occupy", async () => {
	occupyLoop();
	const f = scene("active", false);
	try {
		await f.host.fire("session_start", { reason: "resume" }, f.ctx);
		const warnings = drainLoopMutexWarnings();
		assert.equal(warnings.length, 1, "the occupied-session guard warned once");
		assert.equal(warnings[0]!.level, "warning");
	} finally {
		f.cleanup();
	}
});

test("F5: across /reload the loop channel republishes before goal session_start — mutex holds", async () => {
	freshRegistry();
	const reg = loopRegistry();
	const now = Date.now();
	reg.jobs.set("lp-1", {
		id: "lp-1",
		kind: "interval",
		prompt: "check ci",
		schedule: "every 5m",
		intervalMs: 300_000,
		recurring: true,
		status: "active",
		createdAt: now,
		expiresAt: now + 7 * 86_400_000,
		nextFireAt: now + 300_000,
		lastFiredAt: null,
		due: false,
		runCount: 0,
		consecutiveErrors: 0,
	});
	reg.nextId = 2;

	const home = mkdtempSync(join(tmpdir(), "loop-mutex-home-"));
	process.env.HOME = home;
	const cwd = mkdtempSync(join(tmpdir(), "loop-mutex-proj-"));
	const record = createGoal({ objective: "Ship it:\n[C1] first criterion", autoContinue: true }, Date.UTC(2026, 11, 30));
	writeActiveGoalFile({ cwd }, { ...record, status: "active" });
	const host = new FakeHost();
	await coreExtension(host.asPi());
	const ctx = host.makeCtx({ cwd, ui: true, idle: true, sessionId: "sess-reload-mutex" });
	try {
		await host.fire("session_start", { type: "session_start", reason: "reload" }, ctx);
		assert.equal(loopRegistry().jobs.has("lp-1"), true, "the loop survived the reload");
		assert.equal(coreBus().snapshot().loop?.activeCount, 1, "loop state republished before goal read it");
		const warnings = drainLoopMutexWarnings();
		assert.ok(warnings.length >= 1, "goal saw the occupying loop and warned");
		await new Promise((resolve) => setTimeout(resolve, 150));
		const checkpoints = host.sentMessages.filter((m) => {
			const msg = m.message as { customType?: string; details?: { kind?: string } };
			return msg.customType === "pi-goal-event" && msg.details?.kind === "checkpoint";
		});
		assert.equal(checkpoints.length, 0, "no continuation checkpoint was dispatched while a loop occupies");
	} finally {
		await host.fire("session_shutdown", { type: "session_shutdown", reason: "quit" }, ctx);
		rmSync(home, { recursive: true, force: true });
		rmSync(cwd, { recursive: true, force: true });
	}
});
