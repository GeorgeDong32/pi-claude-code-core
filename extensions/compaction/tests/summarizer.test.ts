import assert from "node:assert/strict";
import { test } from "node:test";

import { fauxProvider, fauxText, fauxThinking, type AssistantMessage } from "@earendil-works/pi-ai";
import type { Api, Model } from "@earendil-works/pi-ai";

import { collapseSubCalls, resolveSummaryModel, retryHint, runSummarizer, softAcceptable, SUMMARY_TARGET_CHARS } from "../summarizer.ts";
import type { BuiltPreparation } from "../preparation.ts";
import type { SubCallRecord } from "../types.ts";

const COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
const usageOf = (output: number, reasoning = 0) => ({
	input: 5,
	output,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 5 + output,
	cost: { ...COST },
	...(reasoning > 0 ? { reasoning } : {}),
});

function assistantOf(text: string): AssistantMessage {
	return { role: "assistant", content: [fauxText(text)], stopReason: "stop", usage: usageOf(text.length) } as never;
}
function reasoningOnly(thinking: number): AssistantMessage {
	return { role: "assistant", content: [fauxThinking("r".repeat(thinking)), fauxText("")], stopReason: "stop", usage: usageOf(thinking, thinking) } as never;
}

function makeModel(): Model<Api> {
	const faux = fauxProvider({ models: [{ id: "faux-1", contextWindow: 128000, maxTokens: 4096, reasoning: true }] });
	return faux.getModel() as Model<Api>;
}

interface Captured {
	userText: string;
	options: Record<string, unknown>;
}

function splitPreparation(): BuiltPreparation {
	const userMsg = (text: string) => ({ role: "user" as const, content: [fauxText(text)], timestamp: Date.now() });
	return {
		firstKeptEntryId: "kept-1",
		messagesToSummarize: [userMsg("history content ".repeat(50))],
		turnPrefixMessages: [userMsg("turn prefix start")],
		isSplitTurn: true,
		tokensBefore: 12_345,
		previousSummary: undefined,
		fileOps: { read: new Set<string>(), written: new Set<string>(), edited: new Set<string>() },
		settings: { enabled: true, reserveTokens: 16000, keepRecentTokens: 20000 },
	};
}

function thresholds() {
	return { minNarrativeChars: 20, minPrefixChars: 5, maxSummaryChars: 40_000 };
}

function run(
	responses: Array<() => AssistantMessage>,
	captured: Captured[],
	over: Partial<Parameters<typeof runSummarizer>[0]> = {},
) {
	const queue = [...responses];
	return runSummarizer({
		preparation: splitPreparation(),
		model: makeModel(),
		summaryThinking: "off",
		summaryMaxTokens: 2048,
		thresholds: thresholds(),
		signal: new AbortController().signal,
		transport: {
			call: async (_model, context, options) => {
				const messages = (context as { messages?: Array<{ role?: string; content?: unknown }> }).messages ?? [];
				const user = messages.find((m) => m.role === "user");
				const text = typeof user?.content === "string"
					? user.content
					: Array.isArray(user?.content)
						? (user.content as Array<{ text?: string }>).map((b) => b.text ?? "").join("")
						: "";
				captured.push({ userText: text, options: { ...options } });
				const produce = queue.shift();
				if (!produce) throw new Error("script exhausted");
				return produce();
			},
		},
		...over,
	});
}

test("SUM-03: wrapper classifies both call shapes, injects maxTokens, drops reasoning", async () => {
	const captured: Captured[] = [];
	const outcome = await run([() => assistantOf("## History\n- a b c d"), () => assistantOf("## Prefix\n- x")], captured);
	assert.equal(outcome.ok, true);
	if (!outcome.ok) return;
	assert.deepEqual(outcome.subCalls.map((call) => call.kind), ["history", "turn-prefix"]);
	assert.equal(captured.length, 2);
	assert.equal(captured[0].options.maxTokens, 2048);
	assert.equal("reasoning" in captured[0].options, false);
	assert.ok(captured[0].userText.startsWith("<conversation>"));
	assert.ok(captured[1].userText.startsWith("# Conversation"));
});

test("SUM-03③: retry re-entries of one logical call collapse to the LAST response", () => {
	const raw = [
		{ kind: "history" as const, message: assistantOf("first attempt") },
		{ kind: "history" as const, message: assistantOf("second attempt wins") },
		{ kind: "turn-prefix" as const, message: assistantOf("prefix") },
	];
	const collapsed: SubCallRecord[] = collapseSubCalls(raw);
	assert.equal(collapsed.length, 2);
	assert.equal(collapsed[0].narrativeText, "second attempt wins");
	assert.equal(collapsed[1].narrativeText, "prefix");
});

test("SUM-05: reasoning-only history fails validation → hardened retry succeeds (retried:true)", async () => {
	const captured: Captured[] = [];
	const good = "## History\n- proper narrative with real content\n\n## State\n- stable";
	const prefixOk = () => assistantOf("## Prefix\n- p");
	const outcome = await run([() => reasoningOnly(4000), prefixOk, () => assistantOf(good), prefixOk], captured);
	assert.equal(outcome.ok, true);
	if (!outcome.ok) return;
	assert.equal(outcome.retried, true);
	assert.equal(captured.length, 4);
	assert.match(captured[2].userText, /MUST output a complete summary/);
	assert.doesNotMatch(captured[0].userText, /MUST output a complete summary/);
});

test("SUM-05: both attempts invalid → refused with the failing gates", async () => {
	const captured: Captured[] = [];
	const prefixOk = () => assistantOf("## Prefix\n- p");
	const outcome = await run(
		[() => reasoningOnly(4000), prefixOk, () => reasoningOnly(5000), prefixOk],
		captured,
	);
	assert.equal(outcome.ok, false);
	if (outcome.ok) return;
	assert.equal(outcome.reason, "validation");
	assert.equal(outcome.attempts, 2);
	assert.ok(outcome.failures.some((f) => f.startsWith("sub:")));
});

test("SUM-08: the narrative prompt carries closed-id non-re-narration instructions", async () => {
	const captured: Captured[] = [];
	const outcome = await run(
		[() => assistantOf("## History\n- narrative body here"), () => assistantOf("## Prefix\n- p")],
		captured,
		{ closedIds: ["r5", "r6"] },
	);
	assert.equal(outcome.ok, true);
	assert.match(captured[0].userText, /Already completed \(do not re-narrate\): r5, r6/);
	assert.match(captured[0].userText, /open work/i);
});

test("SUM-07: an aborted signal short-circuits with zero transport calls", async () => {
	const captured: Captured[] = [];
	const controller = new AbortController();
	controller.abort();
	const outcome = await run([() => assistantOf("x")], captured, { signal: controller.signal });
	assert.deepEqual(outcome, { ok: false, reason: "aborted" });
	assert.equal(captured.length, 0);
});

test("SUM-07: a transport exception surfaces as error (not swallowed, not abort)", async () => {
	const outcome = await runSummarizer({
		preparation: splitPreparation(),
		model: makeModel(),
		summaryThinking: "off",
		summaryMaxTokens: null,
		thresholds: thresholds(),
		signal: new AbortController().signal,
		transport: {
			call: async () => {
				throw new Error("socket exploded");
			},
		},
	});
	assert.equal(outcome.ok, false);
	if (outcome.ok) return;
	assert.equal(outcome.reason, "error");
	assert.match(outcome.error, /socket exploded/);
	assert.equal(outcome.attempts, 1);
});

test("SUM-06: resolveSummaryModel — null/unknown → session; small window → fallback; match → resolved", () => {
	const session = { provider: "p", id: "session-model", contextWindow: 100_000 } as unknown as Model<Api>;
	const bigModel = { provider: "zai", id: "glm-4.6", contextWindow: 200_000 };
	const miniModel = { provider: "zai", id: "glm-4.6-mini", contextWindow: 8_000 };
	const registry = { getAll: () => [bigModel, miniModel] };
	assert.equal(resolveSummaryModel(null, registry, 10_000, session).model, session);
	assert.deepEqual(resolveSummaryModel("no-such/model", registry, 10_000, session), {
		model: session,
		fallbackToSession: false,
		reason: "unknown-model",
	});
	const fallback = resolveSummaryModel("zai/glm-4.6-mini", registry, 60_000, session);
	assert.equal(fallback.model, session);
	assert.equal(fallback.fallbackToSession, true);
	assert.equal(fallback.reason, "window-too-small");
	const direct = resolveSummaryModel("zai/glm-4.6", registry, 60_000, session);
	assert.equal(direct.model, bigModel as unknown as Model<Api>);
	assert.equal(direct.fallbackToSession, false);
	assert.equal(resolveSummaryModel("zai/glm-4.6", undefined, 60_000, session).model, session);
});

test("§2.3 resolveSummaryModel after a model switch: the previous model is preferred while it fits", () => {
	const small = { provider: "p", id: "small", contextWindow: 60_000 } as unknown as Model<Api>;
	const large = { provider: "p", id: "large", contextWindow: 200_000 } as unknown as Model<Api>;
	assert.deepEqual(resolveSummaryModel(null, undefined, 80_000, small, large), { model: large, fallbackToSession: false, reason: "previous-model" }, "the small session model cannot fit: the previous one writes the summary");
	assert.deepEqual(resolveSummaryModel(null, undefined, 10_000, small, large), { model: small, fallbackToSession: false }, "the new model fits: it writes the summary, the previous one is not consulted");
	assert.deepEqual(resolveSummaryModel(null, undefined, 10_000, small, small), { model: small, fallbackToSession: false }, "no switch: the session model");
	assert.equal(resolveSummaryModel(null, undefined, 80_000, small, undefined).model, small);
	assert.equal(resolveSummaryModel(null, undefined, 500_000, small, large).model, small, "neither fits: the session model, as without a switch");
	assert.equal(resolveSummaryModel(null, undefined, 80_000, small, undefined).model, small, "no previous model: unchanged, even when it cannot fit");
	const registry = { getAll: () => [{ ...small, id: "glm-4.6-mini" }, large] };
	assert.deepEqual(resolveSummaryModel("p/glm-4.6-mini", registry, 80_000, small, large), { model: large, fallbackToSession: false, reason: "window-too-small" }, "a configured model that is too small falls back to a fitting previous model before the session model");
	assert.deepEqual(resolveSummaryModel("p/glm-4.6-mini", registry, 80_000, small, undefined), { model: small, fallbackToSession: true, reason: "window-too-small" });
});

function plainPreparation(): BuiltPreparation {
	const userMsg = (text: string) => ({ role: "user" as const, content: [fauxText(text)], timestamp: Date.now() });
	return {
		firstKeptEntryId: "kept-1",
		messagesToSummarize: [userMsg(`history content ${"x".repeat(600)}`)],
		turnPrefixMessages: [],
		isSplitTurn: false,
		tokensBefore: 12_345,
		previousSummary: undefined,
		fileOps: { read: new Set<string>(), written: new Set<string>(), edited: new Set<string>() },
		settings: { enabled: true, reserveTokens: 16000, keepRecentTokens: 20000 },
	};
}

function summaryOf(chars: number, headings: number): AssistantMessage {
	const body = `${"## Section\n".repeat(headings)}${"narrative prose ".repeat(Math.ceil(chars / 16))}`.slice(0, Math.max(chars, headings * 11));
	return assistantOf(body);
}

function runPlain(responses: Array<() => AssistantMessage>, captured: Captured[]) {
	const queue = [...responses];
	return runSummarizer({
		preparation: plainPreparation(),
		model: makeModel(),
		summaryThinking: "off",
		summaryMaxTokens: 2048,
		thresholds: thresholds(),
		signal: new AbortController().signal,
		transport: {
			call: async (_model, context) => {
				const messages = (context as { messages?: Array<{ role?: string; content?: unknown }> }).messages ?? [];
				const user = messages.find((m) => m.role === "user");
				captured.push({ userText: typeof user?.content === "string" ? user.content : (user?.content as Array<{ text?: string }> | undefined)?.map((b) => b.text ?? "").join("") ?? "", options: {} });
				return queue.shift()!();
			},
		},
	});
}

test("§2.1: the first attempt states the length cap and the merge rule", async () => {
	const captured: Captured[] = [];
	const outcome = await runPlain([() => summaryOf(300, 2)], captured);
	assert.ok(outcome.ok);
	assert.match(captured[0]!.userText, new RegExp(`under ${SUMMARY_TARGET_CHARS.toLocaleString("en-US")} characters`));
	assert.match(captured[0]!.userText, /hard limit 40000/);
	assert.match(captured[0]!.userText, /merge and condense it — do not copy it wholesale/);
	assert.match(captured[0]!.userText, /most recent request verbatim/);
});

test("§2.1: the retry hint names the real failure — too long asks to shorten, empty asks to complete", async () => {
	const long: Captured[] = [];
	const shortened = await runPlain([() => summaryOf(45_000, 2), () => summaryOf(300, 2)], long);
	assert.ok(shortened.ok);
	const retry = long[1]!.userText;
	assert.match(retry, /TOO LONG \(over 40000 characters\)/);
	assert.match(retry, /Shorten it/);
	assert.doesNotMatch(retry, /empty, truncated or reasoning-only/);

	const empty: Captured[] = [];
	const filled = await runPlain([() => reasoningOnly(400), () => summaryOf(300, 2)], empty);
	assert.ok(filled.ok);
	assert.match(empty[1]!.userText, /empty, truncated or reasoning-only/);
	assert.doesNotMatch(empty[1]!.userText, /TOO LONG/);
});

test("§2.1: soft gates accept after the retry and are recorded; hard gates and 1.5× overflow still refuse", async () => {
	const headingless = () => summaryOf(300, 0);
	const softHeadings = await runPlain([headingless, headingless], []);
	assert.ok(softHeadings.ok);
	assert.equal(softHeadings.retried, true);
	assert.deepEqual(softHeadings.softFailures, ["assembled:headings"]);

	const slightlyLong = () => summaryOf(45_000, 2);
	const softLength = await runPlain([slightlyLong, slightlyLong], []);
	assert.ok(softLength.ok);
	assert.deepEqual(softLength.softFailures, ["assembled:max-length"]);

	const tooLong = await runPlain([() => summaryOf(61_000, 2), () => summaryOf(61_000, 2)], []);
	assert.ok(!tooLong.ok);
	assert.equal(tooLong.reason, "validation");
	assert.deepEqual(tooLong.failures, ["assembled:max-length"]);
	assert.equal(tooLong.attempts, 2);

	const listing = () => assistantOf("<read-files>\n/a.ts\n</read-files>\n\n<modified-files>\n/b.ts\n</modified-files>");
	const listingOnly = await runPlain([listing, listing], []);
	assert.ok(!listingOnly.ok);
	assert.ok("failures" in listingOnly && listingOnly.failures.includes("assembled:file-listing-only"));

	const mixed = await runPlain([headingless, () => reasoningOnly(300)], []);
	assert.ok(!mixed.ok, "a hard gate alongside a soft one still refuses");
});

test("§2.1: softAcceptable and retryHint are pure", () => {
	const t = thresholds();
	assert.equal(softAcceptable(["assembled:headings"], "## a\nprose ".repeat(10), t), true);
	assert.equal(softAcceptable(["assembled:max-length"], "x".repeat(60_000), t), true);
	assert.equal(softAcceptable(["assembled:max-length"], "x".repeat(60_001), t), false);
	assert.equal(softAcceptable(["assembled:max-length", "sub:stopReason"], "x".repeat(1000), t), false);
	assert.equal(softAcceptable(["assembled:headings"], "<read-files>\n/a\n</read-files>", t), false);
	assert.equal(softAcceptable([], "x".repeat(1000), t), false);
	assert.match(retryHint(["assembled:max-length"], t), /Shorten/);
	assert.match(retryHint(["sub:reasoning-only"], t), /empty, truncated or reasoning-only/);
	assert.match(retryHint(["assembled:headings"], t), /section headings/);
	assert.match(retryHint(["assembled:split-missing-section"], t), /failed validation/);
});
