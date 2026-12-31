type FieldSet = {
	values: Set<number>;
	wildcard: boolean;
};

interface CronFields {
	minute: FieldSet;
	hour: FieldSet;
	dom: FieldSet;
	month: FieldSet;
	dow: FieldSet;
	domWildcard: boolean;
	dowWildcard: boolean;
	minuteWildcard: boolean;
	hourWildcard: boolean;
	monthWildcard: boolean;
}

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isLeapYear(year: number): boolean {
	return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
	if (month === 1 && isLeapYear(year)) return 29;
	return MONTH_DAYS[month]!;
}

function parsePart(raw: string, min: number, max: number, label: string): number[] {
	const values: number[] = [];
	for (const piece of raw.split(",")) {
		const match = piece.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
		if (!match) throw new Error(`invalid cron ${label} part "${piece}"`);
		const range = match[1]!;
		const stepRaw = match[2];
		let lo: number;
		let hi: number;
		if (range === "*") {
			lo = min;
			hi = max;
		} else if (range.includes("-")) {
			const [a, b] = range.split("-").map(Number) as [number, number];
			lo = a;
			hi = b;
		} else {
			lo = Number(range);
			hi = lo;
		}
		if (!Number.isInteger(lo) || !Number.isInteger(hi)) throw new Error(`invalid cron ${label} part "${piece}"`);
		if (lo < min || hi > max || lo > hi) throw new Error(`cron ${label} value out of range (${min}-${max}): "${piece}"`);
		if (stepRaw !== undefined && range !== "*" && !range.includes("-")) {
			throw new Error(`cron ${label} step requires * or a range: "${piece}"`);
		}
		let step = 1;
		if (stepRaw !== undefined) {
			step = Number(stepRaw);
			if (!Number.isInteger(step) || step < 1) throw new Error(`cron ${label} step must be >= 1: "${piece}"`);
		}
		if (stepRaw !== undefined && match[1] === "*" && step === 1) {
			for (let v = lo; v <= hi; v++) values.push(v);
			continue;
		}
		for (let v = lo; v <= hi; v += step) values.push(v);
	}
	return values;
}

function parseField(raw: string, min: number, max: number, label: string): FieldSet {
	const values = parsePart(raw, min, max, label);
	return { values: new Set(values), wildcard: raw === "*" };
}

function normalizeDow(raw: string): string {
	const parts = raw.split(",").map((piece) => {
		const m = piece.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
		if (!m) return piece;
		const fix = (token: string): string => {
			const n = Number(token);
			if (!Number.isInteger(n) || n !== 7) return token;
			return "0";
		};
		if (m[1] === "*") return piece;
		if (m[1]!.includes("-")) {
			const [a, b] = m[1]!.split("-");
			const na = Number(a);
			const nb = Number(b);
			if (na === 7 && nb === 7) return "0";
			if (na === 7) throw new Error("cron day-of-week range 7-x is ambiguous; use 0-x (0=Sunday)");
			if (nb === 7) {
				if (na < 0 || na > 7) throw new Error(`cron day-of-week value out of range (0-7): "${piece}"`);
				const step = m[2] !== undefined ? Number(m[2]) : 1;
				if (!Number.isInteger(step) || step < 1) throw new Error(`cron day-of-week step must be >= 1: "${piece}"`);
				const values: number[] = [];
				for (let v = na; v <= 7; v += step) values.push(v === 7 ? 0 : v);
				return values.join(",");
			}
			return piece;
		}
		const hasStep = m[2] !== undefined;
		const head = fix(m[1]!);
		return hasStep ? `${head}/${m[2]}` : head;
	});
	return parts.join(",");
}

export function parseCronExpression(expr: string): CronFields {
	const trimmed = expr.trim().replace(/\s+/g, " ");
	const raw = trimmed.split(" ");
	if (raw.length !== 5) throw new Error(`cron expression must have exactly 5 fields, got ${raw.length}`);
	const [minute, hour, dom, month, dow] = raw as [string, string, string, string, string];
	const dowNormalized = normalizeDow(dow);
	const minuteSet = parseField(minute, 0, 59, "minute");
	const hourSet = parseField(hour, 0, 23, "hour");
	const domSet = parseField(dom, 1, 31, "day-of-month");
	const monthSet = parseField(month, 1, 12, "month");
	const dowSet = parseField(dowNormalized, 0, 6, "day-of-week");
	return {
		minute: minuteSet,
		hour: hourSet,
		dom: domSet,
		month: monthSet,
		dow: dowSet,
		domWildcard: domSet.wildcard,
		dowWildcard: dowSet.wildcard,
		minuteWildcard: minuteSet.wildcard,
		hourWildcard: hourSet.wildcard,
		monthWildcard: monthSet.wildcard,
	};
}

function dayMatches(fields: CronFields, year: number, month: number, day: number): boolean {
	const domMatch = fields.dom.values.has(day);
	const jsDow = new Date(year, month, day).getDay();
	const dowMatch = fields.dow.values.has(jsDow);
	if (!fields.domWildcard && !fields.dowWildcard) return domMatch || dowMatch;
	return domMatch && dowMatch;
}

function monthMatches(fields: CronFields, jsMonth: number): boolean {
	return fields.month.values.has(jsMonth + 1);
}

/** Next local-time fire strictly after `afterMs`, or null when no minute in
 * the next 366 days matches (impossible expressions like `0 9 31 2 *`). */
export function nextCronRunMs(expr: string, afterMs: number): number | null {
	let fields: CronFields;
	try {
		fields = parseCronExpression(expr);
	} catch {
		return null;
	}
	const start = new Date(afterMs);
	const cursorStart = new Date(start.getFullYear(), start.getMonth(), start.getDate(), start.getHours(), start.getMinutes() + 1, 0, 0);
	const limitMs = cursorStart.getTime() + 366 * 86_400_000;
	let cursor = cursorStart;
	while (cursor.getTime() < limitMs) {
		const year = cursor.getFullYear();
		const month = cursor.getMonth();
		const day = cursor.getDate();
		if (!monthMatches(fields, month)) {
			const next = nextMatchingMonth(fields, year, month);
			if (!next) return null;
			cursor = new Date(next.year, next.month, 1, 0, 0, 0, 0);
			continue;
		}
		const dim = daysInMonth(year, month);
		const overflow = day > dim;
		if (overflow || !dayMatches(fields, year, month, day)) {
			cursor = advanceDay(year, month, overflow ? dim : day);
			continue;
		}
		const candidate = advanceWithinDay(fields, cursor);
		if (candidate !== null) return candidate < limitMs ? candidate : null;
		cursor = advanceDay(year, month, day);
	}
	return null;
}

function advanceDay(year: number, month: number, day: number): Date {
	if (day >= daysInMonth(year, month)) {
		return month === 11 ? new Date(year + 1, 0, 1, 0, 0, 0, 0) : new Date(year, month + 1, 1, 0, 0, 0, 0);
	}
	return new Date(year, month, day + 1, 0, 0, 0, 0);
}

function nextMatchingMonth(fields: CronFields, year: number, fromMonth: number): { year: number; month: number } | null {
	let month = fromMonth;
	let y = year;
	for (let step = 0; step < 12; step++) {
		month += 1;
		if (month > 11) {
			month = 0;
			y += 1;
		}
		if (monthMatches(fields, month)) return { year: y, month };
	}
	return null;
}

function advanceWithinDay(fields: CronFields, from: Date): number | null {
	const hour = from.getHours();
	if (!fields.hour.values.has(hour)) {
		const nextHour = smallestAbove(fields.hour.values, hour);
		if (nextHour === -1) return null;
		return new Date(from.getFullYear(), from.getMonth(), from.getDate(), nextHour, smallestAtLeast(fields.minute.values, 0), 0, 0).getTime();
	}
	const minute = from.getMinutes();
	const nextMinute = smallestAtLeast(fields.minute.values, minute);
	if (nextMinute !== -1) return new Date(from.getFullYear(), from.getMonth(), from.getDate(), hour, nextMinute, 0, 0).getTime();
	const nextHour = smallestAbove(fields.hour.values, hour);
	if (nextHour === -1) return null;
	return new Date(from.getFullYear(), from.getMonth(), from.getDate(), nextHour, smallestAtLeast(fields.minute.values, 0), 0, 0).getTime();
}

function smallestAbove(set: Set<number>, after: number): number {
	let best = -1;
	for (const value of set) {
		if (value > after && (best === -1 || value < best)) best = value;
	}
	return best;
}

function smallestAtLeast(set: Set<number>, after: number): number {
	let best = -1;
	for (const value of set) {
		if (value >= after && (best === -1 || value < best)) best = value;
	}
	return best;
}

export function normalizeCronExpression(expr: string): string {
	return expr.trim().replace(/\s+/g, " ");
}

const DOW_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function describeWeekdays(fields: CronFields): string {
	if (fields.dowWildcard) return "";
	const values = [...fields.dow.values].sort((a, b) => a - b);
	if (values.length === 5 && values.join(",") === "1,2,3,4,5") return "weekdays ";
	if (values.length === 2 && values[0] === 0 && values[1] === 6) return "weekends ";
	if (values.length === 1) return `${DOW_NAMES[values[0]!]} `;
	if (values.length === 7) return "";
	return `${values.map((v) => DOW_NAMES[v]!).join(",")} `;
}

function describeTimes(fields: CronFields): string | null {
	const hours = [...fields.hour.values].sort((a, b) => a - b);
	const minutes = [...fields.minute.values].sort((a, b) => a - b);
	if (fields.hourWildcard && !fields.minuteWildcard && minutes.length === 1) {
		return `hourly at :${String(minutes[0]!).padStart(2, "0")}`;
	}
	if (!fields.hourWildcard && !fields.minuteWildcard && hours.length === 1 && minutes.length === 1) {
		return `${String(hours[0]!).padStart(2, "0")}:${String(minutes[0]!).padStart(2, "0")}`;
	}
	return null;
}

function describeInterval(fields: CronFields): string | null {
	const minutes = [...fields.minute.values].sort((a, b) => a - b);
	if (!fields.minuteWildcard && fields.hourWildcard && fields.domWildcard && fields.dowWildcard && fields.monthWildcard) {
		if (minutes.length > 1) {
			const step = minutes[1]! - minutes[0]!;
			let uniform = true;
			for (let i = 2; i < minutes.length; i++) {
				if (minutes[i]! - minutes[i - 1]! !== step) uniform = false;
			}
			if (uniform && minutes[0] === 0) return `every ${step}m`;
		}
	}
	return null;
}

export function cronToHuman(expr: string): string {
	let fields: CronFields;
	try {
		fields = parseCronExpression(expr);
	} catch {
		return normalizeCronExpression(expr);
	}
	const interval = describeInterval(fields);
	if (interval) return interval;
	if (!fields.domWildcard || !fields.monthWildcard) return normalizeCronExpression(expr);
	const days = describeWeekdays(fields);
	const times = describeTimes(fields);
	if (times) {
		if (times.startsWith("hourly")) return times;
		if (days === "") return `daily ${times}`;
		return `${days}${times}`.trim();
	}
	return normalizeCronExpression(expr);
}
