import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { FakeHost, clearCoreGlobals, restoreCoreGlobals, snapshotCoreGlobals } from "../../../test/contracts/fake-host.ts";
import { resetCoreBusForTests } from "../../bus.ts";
import goalExtension from "../goal.ts";
import { createGoal } from "../goal-record.ts";
import { writeActiveGoalFile } from "../storage/goal-files.ts";
import { CHECKPOINTS_BETWEEN_FULL } from "../prompts/goal-prompts.ts";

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

type Kind = string;

function kinds(host: FakeHost): Kind[] {
	return host.sentMessages
		.map((m) => m.message as { customType?: string; details?: { kind?: Kind } })
		.filter((m) => m.customType === "pi-goal-event")
		.map((m) => m.details?.kind ?? "?");
}

function texts(host: FakeHost): string[] {
	return host.sentMessages
		.map((m) => m.message as { customType?: string; content?: unknown })
		.filter((m) => m.customType === "pi-goal-event")
		.map((m) => String(m.content));
}

async function setupGoal(opts: { approved?: boolean; autoContinue?: boolean; status?: "active" | "paused" } = {}) {
	const home = mkdtempSync(join(tmpdir(), "gsm-home-"));
	process.env.HOME = home;
	const cwd = mkdtempSync(join(tmpdir(), "gsm-proj-"));
	const host = new FakeHost();
	const approved = opts.approved ?? true;
	const auditor = async () => (approved
		? { approved: true, disapproved: false, output: "<approved/> every criterion has evidence", model: "fake-auditor" }
		: { approved: false, disapproved: true, output: "<disapproved/> [C1] has no evidence", model: "fake-auditor" });
	goalExtension(host.asPi(), { auditor: auditor as never } as never);
	const ctx = host.makeCtx({ cwd, ui: true, idle: true });
	const record = createGoal({ objective: "Ship it:\n[C1] first criterion", autoContinue: opts.autoContinue ?? false, sisyphus: false }, Date.UTC(2026, 10, 2));
	writeActiveGoalFile({ cwd }, { ...record, status: opts.status ?? "active" });
	await host.fire("session_start", { reason: "new" }, ctx);
	await host.fire("turn_start", {}, ctx);
	const cleanup = () => {
		rmSync(home, { recursive: true, force: true });
		rmSync(cwd, { recursive: true, force: true });
	};
	return { host, ctx, cwd, cleanup };
}

test("session resume announces the active goal as a message; pause_goal announces paused with the agent's reason", async () => {
	const f = await setupGoal();
	try {
		assert.deepEqual(kinds(f.host), ["active"]);
		assert.match(texts(f.host)[0]!, /^\[PI GOAL ACTIVE goalId=/);
		const details = (f.host.sentMessages[0]!.message as { details: Record<string, unknown> }).details;
		assert.deepEqual(Object.keys(details).sort(), ["goalId", "kind", "objective", "status", "timestamp"]);
		assert.equal((f.host.sentMessages[0]!.message as { display?: boolean }).display, false);

		await f.host.tools.get("pause_goal")!.execute("t0", { reason: "need credentials", suggestedAction: "add the token" }, undefined, undefined, f.ctx as never);
		assert.deepEqual(kinds(f.host), ["active", "paused"]);
		const paused = texts(f.host)[1]!;
		assert.match(paused, /^\[PI GOAL PAUSED goalId=/);
		assert.match(paused, /Pause reason \(you set this in a prior turn via pause_goal\): need credentials/);
		assert.match(paused, /You suggested: add the token/);
	} finally {
		f.cleanup();
	}
});

test("an approved audit announces complete with the auditor summary; abort announces aborted", async () => {
	const f = await setupGoal();
	try {
		await f.host.tools.get("update_goal")!.execute("t0", { status: "complete", completionSummary: "done [C1] with evidence" }, undefined, undefined, f.ctx as never);
		const done = kinds(f.host);
		assert.equal(done.at(-1), "complete");
		assert.match(texts(f.host).at(-1)!, /^\[PI GOAL COMPLETE goalId=/);
		assert.match(texts(f.host).at(-1)!, /every criterion has evidence/);
	} finally {
		f.cleanup();
	}
	const g = await setupGoal();
	try {
		await g.host.tools.get("abort_goal")!.execute("t0", { reason: "obsolete" }, undefined, undefined, g.ctx as never);
		assert.equal(kinds(g.host).at(-1), "aborted");
		assert.match(texts(g.host).at(-1)!, /^\[PI GOAL ABORTED goalId=/);
	} finally {
		g.cleanup();
	}
});

const FULL_MARK = "completion audit against the actual current state";

async function checkpointsOf(host: FakeHost): Promise<string[]> {
	return texts(host).filter((t) => t.includes("[GOAL CHECKPOINT"));
}

/** Ends the current run and waits until `n` checkpoints have been delivered
 * (the loop retries on a 50 ms timer while the host reports busy). */
async function settleCheckpoints(f: { host: FakeHost; ctx: unknown }, n: number): Promise<string[]> {
	for (let i = 1; i <= n; i += 1) {
		await f.host.fire("agent_end", { messages: [] }, f.ctx as never);
		const deadline = Date.now() + 3_000;
		while ((await checkpointsOf(f.host)).length < i && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
	}
	return checkpointsOf(f.host);
}

test("a rejected audit reaches the model exactly once: in the next full checkpoint, then checkpoints go sparse again", async () => {
	const f = await setupGoal({ approved: false, autoContinue: true });
	try {
		await f.host.tools.get("update_goal")!.execute("t0", { status: "complete", completionSummary: "premature" }, undefined, undefined, f.ctx as never);
		const checkpoints = await settleCheckpoints(f, 6);
		assert.ok(checkpoints.length >= 6, `expected 6 checkpoints, saw ${checkpoints.length}`);
		const withRejection = checkpoints.filter((t) => t.includes("[AUDITOR REJECTION"));
		assert.equal(withRejection.length, 1, "the rejection rides exactly one checkpoint");
		assert.equal(checkpoints.indexOf(withRejection[0]!), 0, "…the first one after the rejection");
		assert.match(checkpoints[0]!, new RegExp(FULL_MARK));
		assert.doesNotMatch(texts(f.host).join("\n"), /\[PI GOAL COMPLETE/);
	} finally {
		f.cleanup();
	}
});

test("checkpoint cadence: the first after activation and every CHECKPOINTS_BETWEEN_FULL-th one are full, the rest sparse", async () => {
	const f = await setupGoal({ autoContinue: true });
	try {
		assert.equal(CHECKPOINTS_BETWEEN_FULL, 5, "the cadence is a product decision, not an implementation detail");
		const checkpoints = await settleCheckpoints(f, 6);
		assert.ok(checkpoints.length >= 6, `expected 6 checkpoints, saw ${checkpoints.length}`);
		for (let i = 0; i < 6; i += 1) {
			const full = i === 0 || i === 5;
			assert.equal(checkpoints[i]!.includes(FULL_MARK), full, `checkpoint ${i + 1} ${full ? "must" : "must not"} be full`);
			assert.match(checkpoints[i]!, /tools\.update_goal/);
		}
	} finally {
		f.cleanup();
	}
});

test("after a restart the ledger's undelivered rejection is carried by the first checkpoint", async () => {
	const first = await setupGoal({ approved: false, autoContinue: true });
	try {
		await first.host.tools.get("update_goal")!.execute("t0", { status: "complete", completionSummary: "premature" }, undefined, undefined, first.ctx as never);
		// A fresh extension instance on the same project (same ledger on disk) models the restart.
		const restarted = new FakeHost();
		goalExtension(restarted.asPi(), { auditor: (async () => ({ approved: false, disapproved: true, output: "<disapproved/> still no evidence", model: "fake-auditor" })) as never } as never);
		const ctx = restarted.makeCtx({ cwd: first.cwd, ui: true, idle: true });
		await restarted.fire("session_start", { reason: "resume" }, ctx);
		assert.deepEqual(kinds(restarted), ["active"]);
		const checkpoints = await settleCheckpoints({ host: restarted, ctx }, 1);
		assert.equal(checkpoints.filter((t) => t.includes("[AUDITOR REJECTION")).length, 1);
		assert.match(checkpoints[0]!, /\[AUDITOR REJECTION goalId=/);
	} finally {
		first.cleanup();
	}
});
