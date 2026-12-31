import { cronToHuman, nextCronRunMs, normalizeCronExpression } from "./cron.ts";
import { DEFAULT_INTERVAL_MS, MAX_INTERVAL_MS, MIN_INTERVAL_MS } from "./types.ts";

export interface DurationParse {
	ok: true;
	ms: number;
}

export type DurationError = { ok: false; error: string };

const UNIT_ORDER = ["s", "m", "h", "d"] as const;
type Unit = (typeof UNIT_ORDER)[number];
const UNIT_MS: Record<Unit, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export function parseDurationMs(raw: string): DurationParse | DurationError {
	const text = raw.trim().toLowerCase();
	if (!/^(\d+[smhd])+$/.test(text)) {
		return { ok: false, error: `invalid duration "${raw}" (use forms like 5m, 1h30m, 2d)` };
	}
	let lastIndex: number = UNIT_ORDER.length;
	let total = 0;
	for (const match of text.matchAll(/(\d+)(s|m|h|d)/g)) {
		const unit = match[2] as Unit;
		const at = UNIT_ORDER.indexOf(unit);
		if (at >= lastIndex) {
			return { ok: false, error: `invalid duration "${raw}" (unit parts must not repeat and must go from large to small, like 1h30m)` };
		}
		lastIndex = at;
		total += Number(match[1]) * UNIT_MS[unit];
	}
	if (total < MIN_INTERVAL_MS) return { ok: false, error: `duration "${raw}" is below the 60s minimum` };
	if (total > MAX_INTERVAL_MS) return { ok: false, error: `duration "${raw}" exceeds the 7d maximum` };
	return { ok: true, ms: total };
}

export function durationToHuman(ms: number): string {
	if (ms % 86_400_000 === 0 && ms >= 86_400_000) return `${ms / 86_400_000}d`;
	if (ms % 3_600_000 === 0 && ms >= 3_600_000) return `${ms / 3_600_000}h`;
	if (ms % 60_000 === 0 && ms >= 60_000) return `${ms / 60_000}m`;
	return `${ms / 1_000}s`;
}

export interface ParsedCron {
	ok: true;
	cron: string;
	human: string;
	nextFireAt: number;
}

export type ParsedCronError = { ok: false; error: string };

export function parseCronAt(expr: string, now: number): ParsedCron | ParsedCronError {
	const normalized = normalizeCronExpression(expr);
	let next: number | null;
	try {
		next = nextCronRunMs(normalized, now);
	} catch {
		next = null;
	}
	if (next === null) {
		return { ok: false, error: `cron expression "${normalized}" has no future match locally (check field ranges)` };
	}
	return { ok: true, cron: normalized, human: cronToHuman(normalized), nextFireAt: next };
}

const CRON_FIELD = /^(\*|\*\/\d+|\d+|-\d+|\d+-\d+|\d+(?:-\d+)?\/\d+)$/;
const CRON_TOKEN = /^(?:\*|\*\/\d+|\d+(?:-\d+)?(?:\/\d+)?)$/;

export function looksLikeCronToken(token: string): boolean {
	return token.split(",").every((part) => CRON_TOKEN.test(part));
}

export const CRON_FIELD_RE = CRON_FIELD;

export interface RecurringPlan {
	kind: "interval" | "cron";
	schedule: string;
	humanSchedule: string;
	intervalMs?: number;
	cron?: string;
	nextFireAt: number;
}

export interface OncePlan {
	kind: "once";
	schedule: string;
	humanSchedule: string;
	nextFireAt: number;
}

export type SchedulePlan = RecurringPlan | OncePlan;

export interface PlannedSchedule {
	ok: true;
	plan: SchedulePlan;
}

export type PlannedScheduleError = { ok: false; error: string };

export function planSchedule(
	spec: { kind: "interval"; intervalRaw: string } | { kind: "cron"; cronRaw: string } | { kind: "once"; delayRaw: string },
	now: number,
): PlannedSchedule | PlannedScheduleError {
	if (spec.kind === "interval") {
		const parsed = parseDurationMs(spec.intervalRaw);
		if (!parsed.ok) return parsed;
		return {
			ok: true,
			plan: {
				kind: "interval",
				schedule: `every ${durationToHuman(parsed.ms)}`,
				humanSchedule: `every ${durationToHuman(parsed.ms)}`,
				intervalMs: parsed.ms,
				nextFireAt: now + parsed.ms,
			},
		};
	}
	if (spec.kind === "once") {
		const parsed = parseDurationMs(spec.delayRaw);
		if (!parsed.ok) return parsed;
		return {
			ok: true,
			plan: {
				kind: "once",
				schedule: `in ${durationToHuman(parsed.ms)}`,
				humanSchedule: `in ${durationToHuman(parsed.ms)}`,
				nextFireAt: now + parsed.ms,
			},
		};
	}
	const parsed = parseCronAt(spec.cronRaw, now);
	if (!parsed.ok) return parsed;
	return {
		ok: true,
		plan: {
			kind: "cron",
			schedule: parsed.cron,
			humanSchedule: parsed.human,
			cron: parsed.cron,
			nextFireAt: parsed.nextFireAt,
		},
	};
}

export const DEFAULT_INTERVAL_LABEL = durationToHuman(DEFAULT_INTERVAL_MS);

export interface Flags {
	now?: boolean;
	delay?: boolean;
	max?: number;
	once?: boolean;
}

export type FlagsError = { ok: false; error: string };

export function parseFlags(tokens: string[]): { ok: true; flags: Flags; rest: string[] } | FlagsError {
	const flags: Flags = {};
	let index = 0;
	while (index < tokens.length) {
		const token = tokens[index]!;
		if (token === "--now") {
			flags.now = true;
			index += 1;
			continue;
		}
		if (token === "--delay") {
			flags.delay = true;
			index += 1;
			continue;
		}
		if (token === "--once") {
			flags.once = true;
			index += 1;
			continue;
		}
		if (token === "--max") {
			const value = tokens[index + 1];
			if (value === undefined || !/^\d+$/.test(value) || Number(value) < 1) {
				return { ok: false, error: "--max needs a positive integer (N >= 1)" };
			}
			flags.max = Number(value);
			index += 2;
			continue;
		}
		if (token.startsWith("--")) return { ok: false, error: `unknown flag "${token}" (supported: --now, --delay, --max N, --once)` };
		break;
	}
	if (flags.now && flags.delay) return { ok: false, error: "--now and --delay contradict each other; pass at most one" };
	return { ok: true, flags, rest: tokens.slice(index) };
}
