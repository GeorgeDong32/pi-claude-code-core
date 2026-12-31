import type { AgentEndEvent, ExtensionContext, SessionShutdownEvent, SessionStartEvent } from "@earendil-works/pi-coding-agent";
import { diag } from "../../lib/diag.ts";
import { GOAL_MUTEX_MESSAGE } from "../../lib/session-exclusivity.ts";
import { lastAssistantStopReason } from "../goal/goal-turn-usage.ts";
import { notify as uiNotify } from "../ui/notify.ts";
import { dispatchPrompt, type LoopDispatchApi } from "./dispatch.ts";
import { nextCronRunMs } from "./cron.ts";
import { loopRegistry } from "./registry.ts";
import {
	type LoopClock,
	type LoopJob,
	CONSECUTIVE_ERROR_LIMIT,
	CRON_BUSY_GRACE_MS,
	DEFAULT_MAX_AGE_MS,
	MAX_JOBS,
	SLEEP_JUMP_MS,
	TICK_MS,
} from "./types.ts";

export interface LoopUiFacade {
	sync(ctx: ExtensionContext): void;
	clear(ctx: ExtensionContext): void;
	stop(): void;
	dispose(): void;
}

export interface LoopSchedulerDeps {
	clock: LoopClock;
	ui: LoopUiFacade;
	api: LoopDispatchApi;
	notify: (ctx: ExtensionContext, msg: string, level: "info" | "warning" | "error") => void;
	publish: (loop: {
		active: boolean;
		activeCount: number;
		pausedCount: number;
		nextFireAt: number | null;
		summary: string | null;
		jobs: readonly {
			id: string;
			kind: LoopJob["kind"];
			schedule: string;
			status: "active" | "paused";
			pauseReason?: string;
			runCount: number;
			maxRuns?: number;
			nextFireAt: number | null;
			expiresAt: number;
			promptPreview: string;
		}[];
	}) => void;
	hasBlockingGoal: () => boolean;
	isSubagentChild: () => boolean;
	currentMode?: () => string;
}

export interface CreateJobSpec {
	prompt: string;
	plan:
		| { kind: "interval"; intervalMs: number; schedule: string; humanSchedule: string }
		| { kind: "cron"; cron: string; schedule: string; humanSchedule: string; nextFireAt: number }
		| { kind: "once"; schedule: string; humanSchedule: string; nextFireAt: number };
	recurring: boolean;
	runImmediately: boolean;
	maxRuns?: number;
}

export type JobOpResult = { ok: true } | { ok: false; error: string };

const DISPATCH_WATCHDOG_MS = 200;
const NEXT_DISPATCH_DELAY_MS = 50;
const RETIRED_KEEP = 20;

export function promptPreview(prompt: string): string {
	const firstLine = prompt.split("\n", 1)[0] ?? prompt;
	return firstLine.length > 80 ? `${firstLine.slice(0, 79)}…` : firstLine;
}

export const ASK_MODE_NOTE = "Note: permission mode is ask — tool calls needing approval will pause for confirmation.";

export function createLoopScheduler(deps: LoopSchedulerDeps) {
	const reg = loopRegistry();
	let ctxRef: ExtensionContext | null = null;
	let tickTimer: ReturnType<typeof setInterval> | null = null;
	let runningLoopId: string | null = null;
	let runStarted = false;
	let watchdog: ReturnType<typeof setTimeout> | null = null;
	let nextDispatchTimer: ReturnType<typeof setTimeout> | null = null;
	let isCompacting = false;
	const retired = new Map<string, LoopJob>();

	const jobs = (): LoopJob[] => [...reg.jobs.values()];

	const activeJobs = (): LoopJob[] => jobs().filter((job) => job.status === "active");

	function snapshotLoop(): Parameters<LoopSchedulerDeps["publish"]>[0] {
		const all = jobs().sort((a, b) => a.createdAt - b.createdAt);
		const active = all.filter((job) => job.status === "active");
		const nextFireAt = active.reduce<number | null>((best, job) => (job.nextFireAt !== null && (best === null || job.nextFireAt < best) ? job.nextFireAt : best), null);
		return {
			active: active.length > 0,
			activeCount: active.length,
			pausedCount: all.length - active.length,
			nextFireAt,
			summary: all.length > 0 ? `${all.length === 1 ? all[0]!.id : `${all.length} loops`}: ${all[0]!.schedule}` : null,
			jobs: all.map((job) => ({
				id: job.id,
				kind: job.kind,
				schedule: job.schedule,
				status: job.status,
				...(job.pauseReason !== undefined ? { pauseReason: job.pauseReason } : {}),
				runCount: job.runCount,
				...(job.maxRuns !== undefined ? { maxRuns: job.maxRuns } : {}),
				nextFireAt: job.nextFireAt,
				expiresAt: job.expiresAt,
				promptPreview: promptPreview(job.prompt),
			})),
		};
	}

	function publishLoop(): void {
		deps.publish(snapshotLoop());
	}

	function updateUi(): void {
		const ctx = ctxRef;
		if (!ctx) return;
		if (jobs().length === 0) deps.ui.clear(ctx);
		else deps.ui.sync(ctx);
	}

	function syncTimer(): void {
		const shouldRun = activeJobs().length > 0;
		if (shouldRun && tickTimer === null) tickTimer = deps.clock.setInterval(tick, TICK_MS);
		else if (!shouldRun && tickTimer !== null) {
			deps.clock.clearInterval(tickTimer);
			tickTimer = null;
		}
	}

	function notify(ctx: ExtensionContext | null, msg: string, level: "info" | "warning" | "error"): void {
		if (!ctx) return;
		try {
			deps.notify(ctx, msg, level);
		} catch {
		}
	}

	function forgetRetiredBeyond(): void {
		while (retired.size > RETIRED_KEEP) {
			const oldest = retired.keys().next().value;
			if (oldest === undefined) break;
			retired.delete(oldest);
		}
	}

	function retireJob(job: LoopJob, now: number, reason: "finished" | "expired" | "once"): void {
		reg.jobs.delete(job.id);
		retired.set(job.id, job);
		forgetRetiredBeyond();
		if (reason === "finished" && job.recurring) {
			notify(ctxRef, `Loop ${job.id} finished (${job.runCount}${job.maxRuns !== undefined ? `/${job.maxRuns}` : ""} runs)`, "info");
		}
		if (reason === "expired") {
			notify(ctxRef, `Loop ${job.id} expired after 7d`, "info");
		}
		void now;
	}

	function removeOneShotMissed(job: LoopJob, cause: "sleep" | "reload"): void {
		reg.jobs.delete(job.id);
		notify(ctxRef, `Loop ${job.id} skipped (missed ${cause === "sleep" ? "during sleep" : "across /reload"})`, "info");
	}

	function deferJob(job: LoopJob, now: number): boolean {
		job.due = false;
		if (job.kind === "interval") {
			job.nextFireAt = now + (job.intervalMs ?? 0);
			return true;
		}
		if (job.kind === "cron") {
			const next = job.cron ? nextCronRunMs(job.cron, now) : null;
			if (next === null) {
				reg.jobs.delete(job.id);
				notify(ctxRef, `Loop ${job.id} removed (schedule has no future match)`, "warning");
			} else {
				job.nextFireAt = next;
			}
			return true;
		}
		return false;
	}

	function reconcileMisfires(now: number, cause: "sleep" | "reload"): boolean {
		let changed = false;
		let skippedPeriodic = 0;
		for (const job of jobs()) {
			if (job.recurring && now >= job.expiresAt) {
				retireJob(job, now, "expired");
				changed = true;
				continue;
			}
			if (job.status !== "active") continue;
			if (job.nextFireAt !== null && job.nextFireAt <= now) {
				if (!job.recurring) {
					removeOneShotMissed(job, cause);
				} else {
					if (deferJob(job, now)) skippedPeriodic += 1;
				}
				changed = true;
			}
		}
		if (skippedPeriodic > 0) {
			notify(ctxRef, `Loop: skipped ${skippedPeriodic} missed trigger(s) while asleep; schedules continue from now`, "info");
		}
		return changed;
	}

	function canDispatchNow(ctx: ExtensionContext): boolean {
		if (isCompacting || deps.hasBlockingGoal()) return false;
		if (runningLoopId !== null) return false;
		try {
			return ctx.isIdle() && !ctx.hasPendingMessages();
		} catch {
			return false;
		}
	}

	function pickDueJob(overrideId?: string): LoopJob | undefined {
		if (overrideId !== undefined) {
			const job = reg.jobs.get(overrideId);
			return job !== undefined && job.due ? job : undefined;
		}
		return activeJobs()
			.filter((job) => job.due)
			.sort((a, b) => (a.nextFireAt ?? Infinity) - (b.nextFireAt ?? Infinity) || a.createdAt - b.createdAt)[0];
	}

	function clearWatchdog(): void {
		if (watchdog !== null) {
			clearTimeout(watchdog);
			watchdog = null;
		}
	}

	function armWatchdog(): void {
		clearWatchdog();
		watchdog = setTimeout(() => {
			watchdog = null;
			if (runningLoopId === null || runStarted) return;
			const ctx = ctxRef;
			if (!ctx) {
				runningLoopId = null;
				return;
			}
			let idle = false;
			try {
				idle = ctx.isIdle() && !ctx.hasPendingMessages();
			} catch {
				idle = false;
			}
			if (idle) {
				runningLoopId = null;
				dispatchNext();
			}
		}, DISPATCH_WATCHDOG_MS);
		watchdog.unref?.();
	}

	function dispatchNext(overrideId?: string): void {
		const ctx = ctxRef;
		if (!ctx || !canDispatchNow(ctx)) return;
		const job = pickDueJob(overrideId);
		if (!job) return;
		const now = deps.clock.now();
		runningLoopId = job.id;
		runStarted = false;
		try {
			dispatchPrompt(deps.api, job, now);
		} catch (error) {
			runningLoopId = null;
			diag.warn(`[loop] dispatch of ${job.id} failed; will retry: ${error instanceof Error ? error.message : String(error)}`);
			return;
		}
		job.due = false;
		job.runCount += 1;
		job.lastFiredAt = now;
		const finished = !job.recurring || (job.maxRuns !== undefined && job.runCount >= job.maxRuns) || (job.recurring && now >= job.expiresAt);
		if (finished) {
			retireJob(job, now, job.recurring ? "finished" : "once");
		} else if (job.kind === "interval") {
			job.nextFireAt = now + (job.intervalMs ?? 0);
		} else if (job.kind === "cron") {
			const next = job.cron ? nextCronRunMs(job.cron, now) : null;
			if (next === null) retireJob(job, now, "finished");
			else job.nextFireAt = next;
		}
		publishLoop();
		syncTimer();
		updateUi();
		armWatchdog();
	}

	function scheduleNextDispatch(): void {
		if (nextDispatchTimer !== null) return;
		nextDispatchTimer = setTimeout(() => {
			nextDispatchTimer = null;
			dispatchNext();
		}, NEXT_DISPATCH_DELAY_MS);
		nextDispatchTimer.unref?.();
	}

	function tick(): void {
		const now = deps.clock.now();
		if (reg.lastTickAt !== null && now - reg.lastTickAt > SLEEP_JUMP_MS) {
			const changed = reconcileMisfires(now, "sleep");
			reg.lastTickAt = now;
			if (changed) {
				publishLoop();
				syncTimer();
				updateUi();
			}
			return;
		}
		reg.lastTickAt = now;
		let changed = false;
		for (const job of jobs()) {
			if (job.recurring && now >= job.expiresAt) {
				retireJob(job, now, "expired");
				changed = true;
				continue;
			}
			if (job.status !== "active") continue;
			if (job.nextFireAt !== null && job.nextFireAt <= now) {
				if (job.kind === "cron" && job.recurring && now - job.nextFireAt > CRON_BUSY_GRACE_MS) {
					job.due = false;
					const next = job.cron ? nextCronRunMs(job.cron, now) : null;
					if (next === null) retireJob(job, now, "finished");
					else job.nextFireAt = next;
					notify(ctxRef, `Loop ${job.id} missed its cron slot while busy; next run rescheduled`, "info");
					changed = true;
				} else if (!job.due) {
					job.due = true;
					changed = true;
				}
			}
		}
		if (changed) {
			publishLoop();
			syncTimer();
			updateUi();
		}
		dispatchNext();
	}

	function createJob(spec: CreateJobSpec, ctx: ExtensionContext | null): { ok: true; job: LoopJob } | { ok: false; error: string } {
		if (ctx) ctxRef = ctx;
		if (deps.isSubagentChild()) return { ok: false, error: "loops are disabled in subagent child processes (PI_SUBAGENT_CHILD=1)" };
		if (deps.hasBlockingGoal()) return { ok: false, error: GOAL_MUTEX_MESSAGE };
		if (reg.jobs.size >= MAX_JOBS) return { ok: false, error: `too many loops (max ${MAX_JOBS}); stop one with /loop stop <id> first` };
		const now = deps.clock.now();
		const id = `lp-${reg.nextId}`;
		reg.nextId += 1;
		const job: LoopJob = {
			id,
			kind: spec.plan.kind === "once" ? "once" : spec.plan.kind,
			prompt: spec.prompt,
			schedule: spec.plan.schedule,
			...(spec.plan.kind === "interval" ? { intervalMs: spec.plan.intervalMs } : {}),
			...(spec.plan.kind === "cron" ? { cron: spec.plan.cron } : {}),
			recurring: spec.recurring,
			status: "active",
			createdAt: now,
			expiresAt: spec.recurring ? now + DEFAULT_MAX_AGE_MS : Number.POSITIVE_INFINITY,
			nextFireAt: spec.plan.kind === "interval" ? now + spec.plan.intervalMs : spec.plan.nextFireAt,
			lastFiredAt: null,
			due: spec.runImmediately,
			runCount: 0,
			...(spec.maxRuns !== undefined ? { maxRuns: spec.maxRuns } : {}),
			consecutiveErrors: 0,
		};
		reg.jobs.set(id, job);
		reg.lastTickAt = now;
		publishLoop();
		syncTimer();
		updateUi();
		if (spec.runImmediately && ctx && canDispatchNow(ctx)) dispatchNext();
		return { ok: true, job };
	}

	function resolveTargets(target: string | undefined): LoopJob[] | string {
		const all = jobs();
		if (target === undefined || target === "all") return all;
		const job = reg.jobs.get(target);
		if (!job) return `no such loop: ${target}`;
		return [job];
	}

	function pause(target: string | undefined, ctx: ExtensionContext | null): JobOpResult {
		if (ctx) ctxRef = ctx;
		const found = resolveTargets(target);
		if (typeof found === "string") return { ok: false, error: found };
		const actionable = found.filter((job) => job.status === "active");
		if (found.length === 0) return { ok: false, error: "no loops to pause" };
		if (actionable.length === 0) return { ok: false, error: "all loops are already paused" };
		for (const job of actionable) {
			job.status = "paused";
			job.pauseReason = "paused by user";
			job.due = false;
		}
		publishLoop();
		syncTimer();
		updateUi();
		notify(ctx, actionable.length === 1 ? `Loop ${actionable[0]!.id} paused.` : `Paused ${actionable.length} loops.`, "info");
		return { ok: true };
	}

	function resume(target: string | undefined, ctx: ExtensionContext | null): JobOpResult {
		if (ctx) ctxRef = ctx;
		if (deps.hasBlockingGoal()) return { ok: false, error: GOAL_MUTEX_MESSAGE };
		const found = resolveTargets(target);
		if (typeof found === "string") return { ok: false, error: found };
		const actionable = found.filter((job) => job.status === "paused");
		if (found.length === 0) return { ok: false, error: "no loops to resume" };
		if (actionable.length === 0) return { ok: false, error: "no paused loops to resume" };
		const now = deps.clock.now();
		let missedOnce = 0;
		for (const job of actionable) {
			job.status = "active";
			delete job.pauseReason;
			job.consecutiveErrors = 0;
			if (job.recurring && now >= job.expiresAt) {
				retireJob(job, now, "expired");
				continue;
			}
			if (job.kind === "once") {
				if (job.nextFireAt === null || job.nextFireAt <= now) {
					job.due = true;
					missedOnce += 1;
				} else {
					job.due = false;
				}
			} else if (job.kind === "interval") {
				job.nextFireAt = now + (job.intervalMs ?? 0);
				job.due = false;
			} else {
				const next = job.cron ? nextCronRunMs(job.cron, now) : null;
				if (next === null) {
					retireJob(job, now, "finished");
					continue;
				}
				job.nextFireAt = next;
				job.due = false;
			}
		}
		publishLoop();
		syncTimer();
		updateUi();
		const missedNote = missedOnce > 0 ? ` · ${missedOnce === 1 ? "one one-shot loop" : `${missedOnce} one-shot loops`} missed ${missedOnce === 1 ? "its" : "their"} slot while paused and will run once now` : "";
		notify(ctx, `${actionable.length === 1 ? `Loop ${actionable[0]!.id} resumed.` : `Resumed ${actionable.length} loops.`}${missedNote}`, "info");
		dispatchNext();
		return { ok: true };
	}

	function stop(target: string | undefined, ctx: ExtensionContext | null): JobOpResult {
		if (ctx) ctxRef = ctx;
		const found = resolveTargets(target);
		if (typeof found === "string") return { ok: false, error: found };
		if (found.length === 0) return { ok: false, error: "no loops to stop" };
		for (const job of found) reg.jobs.delete(job.id);
		publishLoop();
		syncTimer();
		updateUi();
		notify(ctx, found.length === 1 ? `Loop ${found[0]!.id} stopped.` : `Stopped ${found.length} loops.`, "info");
		return { ok: true };
	}

	function runNow(id: string, ctx: ExtensionContext): JobOpResult {
		const job = reg.jobs.get(id);
		if (!job) return { ok: false, error: `no such loop: ${id}` };
		if (deps.hasBlockingGoal()) return { ok: false, error: GOAL_MUTEX_MESSAGE };
		if (isCompacting) return { ok: false, error: "compaction in progress; try again when it finishes" };
		if (runningLoopId !== null) return { ok: false, error: "a loop run is already in flight" };
		try {
			if (!ctx.isIdle() || ctx.hasPendingMessages()) return { ok: false, error: "the agent is busy; the loop stays scheduled" };
		} catch {
			return { ok: false, error: "cannot read agent state right now" };
		}
		ctxRef = ctx;
		job.due = true;
		updateUi();
		dispatchNext(job.id);
		return { ok: true };
	}

	function handleAgentStart(): void {
		if (runningLoopId !== null) {
			runStarted = true;
			clearWatchdog();
		}
	}

	function handleAgentEnd(event: AgentEndEvent, ctx: ExtensionContext): void {
		clearWatchdog();
		const activeId = runningLoopId;
		runningLoopId = null;
		if (activeId !== null) {
			const job = reg.jobs.get(activeId) ?? retired.get(activeId);
			if (job) {
				const { stopReason, errorMessage } = lastAssistantStopReason(event.messages);
				if (stopReason === "aborted") {
					if (reg.jobs.has(job.id)) {
						job.status = "paused";
						job.pauseReason = "interrupted by user";
						job.due = false;
						notify(ctx, `Loop ${job.id} paused (interrupted by user).`, "warning");
						publishLoop();
						syncTimer();
						updateUi();
					}
				} else if (stopReason === "error") {
					job.consecutiveErrors += 1;
					if (job.consecutiveErrors >= CONSECUTIVE_ERROR_LIMIT && reg.jobs.has(job.id)) {
						job.status = "paused";
						job.pauseReason = `provider error: ${(errorMessage?.trim() || "unknown provider error").slice(0, 120)}`;
						job.due = false;
						notify(ctx, `Loop ${job.id} paused after ${CONSECUTIVE_ERROR_LIMIT} consecutive errors.`, "warning");
						publishLoop();
						syncTimer();
						updateUi();
					}
				} else {
					job.consecutiveErrors = 0;
				}
			}
		}
		scheduleNextDispatch();
	}

	function handleSessionStart(event: SessionStartEvent, ctx: ExtensionContext): void {
		ctxRef = ctx;
		const now = deps.clock.now();
		if (event.reason === "reload") {
			const changed = reconcileMisfires(now, "reload");
			reg.lastTickAt = now;
			if (reg.jobs.size > 0) {
				publishLoop();
				syncTimer();
				updateUi();
				notify(ctx, `Loop: preserved ${reg.jobs.size} job(s) across /reload`, "info");
			} else if (changed) {
				publishLoop();
			}
			return;
		}
		reg.jobs.clear();
		reg.lastTickAt = null;
		stopTimers();
		publishLoop();
		deps.ui.clear(ctx);
	}

	function handleSessionShutdown(event: SessionShutdownEvent): void {
		stopTimers();
		if (event.reason === "reload") {
			ctxRef = null;
			runningLoopId = null;
			runStarted = false;
			isCompacting = false;
			retired.clear();
			return;
		}
		reg.jobs.clear();
		reg.lastTickAt = null;
		const ctx = ctxRef;
		ctxRef = null;
		runningLoopId = null;
		runStarted = false;
		isCompacting = false;
		retired.clear();
		deps.ui.stop();
		if (ctx) deps.ui.clear(ctx);
		publishLoop();
	}

	function handleSessionTree(ctx: ExtensionContext): void {
		const active = activeJobs();
		if (active.length === 0) return;
		for (const job of active) {
			job.status = "paused";
			job.pauseReason = "session branch changed";
			job.due = false;
		}
		publishLoop();
		syncTimer();
		updateUi();
		notify(ctx, `Loop: paused ${active.length} active job(s) (session branch changed)`, "warning");
	}

	function setCompacting(value: boolean): void {
		isCompacting = value;
		if (!value) scheduleNextDispatch();
	}

	function stopTimers(): void {
		if (tickTimer !== null) {
			deps.clock.clearInterval(tickTimer);
			tickTimer = null;
		}
		clearWatchdog();
		if (nextDispatchTimer !== null) {
			clearTimeout(nextDispatchTimer);
			nextDispatchTimer = null;
		}
		deps.ui.stop();
	}

	return {
		jobs,
		activeJobs,
		snapshotLoop,
		now: () => deps.clock.now(),
		listText: (): string => {
			const all = jobs().sort((a, b) => a.createdAt - b.createdAt);
			if (all.length === 0) return "No session loops.";
			const now = deps.clock.now();
			const lines = all.map((job) => {
				const runs = job.maxRuns !== undefined ? `${job.runCount}/${job.maxRuns}` : `${job.runCount}`;
				const next = job.status === "active" && job.nextFireAt !== null ? ` · next ${new Date(job.nextFireAt).toLocaleTimeString()}` : "";
				const pause = job.status === "paused" ? ` · paused (${job.pauseReason ?? "?"})` : "";
				const preview = promptPreview(job.prompt);
				return `${job.id} [${job.status}] ${job.schedule} · ${runs} run(s)${next}${pause} — ${preview}`;
			});
			return `Session loops (${all.length}):\n${lines.join("\n")}\n\n/loop opens the panel; /loop stop <id|all> removes.`;
		},
		createJob,
		pause,
		resume,
		stop,
		runNow,
		handleAgentStart,
		handleAgentEnd,
		handleSessionStart,
		handleSessionShutdown,
		handleSessionTree,
		setCompacting,
		updateUi,
		syncTimer,
		publishLoop,
		isRunningLoop: (id: string) => runningLoopId === id,
		currentMode: () => deps.currentMode?.() ?? "",
	};
}

export type LoopScheduler = ReturnType<typeof createLoopScheduler>;
