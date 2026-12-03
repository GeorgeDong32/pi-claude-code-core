import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import goalExtension from "../goal.ts";
import { writeActiveGoalFile, readActiveGoalFiles } from "../storage/goal-files.ts";
import { createGoal, normalizeUsage, emptyUsage } from "../goal-record.ts";
import { formatCostValue, footerStatus, oneLineSummary, type GoalDisplayRecordLike } from "../goal-core.ts";
import { FakeHost } from "../../../test/contracts/fake-host.ts";
import { coreBus, resetCoreBusForTests } from "../../bus.ts";

function setup(opts: { ui?: boolean } = {}) {
	resetCoreBusForTests();
	const cwd = mkdtempSync(path.join(tmpdir(), "pi-goal-cost-"));
	const host = new FakeHost();
	goalExtension(host.asPi());
	const ctx = host.makeCtx({ cwd, ui: opts.ui ?? false, sessionEntries: [] });
	writeActiveGoalFile({ cwd }, createGoal({ objective: "=== Goal ===\nObjective: ship cost accounting", autoContinue: false, sisyphus: false }, Date.UTC(2026, 9, 4)));
	return { cwd, host, ctx, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
}

const focusEntry = (goalId: string) => ({
	type: "custom",
	customType: "pi-goal-focus",
	data: { version: 1, focusedGoalId: goalId },
});

async function activeGoal(f: ReturnType<typeof setup>): Promise<ReturnType<typeof readActiveGoalFiles>[number] | undefined> {
	return readActiveGoalFiles({ cwd: f.cwd })[0];
}

test("turn_end: assistant usage.cost.total accumulates into costUsed", async () => {
	const f = setup();
	try {
		const goal = await activeGoal(f);
		await f.host.fire("session_start", { reason: "new" }, f.ctx);
		await f.host.fire(
			"turn_end",
			{
				type: "turn_end",
				turnIndex: 0,
				message: { role: "assistant", content: [{ type: "text", text: "done" }], usage: { input: 1000, output: 100, cacheRead: 5000, cacheWrite: 0, cost: { total: 0.123 } } },
				toolResults: [],
			},
			f.ctx,
		);
		await f.host.fire("agent_end", { messages: [] }, f.ctx);
		const updated = await activeGoal(f);
		assert.equal(updated?.usage.tokensUsed, goal ? goal.usage.tokensUsed + 6100 : 6100);
		assert.ok(updated && updated.usage.costUsed >= 0.123 - 1e-9 && updated.usage.costUsed <= 0.123 + 1e-9, `costUsed ${updated?.usage.costUsed} ≈ 0.123`);
	} finally {
		f.cleanup();
	}
});

test("tool_result: execution usage (subagent-shaped) adds both tokens and cost", async () => {
	const f = setup();
	try {
		await f.host.fire("session_start", { reason: "new" }, f.ctx);
		await f.host.fire(
			"tool_result",
			{
				type: "tool_result",
				toolName: "subagent",
				toolCallId: "call-1",
				input: {},
				content: [{ type: "text", text: "review done" }],
				isError: false,
				usage: { input: 400000, output: 25000, cacheRead: 150000, cacheWrite: 0, cost: { total: 0.023 } },
			},
			f.ctx,
		);
		await f.host.fire("agent_end", { messages: [] }, f.ctx);
		const updated = await activeGoal(f);
		assert.equal(updated?.usage.tokensUsed, 575000);
		assert.ok(updated && Math.abs(updated.usage.costUsed - 0.023) < 1e-9);
	} finally {
		f.cleanup();
	}
});

test("tool_result: usage-less tool results change nothing", async () => {
	const f = setup();
	try {
		await f.host.fire("session_start", { reason: "new" }, f.ctx);
		await f.host.fire(
			"tool_result",
			{ type: "tool_result", toolName: "read", toolCallId: "call-2", input: {}, content: [{ type: "text", text: "file" }], isError: false },
			f.ctx,
		);
		const updated = await activeGoal(f);
		assert.equal(updated?.usage.tokensUsed, 0);
		assert.equal(updated?.usage.costUsed, 0);
	} finally {
		f.cleanup();
	}
});

test("tool_result: not accounted while no goal is focused-active on disk for this session", async () => {
	const f = setup();
	try {
		await f.host.fire(
			"tool_result",
			{ type: "tool_result", toolName: "subagent", toolCallId: "c", input: {}, content: [], isError: false, usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: { total: 1 } } },
			f.ctx,
		);
		const updated = await activeGoal(f);
		assert.equal(updated?.usage.tokensUsed, 0);
		assert.equal(updated?.usage.costUsed, 0);
	} finally {
		f.cleanup();
	}
});

test("normalizeUsage: legacy records without costUsed read back as 0", () => {
	const parsed = normalizeUsage({ tokensUsed: 5000, activeSeconds: 42 });
	assert.deepEqual(parsed, { tokensUsed: 5000, activeSeconds: 42, costUsed: 0 });
	assert.deepEqual(emptyUsage(), { tokensUsed: 0, activeSeconds: 0, costUsed: 0 });
	assert.equal(normalizeUsage({ tokensUsed: 1, activeSeconds: 0, costUsed: 0.023 }).costUsed, 0.023);
});

test("formatCostValue: three tiers with rounded-tier edges", () => {
	assert.equal(formatCostValue(0), "$0");
	assert.equal(formatCostValue(0.023), "$0.023");
	assert.equal(formatCostValue(0.499), "$0.499");
	assert.equal(formatCostValue(1), "$1.00");
	assert.equal(formatCostValue(50.9), "$50.90");
	assert.equal(formatCostValue(0.9995), "$1.00");
	assert.equal(formatCostValue(0.9994), "$0.999");
	assert.equal(formatCostValue(0.0004), "$0");
});

test("footerStatus / oneLineSummary carry cost next to tokens", () => {
	const goal: GoalDisplayRecordLike = {
		objective: "=== Goal ===\nObjective: ship it",
		status: "active",
		autoContinue: true,
		usage: { activeSeconds: 125, tokensUsed: 4_500, costUsed: 0.487 },
		sisyphus: false,
	};
	assert.match(footerStatus(goal), /\[2m05s 4\.5K \$0\.487\]/);
	assert.match(oneLineSummary(goal), /\[4\.5K \$0\.487\]/);
	const legacy: GoalDisplayRecordLike = { ...goal, usage: { activeSeconds: 10, tokensUsed: 100, costUsed: 0 } };
	assert.doesNotMatch(footerStatus(legacy), /\$/);
});

test("persisted record and bus widget snapshot carry costUsed", async () => {
	const f = setup({ ui: true });
	try {
		await f.host.fire("session_start", { reason: "new" }, f.ctx);
		await f.host.fire(
			"turn_end",
			{
				type: "turn_end",
				turnIndex: 0,
				message: { role: "assistant", content: [{ type: "text", text: "ok" }], usage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cost: { total: 2.5 } } },
				toolResults: [],
			},
			f.ctx,
		);
		await f.host.fire("agent_end", { messages: [] }, f.ctx);
		const updated = await activeGoal(f);
		assert.ok(updated && Math.abs(updated.usage.costUsed - 2.5) < 1e-9);
		await f.host.commands.get("goal-list")!("", f.ctx as never);
		const widget = (coreBus().snapshot().goal as { widget?: { goal?: { costUsed?: number; tokensUsed?: number } } }).widget?.goal;
		assert.ok(widget, "focused goal widget present after refresh");
		assert.ok(widget && typeof widget.costUsed === "number" && Math.abs(widget.costUsed - 2.5) < 1e-9);
	} finally {
		f.cleanup();
	}
});

test("agent_end: usage entries pi recorded during the run (classifier / subagent / auditor) are charged; cache_warm is not", async () => {
	const f = setup();
	try {
		const goal = await activeGoal(f);
		const branch: unknown[] = [{ type: "message" }, { type: "usage", kind: "cache_warm", provider: "p", model: "m", usage: { input: 999, output: 999, cost: { total: 9 } } }];
		f.ctx.sessionManager = { getBranch: () => branch } as never;
		await f.host.fire("session_start", { reason: "new" }, f.ctx);
		await f.host.fire("before_agent_start", { messageType: "user", systemPrompt: "BASE", prompt: "go" }, f.ctx);
		branch.push(
			{ type: "usage", kind: "classifier", provider: "p", model: "m", usage: { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0, cost: { total: 0.002 } } },
			{ type: "usage", kind: "subagent", provider: "p", model: "m", usage: { input: 400000, output: 25000, cost: { total: 0.023 } }, note: "reviewer" },
			{ type: "usage", kind: "cache_warm", provider: "p", model: "m", usage: { input: 50, output: 0, cost: { total: 0.001 } } },
		);
		await f.host.fire("agent_end", { messages: [] }, f.ctx);
		const updated = await activeGoal(f);
		assert.equal(updated?.usage.tokensUsed, (goal?.usage.tokensUsed ?? 0) + 426100);
		assert.ok(updated && Math.abs(updated.usage.costUsed - (goal?.usage.costUsed ?? 0) - 0.025) < 1e-9, `costUsed ${updated?.usage.costUsed}`);
	} finally {
		f.cleanup();
	}
});

test("agent_end: usage entries that predate the run are not charged again", async () => {
	const f = setup();
	try {
		const goal = await activeGoal(f);
		const branch: unknown[] = [{ type: "usage", kind: "subagent", provider: "p", model: "m", usage: { input: 100, output: 100, cost: { total: 0.5 } } }];
		f.ctx.sessionManager = { getBranch: () => branch } as never;
		await f.host.fire("session_start", { reason: "new" }, f.ctx);
		await f.host.fire("before_agent_start", { messageType: "user", systemPrompt: "BASE", prompt: "go" }, f.ctx);
		await f.host.fire("agent_end", { messages: [] }, f.ctx);
		const updated = await activeGoal(f);
		assert.equal(updated?.usage.tokensUsed, goal?.usage.tokensUsed ?? 0);
	} finally {
		f.cleanup();
	}
});

