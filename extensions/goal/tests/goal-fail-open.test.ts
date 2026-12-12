import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { FakeHost, clearCoreGlobals, restoreCoreGlobals, snapshotCoreGlobals } from "../../../test/contracts/fake-host.ts";
import { resetCoreBusForTests } from "../../bus.ts";
import { setDiagSinkForTest } from "../../../lib/diag.ts";
import goalExtension from "../goal.ts";
import { GOAL_MODE_SKELETON } from "../prompts/goal-prompts.ts";

let globalsSnapshot: Record<string, unknown>;
let prevHome: string | undefined;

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

test("W-PR2.1: a host API throwing inside a goal hook fails open — no rejection, no block, the skeleton still reaches the system prompt", async () => {
	const home = mkdtempSync(join(tmpdir(), "gfo-home-"));
	process.env.HOME = home;
	const cwd = mkdtempSync(join(tmpdir(), "gfo-proj-"));
	const host = new FakeHost();
	goalExtension(host.asPi(), { auditor: (async () => ({ approved: true, disapproved: false, output: "<approved/>", model: "fake" })) as never } as never);
	const ctx = host.makeCtx({ cwd, ui: true, idle: true }) as Record<string, unknown>;
	const sm = ctx.sessionManager as Record<string, unknown>;
	ctx.sessionManager = {
		...sm,
		getBranch: () => {
			throw new Error("host bug: branch exploded");
		},
		buildSessionProjection: () => {
			throw new Error("host bug: projection exploded");
		},
	};
	const errors: string[] = [];
	const previousSink = setDiagSinkForTest((_level, message) => {
		errors.push(message);
	});
	try {
		await host.fire("session_start", { reason: "new" }, ctx as never).catch(() => {});
		const started = await host.fire("before_agent_start", { systemPrompt: "base", prompt: "hello", messageType: "user" }, ctx as never);
		const prompt = (started as { systemPrompt?: string } | undefined)?.systemPrompt ?? "";
		assert.ok(prompt.includes("base"), "the live prompt is kept");
		assert.ok(prompt.includes(GOAL_MODE_SKELETON), "the goal skeleton still rides the system prompt");
		const blocked = await host.fire("tool_call", { toolName: "edit", input: { path: join(cwd, "a.ts") } }, ctx as never);
		assert.equal(blocked, undefined, "a failing goal hook never blocks a tool call");
		await host.fire("context", { messages: [] }, ctx as never);
		await host.fire("turn_start", {}, ctx as never);
		await host.fire("turn_end", { message: { role: "assistant", content: [] } }, ctx as never);
		await host.fire("session_before_compact", {}, ctx as never);
		await host.fire("session_compact", {}, ctx as never);
		assert.ok(errors.some((line) => line.includes("[goal]") && line.includes("failed open")), `expected a fail-open log, saw ${JSON.stringify(errors)}`);
	} finally {
		setDiagSinkForTest(previousSink);
		rmSync(home, { recursive: true, force: true });
		rmSync(cwd, { recursive: true, force: true });
	}
});
