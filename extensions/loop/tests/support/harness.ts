import type { LoopClock, LoopJob } from "../../types.ts";
import type { LoopUiFacade } from "../../scheduler.ts";
import { resetLoopRegistryForTests } from "../../registry.ts";

export interface TestCtxOptions {
	idle?: boolean;
	pending?: boolean;
	hasUI?: boolean;
	isIdleThrows?: boolean;
}

export function makeCtx(opts: TestCtxOptions = {}): Record<string, unknown> {
	return {
		cwd: "/tmp",
		hasUI: opts.hasUI ?? false,
		mode: "print",
		ui: {
			notify: () => {},
			setStatus: () => {},
			setWidget: () => {},
		},
		isIdle: () => {
			if (opts.isIdleThrows) throw new Error("host gone");
			return opts.idle ?? true;
		},
		hasPendingMessages: () => opts.pending ?? false,
	};
}

export type FakeCtx = ReturnType<typeof makeCtx>;

export class ManualClock implements LoopClock {
	nowMs: number;
	handlers = new Map<ReturnType<typeof setInterval>, () => void>();
	cleared: ReturnType<typeof setInterval>[] = [];
	private seq = 0;

	constructor(start = 1_700_000_000_000) {
		this.nowMs = start;
	}

	now(): number {
		return this.nowMs;
	}

	advance(ms: number): void {
		this.nowMs += ms;
	}

	setInterval(fn: () => void, _ms: number): ReturnType<typeof setInterval> {
		const handle = this.seq++ as unknown as ReturnType<typeof setInterval>;
		this.handlers.set(handle, fn);
		return handle;
	}

	clearInterval(timer: ReturnType<typeof setInterval>): void {
		this.handlers.delete(timer);
		this.cleared.push(timer);
	}

	fireAll(): void {
		for (const fn of [...this.handlers.values()]) fn();
	}
}

export interface RecordedNotify {
	msg: string;
	level: "info" | "warning" | "error";
}

export interface LoopHarnessOptions {
	idle?: boolean;
	pending?: boolean;
	hasBlockingGoal?: boolean;
	subagentChild?: boolean;
	hasUI?: boolean;
}

export interface LoopHarness {
	clock: ManualClock;
	sent: Array<{ message: { customType?: string; content?: unknown; display?: boolean; details?: unknown }; opts?: unknown }>;
	userMessages: Array<{ text: string; opts?: unknown }>;
	notifies: RecordedNotify[];
	published: unknown[];
	ctx: FakeCtx;
}

export function makeUiFacadeStub(): LoopUiFacade & { syncs: number; clears: number } {
	const syncs: number[] = [];
	const clears: number[] = [];
	return {
		sync: () => syncs.push(1),
		clear: () => clears.push(1),
		stop: () => {},
		dispose: () => {},
		get syncs() {
			return syncs.length;
		},
		get clears() {
			return clears.length;
		},
	};
}

export function freshRegistry(): void {
	resetLoopRegistryForTests();
}

export function job(overrides: Partial<LoopJob> = {}): LoopJob {
	return {
		id: "lp-1",
		kind: "interval",
		prompt: "check ci",
		schedule: "every 5m",
		intervalMs: 300_000,
		recurring: true,
		status: "active",
		createdAt: 1_700_000_000_000,
		expiresAt: 1_700_000_000_000 + 7 * 86_400_000,
		nextFireAt: 1_700_000_060_000,
		lastFiredAt: null,
		due: false,
		runCount: 0,
		consecutiveErrors: 0,
		...overrides,
	};
}
