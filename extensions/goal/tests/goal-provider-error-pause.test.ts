import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import goalExtension from "../goal.ts";
import { writeActiveGoalFile, readActiveGoalFiles } from "../storage/goal-files.ts";
import { createGoal } from "../goal-record.ts";
import { FakeHost } from "../../../test/contracts/fake-host.ts";
import { coreBus, resetCoreBusForTests } from "../../bus.ts";

interface Fixture {
	cwd: string;
	host: FakeHost;
	ctx: Record<string, unknown>;
	diskGoal: () => ReturnType<typeof readActiveGoalFiles>[number] | undefined;
	continuationCount: () => number;
	notifications: () => string[];
	cleanup: () => void;
}

function setup(): Fixture {
	resetCoreBusForTests();
	const cwd = mkdtempSync(path.join(tmpdir(), "pi-goal-errpause-"));
	const host = new FakeHost();
	goalExtension(host.asPi());
	const ctx = host.makeCtx({ cwd, ui: true, sessionEntries: [], idle: true });
	return {
		cwd,
		host,
		ctx,
		diskGoal: () => readActiveGoalFiles({ cwd })[0],
		continuationCount: () =>
			host.sentMessages.filter((m) => {
				const record = m.message as { customType?: string; content?: unknown };
				return record.customType === "pi-goal-event" && String(record.content ?? "").includes("pi_goal_continuation");
			}).length,
		notifications: () =>
			(coreBus().snapshot().notifications ?? []).map((n) => String(n.msg ?? "")),
		cleanup: () => rmSync(cwd, { recursive: true, force: true }),
	};
}

function diskGoal(cwd: string, objective: string): void {
	writeActiveGoalFile({ cwd }, createGoal({ objective, autoContinue: true }, Date.UTC(2026, 10, 14)));
}

function runEnd(stopReason: string, errorMessage?: string): unknown {
	return {
		messages: [
			{
				role: "assistant",
				content: [{ type: "text", text: "…working…" }],
				usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
				stopReason,
				...(errorMessage !== undefined ? { errorMessage } : {}),
				timestamp: Date.now(),
			},
		],
	};
}

const PROVIDER_ERROR = "429 quota exceeded: rate limit reached for requests";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
async function settle(f: Fixture, dispatched?: number): Promise<void> {
	if (dispatched === undefined) return tick();
	const deadline = Date.now() + 2000;
	while (f.continuationCount() < dispatched && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 2));
}

test("BH-R1: two consecutive provider errors pause the goal; no third continuation is queued", async () => {
	const f = setup();
	try {
		diskGoal(f.cwd, "=== Goal ===\nObjective: ship the decoder");
		const start = f.continuationCount();
		await f.host.fire("session_start", { reason: "new" }, f.ctx);
		await settle(f, start + 1);
		const baseline = f.continuationCount();

		await f.host.fire("agent_end", runEnd("error", PROVIDER_ERROR), f.ctx);
		await settle(f, baseline + 1);
		assert.equal(f.diskGoal()?.status, "active", "first error must NOT pause the goal");
		assert.equal(f.continuationCount(), baseline + 1, "first error still re-queues the continuation");

		await f.host.fire("agent_end", runEnd("error", PROVIDER_ERROR), f.ctx);
		await settle(f);
		const paused = f.diskGoal();
		assert.equal(paused?.status, "paused", "second consecutive error must pause the goal");
		assert.equal(paused?.autoContinue, false, "paused goal must not auto-continue");
		assert.equal(paused?.pauseReason, `provider error: ${PROVIDER_ERROR}`, "pauseReason carries the provider error text");
		assert.match(paused?.pauseSuggestedAction ?? "", /\/goal resume/, "suggested action points at /goal resume");
		assert.ok(
			f.notifications().some((n) => n.includes("provider error")),
			"the user is notified about the provider-error pause",
		);
		assert.equal(f.continuationCount(), baseline + 1, "no third continuation after the pause");
	} finally {
		f.cleanup();
	}
});

test("BH-R1: error → success → error does NOT pause (counter resets on non-error termination)", async () => {
	const f = setup();
	try {
		diskGoal(f.cwd, "=== Goal ===\nObjective: ship the decoder");
		const start = f.continuationCount();
		await f.host.fire("session_start", { reason: "new" }, f.ctx);
		await settle(f, start + 1);
		const baseline = f.continuationCount();

		await f.host.fire("agent_end", runEnd("error", PROVIDER_ERROR), f.ctx);
		await settle(f, baseline + 1);
		await f.host.fire("agent_end", runEnd("stop"), f.ctx);
		await settle(f, baseline + 2);
		await f.host.fire("agent_end", runEnd("error", PROVIDER_ERROR), f.ctx);
		await settle(f, baseline + 3);

		const goal = f.diskGoal();
		assert.equal(goal?.status, "active", "an intervening success must reset the consecutive-error count");
		assert.equal(goal?.autoContinue, true);
		assert.equal(goal?.pauseReason, undefined, "no pause reason is stamped on the healthy path");
		assert.ok(f.continuationCount() >= baseline + 3, "every run still re-queues while the goal is healthy");
	} finally {
		f.cleanup();
	}
});

test("BH-R1: a provider-error pause is resumable via /goal resume; the error counter starts fresh", async () => {
	const f = setup();
	try {
		diskGoal(f.cwd, "=== Goal ===\nObjective: ship the decoder");
		await f.host.fire("session_start", { reason: "new" }, f.ctx);
		await settle(f);

		await f.host.fire("agent_end", runEnd("error", PROVIDER_ERROR), f.ctx);
		await settle(f);
		await f.host.fire("agent_end", runEnd("error", PROVIDER_ERROR), f.ctx);
		await settle(f);
		assert.equal(f.diskGoal()?.status, "paused");

		const resume = f.host.commands.get("goal-resume");
		assert.ok(resume, "/goal resume command registered");
		await resume("", f.ctx as never);
		const resumed = f.diskGoal();
		assert.equal(resumed?.status, "active", "the goal resumes");
		assert.equal(resumed?.autoContinue, true);
		assert.equal(resumed?.pauseReason, undefined, "resume clears the provider-error pauseReason");
		assert.equal(resumed?.pauseSuggestedAction, undefined, "resume clears the suggested action");
		assert.equal(resumed?.stopReason, undefined, "resume clears stopReason");

		await f.host.fire("agent_end", runEnd("error", PROVIDER_ERROR), f.ctx);
		await settle(f);
		assert.equal(f.diskGoal()?.status, "active", "one error after resume must not re-pause (counter is fresh)");
		await f.host.fire("agent_end", runEnd("error", PROVIDER_ERROR), f.ctx);
		await settle(f);
		assert.equal(f.diskGoal()?.status, "paused", "the second consecutive error after resume pauses again");
		assert.match(f.diskGoal()?.pauseReason ?? "", /^provider error: /);
	} finally {
		f.cleanup();
	}
});

test("BH-R1: the frozen pi-goal-state entry shape is untouched (version 3, same fields)", async () => {
	const f = setup();
	try {
		diskGoal(f.cwd, "=== Goal ===\nObjective: ship the decoder");
		await f.host.fire("session_start", { reason: "new" }, f.ctx);
		await settle(f);
		await f.host.fire("agent_end", runEnd("error", PROVIDER_ERROR), f.ctx);
		await settle(f);
		await f.host.fire("agent_end", runEnd("error", PROVIDER_ERROR), f.ctx);
		await settle(f);
		const entries = f.host.appendEntries.filter((e) => e.type === "pi-goal-state");
		assert.ok(entries.length > 0, "the pause transition persists a pi-goal-state entry");
		const last = entries.at(-1)?.data as { version?: number; goal?: { status?: string; pauseReason?: string } };
		assert.equal(last?.version, 3, "entry version stays frozen at 3 (P0-CT-08)");
		assert.equal(last?.goal?.status, "paused");
		assert.match(last?.goal?.pauseReason ?? "", /^provider error: /);
		void coreBus;
	} finally {
		f.cleanup();
	}
});
