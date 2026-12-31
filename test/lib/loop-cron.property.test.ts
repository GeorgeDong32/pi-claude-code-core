import { describe, expect, it } from "vitest";
import * as fc from "fast-check";

import { cronToHuman, nextCronRunMs, parseCronExpression } from "../../extensions/loop/cron.ts";

const field = (min: number, max: number): fc.Arbitrary<string> =>
	fc.oneof(
		fc.constant("*"),
		fc.integer({ min, max }).map((n) => String(n)),
		fc.record({ a: fc.integer({ min, max }), b: fc.integer({ min, max }) }).map(({ a, b }) => `${Math.min(a, b)}-${Math.max(a, b)}`),
		fc.integer({ min: 2, max: Math.max(2, max - min) }).map((step) => `*/${step}`),
		fc.array(fc.integer({ min, max }), { minLength: 2, maxLength: 4 }).map((list) => [...new Set(list)].join(",")),
	);

const cronExpression = fc.record({
	minute: field(0, 59),
	hour: field(0, 23),
	dom: field(1, 31),
	month: field(1, 12),
	dow: field(0, 7),
}).map(({ minute, hour, dom, month, dow }) => `${minute} ${hour} ${dom} ${month} ${dow}`);

const epoch2027 = Date.UTC(2027, 0, 1);

describe("loop cron properties", () => {
	it("any string is accepted without throwing: null or a strictly later minute-aligned run", () => {
		fc.assert(
			fc.property(fc.string({ maxLength: 60 }), fc.nat({ max: 100_000_000_000 }).map((n) => epoch2027 + n), (expr, afterMs) => {
				let result: number | null = null;
				expect(() => {
					result = nextCronRunMs(expr, afterMs);
				}).not.toThrow();
				if (result !== null) {
					expect(result).toBeGreaterThan(afterMs);
					expect(result % 60_000).toBe(0);
				}
				expect(() => cronToHuman(expr)).not.toThrow();
			}),
			{ numRuns: 600, seed: 20270101 },
		);
	});

	it("valid expressions produce a strictly increasing, minute-aligned chain while one exists", () => {
		fc.assert(
			fc.property(cronExpression, fc.nat({ max: 86_400_000 * 30 }).map((n) => epoch2027 + n), (expr, afterMs) => {
				expect(() => parseCronExpression(expr)).not.toThrow();
				let prev = afterMs;
				for (let step = 0; step < 3; step++) {
					const next = nextCronRunMs(expr, prev);
					if (next === null) break;
					expect(next).toBeGreaterThan(prev);
					expect(next % 60_000).toBe(0);
					prev = next;
				}
			}),
			{ numRuns: 300, seed: 20270101 },
		);
	});

	it("dow 7 normalizes to Sunday: 0 and 7 produce the same schedule", () => {
		fc.assert(
			fc.property(cronExpression, fc.nat({ max: 86_400_000 }).map((n) => epoch2027 + n), (expr, afterMs) => {
				const withDow0 = `${expr.slice(0, expr.lastIndexOf(" "))} 0`;
				const withDow7 = `${expr.slice(0, expr.lastIndexOf(" "))} 7`;
				expect(parseCronExpression(withDow7).dow.values).toEqual(parseCronExpression(withDow0).dow.values);
				expect(nextCronRunMs(withDow7, afterMs)).toBe(nextCronRunMs(withDow0, afterMs));
			}),
			{ numRuns: 200, seed: 20270101 },
		);
	});
});
