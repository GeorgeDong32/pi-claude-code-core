import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";

import {
	buildGoalAuditorPrompt,
	GOAL_AUDITOR_SYSTEM_PROMPT,
	goalAuditorConfigPath,
	loadGoalAuditorFileConfig,
	parseAuditorDecision,
	parseGoalAuditorConfig,
	saveGoalAuditorFileConfig,
} from "../goal-auditor.ts";
import type { GoalRecord } from "../goal-record.ts";

function goal(overrides: Partial<GoalRecord> = {}): GoalRecord {
	return {
		id: "g1",
		objective: "Write a complete tutorial, not just a scaffold.",
		status: "active",
		autoContinue: true,
		usage: { tokensUsed: 0, activeSeconds: 0, costUsed: 0 },
		createdAt: "2026-05-12T00:00:00.000Z",
		updatedAt: "2026-05-12T00:00:00.000Z",
		...overrides,
	};
}

test("parseAuditorDecision requires explicit approval and lets disapproval win", () => {
	assert.deepEqual(parseAuditorDecision("Looks good\n<approved/>"), { approved: true, disapproved: false });
	assert.deepEqual(parseAuditorDecision("Nope\n<disapproved/>"), { approved: false, disapproved: true });
	assert.deepEqual(parseAuditorDecision("confused <approved/> <disapproved/>"), { approved: false, disapproved: true });
	assert.deepEqual(parseAuditorDecision("no marker"), { approved: false, disapproved: false });
});

test("parseGoalAuditorConfig supports provider/model and thinking_level aliases", () => {
	assert.deepEqual(parseGoalAuditorConfig({ provider: "fireworks", model: "accounts/fireworks/routers/kimi", thinking_level: "high" }), {
		provider: "fireworks",
		model: "accounts/fireworks/routers/kimi",
		thinkingLevel: "high",
	});
	assert.deepEqual(parseGoalAuditorConfig({ provider: " ", model: 123, thinkingLevel: "ludicrous" }), {});
});

test("saveGoalAuditorFileConfig persists UI-editable auditor settings", () => {
	const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pi-goal-auditor-test-"));
	try {
		const saved = saveGoalAuditorFileConfig(cwd, {
			provider: "fireworks",
			model: "accounts/fireworks/routers/kimi",
			thinkingLevel: "high",
		});
		assert.deepEqual(saved, {
			provider: "fireworks",
			model: "accounts/fireworks/routers/kimi",
			thinkingLevel: "high",
		});
		assert.equal(goalAuditorConfigPath(cwd), path.join(cwd, ".pi", "goal-auditor.json"));
		assert.deepEqual(loadGoalAuditorFileConfig(cwd), saved);
		assert.match(fs.readFileSync(goalAuditorConfigPath(cwd), "utf8"), /"thinking_level": "high"/);
	} finally {
		fs.rmSync(cwd, { recursive: true, force: true });
	}
});

test("the auditor system prompt carries the role, the hard constraints and the verdict format; the user prompt carries only data", () => {
	const system = GOAL_AUDITOR_SYSTEM_PROMPT;
	assert.match(system, /independent completion auditor/);
	assert.match(system, /Read-only/);
	assert.match(system, /project working directory/);
	assert.match(system, /CloudStorage/);
	assert.match(system, /long-running foreground/);
	assert.match(system, /Scaffold, generated template/);
	assert.match(system, /BLOCKERS:\n- \[B1\]/);
	assert.match(system, /- \(none\)/);
	assert.match(system, /<approved\/> or <disapproved\/>/);
	assert.ok(system.length <= 1_400, `auditor system prompt: ${system.length}`);

	const prompt = buildGoalAuditorPrompt({
		goal: goal(),
		completionSummary: "Generated a VitePress scaffold and build passes.",
		detailedSummary: "Goal: tutorial",
	});
	assert.match(prompt, /^Goal objective:\n<objective>\n/);
	assert.match(prompt, /<completion_summary>\nGenerated a VitePress scaffold and build passes\.\n<\/completion_summary>/);
	assert.match(prompt, /<goal_details>\nGoal: tutorial\n<\/goal_details>/);
	assert.doesNotMatch(prompt, /Never |BLOCKERS|<approved\/>|audit checklist/i, "rules are not restated with the data");
	assert.match(buildGoalAuditorPrompt({ goal: goal(), detailedSummary: "d" }), /\(none provided\)/);
});

test("auditor resource-loader system prompt constrains inspection to the repository directory", async () => {
	const mod = await import("../goal-auditor.ts");
	const loader = (mod as { makeAuditorResourceLoader?: () => { getSystemPrompt(): string } }).makeAuditorResourceLoader?.();
	assert.ok(loader, "makeAuditorResourceLoader must be exported for audit wiring reuse");
	const sp = loader.getSystemPrompt();
	assert.equal(sp, GOAL_AUDITOR_SYSTEM_PROMPT);
	assert.match(sp, /project working directory/);
});

test("parseGoalAuditorConfig parses auditTimeoutMs with clamping and fallbacks", () => {
	assert.deepEqual(parseGoalAuditorConfig({ auditTimeoutMs: 120_000 }), { auditTimeoutMs: 120_000 });
	assert.deepEqual(parseGoalAuditorConfig({ auditTimeoutMs: 1 }), { auditTimeoutMs: 60_000 });
	assert.deepEqual(parseGoalAuditorConfig({ auditTimeoutMs: "abc" }), {});
	assert.deepEqual(parseGoalAuditorConfig({}), {});
	assert.deepEqual(parseGoalAuditorConfig({ auditTimeoutMs: 0 }), {});
});

import { runGoalCompletionAuditor, type AuditorSession } from "../goal-auditor.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

interface CallLog { calls: string[] }

function fakeSession(log: CallLog, opts: { promptHangs?: boolean; subscribeThrows?: boolean; unsubscribeThrows?: boolean; disposeThrows?: boolean } = {}) {
	let resolvePrompt: (() => void) | null = null;
	const session: AuditorSession & { releasePrompt: () => void } = {
		subscribe(listener) {
			if (opts.subscribeThrows) throw new Error("subscribe boom");
			log.calls.push("subscribe");
			void listener;
			return () => {
				if (opts.unsubscribeThrows) throw new Error("unsubscribe boom");
				log.calls.push("unsubscribe");
			};
		},
		prompt(_prompt) {
			log.calls.push("prompt");
			if (opts.promptHangs) {
				return new Promise<void>((resolve) => {
					resolvePrompt = resolve;
				});
			}
			return Promise.resolve(undefined);
		},
		abort() {
			log.calls.push("abort");
			resolvePrompt?.();
			return Promise.resolve();
		},
		dispose() {
			if (opts.disposeThrows) throw new Error("dispose boom");
			log.calls.push("dispose");
		},
		releasePrompt() {
			resolvePrompt?.();
		},
	};
	return session;
}

function auCtx(cwd: string): ExtensionContext {
	return { cwd, hasUI: false, modelRegistry: { getAll: () => [{ provider: "test", id: "aud-1" }] } } as unknown as ExtensionContext;
}

test("AU-T03: cancel during creation — no prompt, dispose exactly once, error outcome", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "au-t03-"));
	const log: CallLog = { calls: [] };
	const controller = new AbortController();
	let releaseOpen: ((s: { session: AuditorSession }) => void) | null = null;
	const session = fakeSession(log);
	const outcome = runGoalCompletionAuditor({
		ctx: auCtx(dir),
		goal: goal(),
		detailedSummary: "s",
		signal: controller.signal,
		sessionAdapter: () => new Promise((resolve) => {
			releaseOpen = resolve;
		}),
	});
	controller.abort();
	(releaseOpen as ((s: { session: AuditorSession }) => void) | null)?.({ session });
	const result = await outcome;
	assert.ok(!result.approved);
	assert.equal(result.error, "Auditor aborted.");
	assert.deepEqual(log.calls, ["subscribe", "unsubscribe", "dispose"]);
});

test("AU-T04: cancel during prompt — session.abort called, prompt settles, dispose+unsubscribe exactly once", { timeout: 3000 }, async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "au-t04-"));
	const log: CallLog = { calls: [] };
	const controller = new AbortController();
	const session = fakeSession(log, { promptHangs: true });
	const outcomePromise = runGoalCompletionAuditor({
		ctx: auCtx(dir),
		goal: goal(),
		detailedSummary: "s",
		signal: controller.signal,
		sessionAdapter: async () => ({ session }),
	});
	const promptDeadline = Date.now() + 2000;
	while (!log.calls.includes("prompt") && Date.now() < promptDeadline) await new Promise((r) => setTimeout(r, 1));
	assert.deepEqual(log.calls, ["subscribe", "prompt"]);
	controller.abort();
	const result = await outcomePromise;
	assert.deepEqual(log.calls, ["subscribe", "prompt", "abort", "unsubscribe", "dispose"]);
	assert.ok(!result.approved);
});

test("AU-T06a: subscribe throws — dispose still runs, error outcome, no prompt", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "au-t06a-"));
	const log: CallLog = { calls: [] };
	const session = fakeSession(log, { subscribeThrows: true });
	const result = await runGoalCompletionAuditor({
		ctx: auCtx(dir),
		goal: goal(),
		detailedSummary: "s",
		sessionAdapter: async () => ({ session }),
	});
	assert.ok(!result.approved);
	assert.match(result.error ?? "", /subscribe boom/);
	assert.deepEqual(log.calls, ["dispose"]);
});

test("AU-T06b: unsubscribe throws — dispose still ran first, primary result unmasked", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "au-t06b-"));
	const log: CallLog = { calls: [] };
	const session = fakeSession(log, { unsubscribeThrows: true });
	session.subscribe(() => {});
	const result = await runGoalCompletionAuditor({
		ctx: auCtx(dir),
		goal: goal(),
		detailedSummary: "s",
		sessionAdapter: async () => ({ session }),
	});
	assert.deepEqual(log.calls.filter((c) => c !== "subscribe" && c !== "unsubscribe"), ["prompt", "dispose"]);
	assert.ok(!result.approved);
	assert.ok(result.error === undefined, "unsubscribe failure must not become the outcome");
});

test("AU-T06c: dispose throws — result is still returned, not masked", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "au-t06c-"));
	const log: CallLog = { calls: [] };
	const session = fakeSession(log, { disposeThrows: true });
	const result = await runGoalCompletionAuditor({
		ctx: auCtx(dir),
		goal: goal(),
		detailedSummary: "s",
		sessionAdapter: async () => ({ session }),
	});
	assert.ok(!result.approved);
	assert.ok(result.error === undefined || !/dispose boom/.test(result.error), "dispose failure must not become the outcome");
	assert.deepEqual(log.calls, ["subscribe", "prompt", "unsubscribe"]);
});

test("AU-T05: signal already aborted after a late creation — cleanup only, no passed", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "au-t05-"));
	const log: CallLog = { calls: [] };
	const controller = new AbortController();
	controller.abort();
	const session = fakeSession(log);
	const result = await runGoalCompletionAuditor({
		ctx: auCtx(dir),
		goal: goal(),
		detailedSummary: "s",
		signal: controller.signal,
		sessionAdapter: async () => ({ session }),
	});
	assert.ok(!result.approved);
	assert.equal(result.error, "Auditor aborted.");
	assert.ok(!log.calls.includes("prompt"));
	assert.deepEqual(log.calls, ["subscribe", "unsubscribe", "dispose"]);
});

test("AU-T07: the auditor session's assistant usage is recorded in the parent session (pi.appendUsage, kind goal-audit)", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "au-t07-"));
	const log: CallLog = { calls: [] };
	let listener: ((event: unknown) => void) | null = null;
	const usage = { input: 1200, output: 300, cacheRead: 8000, cacheWrite: 0, totalTokens: 9500, cost: { input: 0.001, output: 0.002, cacheRead: 0.0001, cacheWrite: 0, total: 0.0031 } };
	const session: AuditorSession = {
		subscribe(l) {
			log.calls.push("subscribe");
			listener = l as (event: unknown) => void;
			return () => log.calls.push("unsubscribe");
		},
		prompt() {
			log.calls.push("prompt");
			listener?.({
				type: "message_end",
				message: { role: "assistant", provider: "test", model: "aud-1", content: [{ type: "text", text: "checks out <approved/>" }], usage },
			});
			return Promise.resolve(undefined);
		},
		abort: () => Promise.resolve(),
		dispose: () => log.calls.push("dispose"),
	};
	const records: unknown[] = [];
	const ctx = { cwd: dir, hasUI: false, sessionManager: { appendUsage: (...args: unknown[]) => records.push(args) } } as unknown as ExtensionContext;
	const result = await runGoalCompletionAuditor({
		ctx,
		goal: goal(),
		detailedSummary: "s",
		sessionAdapter: async () => ({ session }),
	});
	assert.ok(result.approved);
	assert.deepEqual(records, [["goal-audit", "test", "aud-1", usage, "g1"]]);
	assert.deepEqual(log.calls, ["subscribe", "prompt", "unsubscribe", "dispose"]);
});

