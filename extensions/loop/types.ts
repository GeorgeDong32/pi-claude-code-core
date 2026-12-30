export type LoopJobKind = "interval" | "cron" | "once";

export interface LoopJob {
	id: string;
	kind: LoopJobKind;
	prompt: string;
	schedule: string;
	intervalMs?: number;
	cron?: string;
	recurring: boolean;
	status: "active" | "paused";
	pauseReason?: string;
	createdAt: number;
	expiresAt: number;
	nextFireAt: number | null;
	lastFiredAt: number | null;
	due: boolean;
	runCount: number;
	maxRuns?: number;
	consecutiveErrors: number;
}

export interface LoopClock {
	now(): number;
	setInterval(fn: () => void, ms: number): ReturnType<typeof setInterval>;
	clearInterval(timer: ReturnType<typeof setInterval>): void;
}

export const realLoopClock: LoopClock = {
	now: () => Date.now(),
	setInterval: (fn, ms) => setInterval(fn, ms),
	clearInterval: (timer) => clearInterval(timer),
};

export const TICK_MS = 1_000;
export const MIN_INTERVAL_MS = 60_000;
export const MAX_INTERVAL_MS = 7 * 86_400_000;
export const DEFAULT_INTERVAL_MS = 10 * 60_000;
export const DEFAULT_MAX_AGE_MS = 7 * 86_400_000;
export const MAX_JOBS = 10;
export const SLEEP_JUMP_MS = 60_000;
export const CRON_BUSY_GRACE_MS = 120_000;
export const CONSECUTIVE_ERROR_LIMIT = 2;
