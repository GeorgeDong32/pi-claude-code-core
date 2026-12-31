import assert from "node:assert/strict";
import test from "node:test";

import { cronToHuman, nextCronRunMs, parseCronExpression } from "../cron.ts";

const at = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min, 0, 0).getTime();
const show = (ms: number | null) => (ms === null ? "null" : new Date(ms).toString());

test("parseCronExpression validates fields strictly", () => {
	assert.ok(parseCronExpression("*/5 * * * *"));
	assert.ok(parseCronExpression("0 9 * * 1-5"));
	assert.ok(parseCronExpression("30 21 1,15 * 0"));
	assert.throws(() => parseCronExpression("* * * *"), /5 fields/);
	assert.throws(() => parseCronExpression("* * * * * *"), /5 fields/);
	assert.throws(() => parseCronExpression("60 * * * *"), /out of range/);
	assert.throws(() => parseCronExpression("* 24 * * *"), /out of range/);
	assert.throws(() => parseCronExpression("* * 0 * *"), /out of range/);
	assert.throws(() => parseCronExpression("* * * 0 *"), /out of range/);
	assert.throws(() => parseCronExpression("* * * 13 *"), /out of range/);
	assert.ok(parseCronExpression("* * * * 7"), "7 normalizes to Sunday rather than throwing");
	assert.throws(() => parseCronExpression("*/0 * * * *"), /step must be >= 1/);
	assert.throws(() => parseCronExpression("5-1 * * * *"), /out of range/);
	assert.throws(() => parseCronExpression("a * * * *"), /invalid cron minute part/);
});

test("nextCronRunMs: basic stepping across minute/hour/day", () => {
	const base = at(2026, 12, 31, 10, 0);
	assert.equal(nextCronRunMs("* * * * *", base), at(2026, 12, 31, 10, 1), "next minute");
	assert.equal(nextCronRunMs("*/5 * * * *", base), at(2026, 12, 31, 10, 5), "next 5m step");
	assert.equal(nextCronRunMs("0 9 * * *", base), at(2027, 1, 1, 9, 0), "next daily 09:00");
	assert.equal(nextCronRunMs("30 10 * * *", base), at(2026, 12, 31, 10, 30), "same day later minute");
	assert.equal(nextCronRunMs("15 10 * * *", base), at(2026, 12, 31, 10, 15) > base ? at(2026, 12, 31, 10, 15) : at(2026, 12, 31, 10, 16) === 0 ? null : at(2027, 1, 1, 10, 15), "strictly after: minute 15 of 10 o'clock passed → tomorrow");
});

test("nextCronRunMs: lists, ranges with steps", () => {
	const base = at(2026, 12, 31, 8, 0);
	assert.equal(nextCronRunMs("0 9,18 * * *", base), at(2026, 12, 31, 9, 0));
	assert.equal(nextCronRunMs("0 9-11/2 * * *", base), at(2026, 12, 31, 9, 0), "range with step 9-11/2 → 9,11");
	assert.equal(nextCronRunMs("10 8 * * *", base), at(2026, 12, 31, 8, 10));
});

test("nextCronRunMs: day-of-week 7 normalizes to Sunday 0", () => {
	const base = at(2026, 12, 31, 12, 0);
	const sunday = at(2027, 1, 3, 9, 0);
	assert.equal(new Date(sunday).getDay(), 0);
	assert.equal(nextCronRunMs("0 9 * * 0", base), sunday, "0=Sunday");
	assert.equal(nextCronRunMs("0 9 * * 7", base), sunday, "7 normalizes to Sunday");
});

test("nextCronRunMs: Vixie DoM/DoW OR semantics when both restricted", () => {
	const base = at(2026, 12, 31, 12, 0);
	const jan1 = at(2027, 1, 1, 7, 0);
	const jan2 = at(2027, 1, 2, 7, 0);
	const jan3 = at(2027, 1, 3, 7, 0);
	assert.equal(nextCronRunMs("0 7 1 * *", base), jan1, "dom only: 1st");
	assert.equal(nextCronRunMs("0 7 * * 0", base), jan3, "dow only: Sunday");
	const next = nextCronRunMs("0 7 1 * 1", base);
	assert.ok(next === jan1 || next === jan4OrLater(jan3), "OR: matches dom 1 or Mondays");
	assert.equal(next, jan1, "Jan 1 2027 is a Friday and dom=1 → OR picks it first");
	void jan2;
});

function jan4OrLater(after: number): number {
	const next = after + 7 * 86_400_000;
	return next;
}

test("nextCronRunMs: AND semantics when one side is a wildcard", () => {
	const base = at(2026, 12, 31, 12, 0);
	assert.equal(nextCronRunMs("0 7 1 * *", base), at(2027, 1, 1, 7, 0), "dow wildcard → dom only");
	assert.equal(nextCronRunMs("0 7 * * 1", base), at(2027, 1, 4, 7, 0), "dom wildcard → Monday (Jan 4)");
});

test("nextCronRunMs: leap year February 29", () => {
	const base = at(2027, 12, 31, 12, 0);
	const feb29 = nextCronRunMs("0 9 29 2 *", base);
	assert.ok(feb29 !== null);
	const d = new Date(feb29);
	assert.equal(d.getFullYear(), 2028);
	assert.equal(d.getMonth(), 1);
	assert.equal(d.getDate(), 29);
	assert.equal(d.getHours(), 9);
});

test("nextCronRunMs: impossible expressions return null without looping", () => {
	const base = at(2026, 12, 31, 12, 0);
	const started = Date.now();
	assert.equal(nextCronRunMs("0 9 31 2 *", base), null, "Feb 31 does not exist");
	assert.equal(nextCronRunMs("0 9 30 2 *", base), null);
	assert.equal(nextCronRunMs("90 * * * *", base), null, "invalid field → null");
	assert.ok(Date.now() - started < 500, "impossible search terminates fast");
});

test("nextCronRunMs never returns a time at or before `afterMs`", () => {
	for (const expr of ["* * * * *", "*/7 * * * *", "59 23 * * *", "0 0 1 1 *", "30 12 * * 1-5"]) {
		for (let i = 0; i < 30; i++) {
			const after = at(2026, 6, 15, 9, 0) + i * 907_000;
			const next = nextCronRunMs(expr, after);
			assert.ok(next !== null && next > after, `${expr} after ${after} → ${show(next)}`);
		}
	}
});

test("nextCronRunMs survives DST-like day boundary rollover", () => {
	const before = at(2026, 3, 7, 23, 59);
	const next = nextCronRunMs("0 2 * * *", before);
	assert.ok(next !== null && next > before);
	const parsed = new Date(next!);
	assert.ok(parsed.getDate() === 8 || parsed.getDate() === 9, "lands on the next existing 02:00 local slot");
});

test("cronToHuman summarizes common shapes and falls back verbatim", () => {
	assert.equal(cronToHuman("*/5 * * * *"), "every 5m");
	assert.equal(cronToHuman("0 9 * * *"), "daily 09:00");
	assert.equal(cronToHuman("0 9 * * 1-5"), "weekdays 09:00");
	assert.equal(cronToHuman("30 8 * * 0,6"), "weekends 08:30");
	assert.equal(cronToHuman("15 6 * * 1"), "Mon 06:15");
	assert.equal(cronToHuman("0,30 * * * *"), "every 30m", ":00/:30 uniform minute pairs read as every 30m");
	assert.equal(cronToHuman("0 9 1 * *"), "0 9 1 * *", "monthly not simplified → verbatim");
});

test("strict syntax: a step on a bare value is rejected; dow ranges ending in 7 wrap Sunday", () => {
	assert.throws(() => parseCronExpression("5/2 * * * *"), /step requires/, "vixie 5/2 = 5-max/2 is out of the strict grammar");
	assert.throws(() => parseCronExpression("* 1/2 * * *"), /step requires/);
	const wrap = parseCronExpression("0 9 * * 5-7");
	assert.deepEqual([...wrap.dow.values].sort((a, b) => a - b), [0, 5, 6], "5-7 = Fri, Sat, Sun(0)");
	assert.equal(nextCronRunMs("0 9 * * 0-7", at(2026, 12, 31, 10, 0)), at(2027, 1, 1, 9, 0), "0-7 is the whole week");
});

test("F8: describeTimes — hourly-at-minute vs star-hour vs fixed time", () => {
	assert.equal(cronToHuman("9 * * * *"), "hourly at :09", "minute fixed + hour wildcard");
	assert.equal(cronToHuman("* 9 * * *"), "* 9 * * *", "star minute + fixed hour stays verbatim");
	assert.equal(cronToHuman("0 9 * * *"), "daily 09:00");
	assert.equal(cronToHuman("30 8 * * 0,6"), "weekends 08:30");
});

test("F8: normalizeDow expands a-7/step without inventing Sunday", () => {
	const dow = (expr: string) => [...parseCronExpression(expr).dow.values].sort((a, b) => a - b);
	assert.deepEqual(dow("* * * * 4-7/2"), [4, 6], "4-7/2 = Thu,Sat — 7 is not in the step set");
	assert.deepEqual(dow("* * * * 5-7/2"), [0, 5], "5-7/2 = Fri,Sun(0)");
	assert.deepEqual(dow("* * * * 1-7"), [0, 1, 2, 3, 4, 5, 6]);
	assert.deepEqual(dow("* * * * 0-7"), [0, 1, 2, 3, 4, 5, 6]);
	assert.deepEqual(dow("* * * * 7"), [0]);
	assert.equal(nextCronRunMs("* * * * 4-7/2", at(2027, 1, 3, 12, 0)), at(2027, 1, 7, 0, 0), "no spurious Sunday: next is Thursday");
});
