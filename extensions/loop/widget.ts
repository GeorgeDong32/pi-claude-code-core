import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, type Component, type TUI } from "@earendil-works/pi-tui";
import { promptPreview } from "./scheduler.ts";
import type { LoopJob } from "./types.ts";

const WIDGET_KEY = "loop";
const STATUS_SLOT = "loop";
const REFRESH_MS = 1_000;
const MAX_JOB_LINES = 3;

export function formatEta(nextFireAt: number | null, now: number): string {
	if (nextFireAt === null) return "";
	const rem = Math.max(0, nextFireAt - now);
	if (rem < 60_000) return "<1m";
	const totalMins = Math.ceil(rem / 60_000);
	if (totalMins < 60) return `${totalMins}m`;
	if (totalMins < 1440) {
		const h = Math.floor(totalMins / 60);
		const m = totalMins % 60;
		return m > 0 ? `${h}h${m}m` : `${h}h`;
	}
	return `${Math.floor(totalMins / 1440)}d`;
}

export function formatWidgetEta(nextFireAt: number | null, now: number): string {
	if (nextFireAt === null) return "";
	const rem = Math.max(0, nextFireAt - now);
	if (rem < 60_000) {
		const secs = Math.ceil(rem / 1_000);
		return secs <= 0 ? "due" : `${secs}s`;
	}
	if (rem < 3_600_000) {
		const totalSec = Math.ceil(rem / 1_000);
		const m = Math.floor(totalSec / 60);
		const s = totalSec % 60;
		return s === 0 ? `${m}m` : `${m}m${s}s`;
	}
	return formatEta(nextFireAt, now);
}

export function loopStatusText(jobs: readonly LoopJob[], now: number): string | undefined {
	const active = jobs.filter((job) => job.status === "active");
	if (active.length > 0) {
		const next = active.reduce<number | null>((best, job) => (job.nextFireAt !== null && (best === null || job.nextFireAt < best) ? job.nextFireAt : best), null);
		const eta = formatEta(next, now);
		return `⟳ ${active.length === 1 ? "1 loop" : `${active.length} loops`}${eta ? ` · next ${eta}` : ""}`;
	}
	const paused = jobs.length;
	if (paused > 0) return `◐ ${paused === 1 ? "1 loop paused" : `${paused} loops paused`}`;
	return undefined;
}

function jobLine(job: LoopJob, now: number): string {
	const status = job.status === "paused" ? ` ⏸${job.pauseReason ? ` ${job.pauseReason}` : ""}` : "";
	const runs = job.maxRuns !== undefined ? ` · ${job.runCount}/${job.maxRuns}` : ` · ${job.runCount}`;
	const next = job.status === "active" && job.nextFireAt !== null ? ` · next ${formatWidgetEta(job.nextFireAt, now)}` : "";
	return `lp-${job.id.replace(/^lp-/, "")} ${job.schedule}${runs}${next}${status}`;
}

export function renderLoopWidgetLines(jobs: readonly LoopJob[], theme: Theme, width: number, now: number): string[] {
	if (jobs.length === 0) return [];
	const safeWidth = Math.max(1, width);
	const activeCount = jobs.filter((job) => job.status === "active").length;
	const pausedCount = jobs.length - activeCount;
	const lines: string[] = [];
	if (activeCount > 0) {
		const next = jobs.filter((j) => j.status === "active").reduce<number | null>((best, job) => (job.nextFireAt !== null && (best === null || job.nextFireAt < best) ? job.nextFireAt : best), null);
		const eta = formatWidgetEta(next, now);
		const meta = `${activeCount === 1 ? "1 active" : `${activeCount} active`}${pausedCount > 0 ? ` · ${pausedCount} paused` : ""}${eta ? ` · next ${eta}` : ""}`;
		lines.push(`${theme.fg("accent", "⟳")} ${theme.fg("accent", theme.bold("Loop"))} ${theme.fg("dim", "· ")}${theme.fg("muted", meta)}`);
	} else {
		lines.push(`${theme.fg("warning", "◐")} ${theme.fg("warning", theme.bold("Loop"))} ${theme.fg("dim", "· ")}${theme.fg("muted", `${pausedCount} paused`)}`);
	}
	const shown = jobs.slice(0, MAX_JOB_LINES);
	const body: string[] = [];
	if (jobs.length === 1) {
		const only = jobs[0]!;
		body.push(theme.fg("muted", jobLine(only, now)));
		body.push(theme.fg("dim", promptPreview(only.prompt)));
	} else {
		for (const job of shown) {
			body.push(theme.fg("muted", `${jobLine(job, now)} · ${promptPreview(job.prompt)}`));
		}
		if (jobs.length > MAX_JOB_LINES) {
			body.push(theme.fg("dim", `+${jobs.length - MAX_JOB_LINES} more · run /loop to manage`));
		}
	}
	for (const [index, content] of body.entries()) {
		const prefix = index === body.length - 1 ? "└─" : "├─";
		lines.push(`${theme.fg("dim", prefix)} ${content}`);
	}
	return lines.map((line) => (visibleWidth(line) > safeWidth ? truncateToWidth(line, safeWidth, "…") : line));
}

class LoopWidgetComponent implements Component {
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly getJobs: () => readonly LoopJob[];

	constructor(options: { tui: TUI; theme: Theme; getJobs: () => readonly LoopJob[] }) {
		this.tui = options.tui;
		this.theme = options.theme;
		this.getJobs = options.getJobs;
	}

	update(): void {
		this.tui.requestRender();
	}

	render(width: number): string[] {
		const lines = renderLoopWidgetLines(this.getJobs(), this.theme, width, Date.now());
		if (lines.length > 0) lines.push("");
		return lines;
	}

	invalidate(): void {
		this.tui.requestRender();
	}
}

export interface LoopUiFacade {
	sync(ctx: ExtensionContext): void;
	clear(ctx: ExtensionContext): void;
	stop(): void;
	dispose(): void;
}

export function createLoopUi(getJobs: () => readonly LoopJob[]): LoopUiFacade {
	let mounted = false;
	let refreshTimer: ReturnType<typeof setInterval> | null = null;
	let refreshCtx: ExtensionContext | null = null;
	let widgetComponent: LoopWidgetComponent | null = null;

	function stopRefresh(): void {
		if (refreshTimer) {
			clearInterval(refreshTimer);
			refreshTimer = null;
		}
		refreshCtx = null;
	}

	function mount(ctx: ExtensionContext): void {
		ctx.ui.setWidget(
			WIDGET_KEY,
			(tui, theme) => {
				widgetComponent = new LoopWidgetComponent({ tui, theme, getJobs });
				return widgetComponent;
			},
			{ placement: "aboveEditor" },
		);
		mounted = true;
	}

	function hasActive(): boolean {
		return getJobs().some((job) => job.status === "active");
	}

	function paintStatus(ctx: ExtensionContext): void {
		ctx.ui.setStatus(STATUS_SLOT, loopStatusText(getJobs(), Date.now()));
	}

	return {
		sync(ctx) {
			if (!ctx.hasUI) return;
			const jobs = getJobs();
			if (jobs.length === 0) {
				ctx.ui.setWidget(WIDGET_KEY, undefined);
				ctx.ui.setStatus(STATUS_SLOT, undefined);
				mounted = false;
				widgetComponent = null;
				stopRefresh();
				return;
			}
			if (!mounted) mount(ctx);
			else widgetComponent?.update();
			paintStatus(ctx);
			if (hasActive()) {
				refreshCtx = ctx;
				if (!refreshTimer) {
					refreshTimer = setInterval(() => {
						if (!refreshCtx || !hasActive()) {
							stopRefresh();
							return;
						}
						paintStatus(refreshCtx);
						widgetComponent?.update();
					}, REFRESH_MS);
					refreshTimer.unref?.();
				}
			} else {
				stopRefresh();
				paintStatus(ctx);
			}
		},
		clear(ctx) {
			if (ctx.hasUI) {
				ctx.ui.setWidget(WIDGET_KEY, undefined);
				ctx.ui.setStatus(STATUS_SLOT, undefined);
			}
			mounted = false;
			widgetComponent = null;
			stopRefresh();
		},
		stop() {
			stopRefresh();
			mounted = false;
			widgetComponent = null;
		},
		dispose() {
			stopRefresh();
			mounted = false;
			widgetComponent = null;
		},
	};
}
