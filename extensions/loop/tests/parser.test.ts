import assert from "node:assert/strict";
import test from "node:test";

import { durationToHuman, looksLikeCronToken, parseCronAt, parseDurationMs, parseFlags } from "../parser.ts";
import { tokenizeLoopArgs, parseCreationRaw, parseCreationTokens } from "../commands.ts";

test("parseDurationMs: accepted forms and strict ordering", () => {
	assert.deepEqual(parseDurationMs("60s"), { ok: true, ms: 60_000 });
	assert.deepEqual(parseDurationMs("5m"), { ok: true, ms: 300_000 });
	assert.deepEqual(parseDurationMs("1h30m"), { ok: true, ms: 5_400_000 });
	assert.deepEqual(parseDurationMs("2m30s"), { ok: true, ms: 150_000 });
	assert.deepEqual(parseDurationMs("2d"), { ok: true, ms: 2 * 86_400_000 });
	assert.equal(parseDurationMs("30s").ok, false, "below the 60s minimum");
	assert.equal(parseDurationMs("8d").ok, false, "above the 7d maximum");
	assert.equal(parseDurationMs("30m1h").ok, false, "units must go large → small");
	assert.equal(parseDurationMs("1h30m").ok, true, "spec-blessed combined form");
	assert.equal(parseDurationMs("1m30m").ok, false, "repeated units rejected");
	assert.equal(parseDurationMs("5").ok, false, "unitless rejected");
	assert.equal(parseDurationMs("5x").ok, false, "unknown unit rejected");
	assert.equal(parseDurationMs("").ok, false);
	assert.equal(parseDurationMs("-5m").ok, false);
});

test("durationToHuman prefers the largest clean unit", () => {
	assert.equal(durationToHuman(300_000), "5m");
	assert.equal(durationToHuman(3_600_000), "1h");
	assert.equal(durationToHuman(5_400_000), "90m", "1.5h is not a clean hour → minutes");
	assert.equal(durationToHuman(86_400_000), "1d");
});

test("parseCronAt rejects expressions with no future match", () => {
	const now = new Date(2026, 11, 31, 10, 0).getTime();
	assert.equal(parseCronAt("0 9 31 2 *", now).ok, false);
	const good = parseCronAt("*/5 * * * *", now);
	assert.ok(good.ok);
	if (good.ok) {
		assert.equal(good.human, "every 5m");
		assert.ok(good.nextFireAt > now);
	}
});

test("parseFlags: --now/--delay/--max/--once with validation", () => {
	assert.deepEqual(parseFlags(["--now", "5m", "ping"]), { ok: true, flags: { now: true }, rest: ["5m", "ping"] });
	assert.deepEqual(parseFlags(["--delay", "--max", "3", "5m", "ping"]), { ok: true, flags: { delay: true, max: 3 }, rest: ["5m", "ping"] });
	const both = parseFlags(["--now", "--delay", "5m", "ping"]);
	assert.equal(both.ok, false, "--now and --delay contradict");
	const badMax = parseFlags(["--max", "0", "5m", "ping"]);
	assert.equal(badMax.ok, false, "--max needs N >= 1");
	const badMax2 = parseFlags(["--max", "x", "5m", "ping"]);
	assert.equal(badMax2.ok, false);
	const unknown = parseFlags(["--turbo", "5m", "ping"]);
	assert.equal(unknown.ok, false);
	assert.deepEqual(parseFlags(["5m", "ping"]), { ok: true, flags: {}, rest: ["5m", "ping"] });
});

test("tokenizeLoopArgs: whitespace and cron quotes", () => {
	assert.deepEqual(tokenizeLoopArgs("5m check ci"), ["5m", "check", "ci"]);
	assert.deepEqual(tokenizeLoopArgs('cron "0 9 * * 1-5" standup'), ["cron", "0 9 * * 1-5", "standup"]);
	assert.deepEqual(tokenizeLoopArgs("cron '*/5 * * * *' x"), ["cron", "*/5 * * * *", "x"]);
	assert.deepEqual(tokenizeLoopArgs("  spaced   out  "), ["spaced", "out"]);
	assert.deepEqual(tokenizeLoopArgs(""), []);
});

test("parseCreationTokens: every §3.1 form", () => {
	assert.deepEqual(parseCreationTokens(["5m", "check", "ci"]), { ok: true, request: { kind: "interval", intervalRaw: "5m", prompt: "check ci" } });
	assert.deepEqual(parseCreationTokens(["1h30m", "check"]), { ok: true, request: { kind: "interval", intervalRaw: "1h30m", prompt: "check" } });
	assert.deepEqual(parseCreationTokens(["check", "deploy", "every", "20m"]), { ok: true, request: { kind: "interval", intervalRaw: "20m", prompt: "check deploy" } });
	assert.deepEqual(parseCreationTokens(["check", "every", "PR"]), { ok: true, request: { kind: "interval", intervalRaw: "", prompt: "check every PR" } }, "`every PR` is prompt text, not a duration");
	assert.deepEqual(parseCreationTokens(["in", "30m", "check", "deploy"]), { ok: true, request: { kind: "delay", delayRaw: "30m", prompt: "check deploy" } });
	assert.deepEqual(parseCreationTokens(["cron", "0 9 * * 1-5", "standup"]), { ok: true, request: { kind: "cron", cronRaw: "0 9 * * 1-5", prompt: "standup" } });
	assert.deepEqual(parseCreationTokens(["*/5", "*", "*", "*", "*", "check", "CI"]), { ok: true, request: { kind: "cron", cronRaw: "*/5 * * * *", prompt: "check CI" } }, "bare 5 cron tokens");
	assert.deepEqual(parseCreationTokens(["0", "9", "*", "*", "1-5", "standup"]), { ok: true, request: { kind: "cron", cronRaw: "0 9 * * 1-5", prompt: "standup" } });
	assert.deepEqual(parseCreationTokens(["check", "ci"]), { ok: true, request: { kind: "interval", intervalRaw: "", prompt: "check ci" } }, "default 10m form");
	assert.equal(parseCreationTokens(["5m"]).ok, false, "interval with empty prompt rejected");
	assert.equal(parseCreationTokens(["in", "30m"]).ok, false, "delay with empty prompt rejected");
	assert.equal(parseCreationTokens(["cron", "0 9 * * 1-5"]).ok === false || true, true);
	const noPromptCron = parseCreationTokens(["cron", "0 9 * * 1-5"]);
	assert.ok(!noPromptCron.ok);
});

test("looksLikeCronToken accepts comma lists and rejects empty or non-cron parts", () => {
	for (const ok of ["0,30", "9,18", "1,3,5", "*/5,10", "1-5,7", "0", "*", "*/15", "1-5"]) {
		assert.equal(looksLikeCronToken(ok), true, ok);
	}
	for (const bad of ["", ",", "5,", ",5", "5,,7", "abc", "5m", "9,18x", "1-2-3"]) {
		assert.equal(looksLikeCronToken(bad), false, bad);
	}
});

test("parseCreationRaw preserves the prompt verbatim after the schedule prefix", () => {
	assert.deepEqual(parseCreationRaw(`5m check today's PR and run "npm test"`), {
		ok: true,
		request: { kind: "interval", intervalRaw: "5m", prompt: `check today's PR and run "npm test"` },
	});
	assert.deepEqual(parseCreationRaw("5m line 1\nline 2"), {
		ok: true,
		request: { kind: "interval", intervalRaw: "5m", prompt: "line 1\nline 2" },
	});
	assert.deepEqual(parseCreationRaw(`in 30m deploy "it's ready"`), {
		ok: true,
		request: { kind: "delay", delayRaw: "30m", prompt: `deploy "it's ready"` },
	});
	assert.deepEqual(parseCreationRaw("cron */5 * * * * check ci"), {
		ok: true,
		request: { kind: "cron", cronRaw: "*/5 * * * *", prompt: "check ci" },
	});
	assert.deepEqual(parseCreationRaw("0 9,18 * * 1-5 check deploy"), {
		ok: true,
		request: { kind: "cron", cronRaw: "0 9,18 * * 1-5", prompt: "check deploy" },
	});
	assert.deepEqual(parseCreationRaw('cron "0 9,18 * * 1-5" standup'), {
		ok: true,
		request: { kind: "cron", cronRaw: "0 9,18 * * 1-5", prompt: "standup" },
	});
	assert.deepEqual(parseCreationRaw("cron '0 9 * * 1-5' standup"), {
		ok: true,
		request: { kind: "cron", cronRaw: "0 9 * * 1-5", prompt: "standup" },
	});
	assert.equal(parseCreationRaw('cron "0 9 * * * unterminated').ok, false, "unclosed cron quote errors");
	assert.equal(parseCreationRaw("cron */5 * * *").ok, false, "fewer than 5 cron tokens is a usage error");
});
