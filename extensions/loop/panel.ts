import { DynamicBorder, type ExtensionCommandContext, type Theme } from "@earendil-works/pi-coding-agent";
import { Container, matchesKey, SelectList, Text, type Component, type TUI, truncateToWidth } from "@earendil-works/pi-tui";
import { formatEta } from "./widget.ts";
import type { LoopJob } from "./types.ts";
import type { LoopScheduler } from "./scheduler.ts";

export type PanelAction = { action: "closed" } | { action: "run"; id: string };

function jobLabel(job: LoopJob, now: number): string {
	const status = job.status === "paused" ? `paused (${job.pauseReason ?? "paused"})` : `next ${formatEta(job.nextFireAt, now)}`;
	const runs = job.maxRuns !== undefined ? `${job.runCount}/${job.maxRuns} runs` : `${job.runCount} runs`;
	return `${job.id} · ${job.schedule} · ${runs} · ${status}`;
}

function detailLines(job: LoopJob, now: number): string[] {
	return [
		`${job.id} · ${job.schedule}`,
		`status: ${job.status}${job.pauseReason ? ` (${job.pauseReason})` : ""}`,
		`runs: ${job.runCount}${job.maxRuns !== undefined ? ` / ${job.maxRuns}` : ""}${job.recurring ? "" : " (one-shot)"}${job.kind === "interval" ? " · interval" : job.kind === "cron" ? " · cron" : ""}`,
		`next: ${job.nextFireAt !== null && job.status === "active" ? formatEta(job.nextFireAt, now) : "—"}`,
		`expires: ${Number.isFinite(job.expiresAt) ? new Date(job.expiresAt).toLocaleString() : "never"}`,
		`errors: ${job.consecutiveErrors} consecutive`,
		"",
		"prompt:",
		...job.prompt.split("\n").map((line) => `  ${line}`),
		"",
		job.recurring ? `stop it with /loop stop ${job.id}` : "one-shot: removed after its run",
	];
}

export async function openLoopPanel(ctx: ExtensionCommandContext, scheduler: LoopScheduler): Promise<PanelAction> {
	const readJobs = (): LoopJob[] => scheduler.jobs();
	if (readJobs().length === 0) return { action: "closed" };
	if (ctx.mode !== "tui") {
		const jobs = readJobs();
		const labels = jobs.map((job) => jobLabel(job, Date.now()));
		const choice = await ctx.ui.select("Session loops (pick one to manage)", [...labels, "close"]);
		if (choice === undefined || choice === "close") return { action: "closed" };
		const job = jobs[labels.indexOf(choice)];
		if (!job) return { action: "closed" };
		return manageNonTui(ctx, scheduler, job);
	}
	while (true) {
		if (readJobs().length === 0) return { action: "closed" };
		const selectedAtStart = readJobs()[0]?.id;
		const pick = await ctx.ui.custom<{ action: "pause" | "resume" | "run" | "delete" | "detail"; id: string } | undefined>((tui, theme, _keys, done) =>
			loopPanelList(selectedAtStart, tui, theme, done, scheduler, ctx),
		);
		if (pick === undefined || pick === null) return { action: "closed" };
		const job = readJobs().find((item) => item.id === pick.id);
		if (!job) continue;
		if (pick.action === "pause") {
			scheduler.pause(job.id, ctx);
			continue;
		}
		if (pick.action === "resume") {
			scheduler.resume(job.id, ctx);
			continue;
		}
		if (pick.action === "run") return { action: "run", id: job.id };
		if (pick.action === "delete") {
			const confirmed = await ctx.ui.confirm(`Delete ${job.id}?`, jobLabel(job, Date.now()));
			if (confirmed) scheduler.stop(job.id, ctx);
			continue;
		}
		if (pick.action === "detail") {
			await ctx.ui.custom<void>((tui, theme, _keys, done) => loopDetail(job.id, tui, theme, done, scheduler));
		}
	}
}

async function manageNonTui(ctx: ExtensionCommandContext, scheduler: LoopScheduler, job: LoopJob): Promise<PanelAction> {
	const actions = job.status === "active" ? ["run now when idle", "pause", "delete", "back"] : ["resume", "run now when idle", "delete", "back"];
	const choice = await ctx.ui.select(`${job.id} — ${jobLabel(job, Date.now())}`, actions);
	if (choice === "pause") scheduler.pause(job.id, ctx);
	else if (choice === "resume") scheduler.resume(job.id, ctx);
	else if (choice === "delete") scheduler.stop(job.id, ctx);
	else if (choice === "run now when idle") return { action: "run", id: job.id };
	return { action: "closed" };
}

function currentJob(scheduler: LoopScheduler, id: string | undefined): LoopJob | undefined {
	const jobs = scheduler.jobs();
	return jobs.find((job) => job.id === id) ?? jobs[0];
}

function loopPanelList(
	selectedId: string | undefined,
	tui: TUI,
	theme: Theme,
	done: (pick: { action: "pause" | "resume" | "run" | "delete" | "detail"; id: string } | undefined) => void,
	scheduler: LoopScheduler,
	ctx: ExtensionCommandContext,
): Component {
	const accent = (text: string): string => theme.fg("accent", text);
	const muted = (text: string): string => theme.fg("muted", text);
	let jobs: LoopJob[] = [];
	let list: SelectList;
	const container = new Container();
	const build = (keep: string | undefined, fallback: number): void => {
		jobs = scheduler.jobs();
		const items = jobs.map((job) => ({ value: job.id, label: truncateToWidth(jobLabel(job, Date.now()), Math.max(20, tui.terminal.columns - 6)) }));
		list = new SelectList(items, Math.max(1, Math.min(items.length, 10)), {
			selectedPrefix: accent,
			selectedText: accent,
			description: muted,
			scrollInfo: muted,
			noMatch: muted,
		});
		const at = jobs.findIndex((job) => job.id === keep);
		list.setSelectedIndex(at >= 0 ? at : Math.min(fallback, Math.max(0, jobs.length - 1)));
		list.onSelect = (): void => {
			const job = current();
			if (job !== undefined) finish({ action: "detail", id: job.id });
		};
		list.onCancel = (): void => finish(undefined);
		container.clear();
		container.addChild(new DynamicBorder(accent));
		container.addChild(new Text(accent(theme.bold("Session loops"))));
		container.addChild(list);
		container.addChild(new Text(theme.fg("dim", "↑↓ select · enter details · p pause/resume · r run when idle · x delete · q/esc close")));
		container.addChild(new DynamicBorder(accent));
	};
	const current = (): LoopJob | undefined => jobs.find((job) => job.id === list.getSelectedItem()?.value);
	let lastRenderAt = Date.now();
	const timer = setInterval(() => {
		if (Date.now() - lastRenderAt > 3_000) {
			clearInterval(timer);
			return;
		}
		build(current()?.id, Math.max(0, jobs.indexOf(current() as LoopJob)));
		tui.requestRender();
	}, 1_000);
	timer.unref?.();
	const finish = (pick: { action: "pause" | "resume" | "run" | "delete" | "detail"; id: string } | undefined): void => {
		clearInterval(timer);
		done(pick);
	};
	build(selectedId, 0);
	void ctx;
	return {
		render: (width: number): readonly string[] => {
			lastRenderAt = Date.now();
			return container.render(width);
		},
		invalidate: (): void => container.invalidate(),
		handleInput(data: string): void {
			const job = current();
			if (job !== undefined && matchesKey(data, "p")) {
				finish({ action: job.status === "active" ? "pause" : "resume", id: job.id });
			} else if (job !== undefined && matchesKey(data, "r")) {
				finish({ action: "run", id: job.id });
			} else if (job !== undefined && matchesKey(data, "x")) {
				finish({ action: "delete", id: job.id });
			} else if (matchesKey(data, "q")) {
				finish(undefined);
			} else list.handleInput(data);
			tui.requestRender();
		},
	};
}

function loopDetail(
	id: string,
	tui: TUI,
	theme: Theme,
	done: () => void,
	scheduler: LoopScheduler,
): Component {
	const accent = (text: string): string => theme.fg("accent", text);
	const container = new Container();
	const build = (): void => {
		const job = scheduler.jobs().find((item) => item.id === id);
		container.clear();
		container.addChild(new DynamicBorder(accent));
		if (!job) {
			container.addChild(new Text(theme.fg("warning", `${id} is gone (finished, expired, or deleted)`)));
		} else {
			container.addChild(new Text(accent(theme.bold(`Loop ${id}`))));
			for (const line of detailLines(job, Date.now())) {
				container.addChild(new Text(truncateToWidth(line, Math.max(20, tui.terminal.columns - 6))));
			}
		}
		container.addChild(new Text(theme.fg("dim", "any key to go back")));
		container.addChild(new DynamicBorder(accent));
	};
	build();
	return {
		render: (width: number): readonly string[] => container.render(width),
		invalidate: (): void => container.invalidate(),
		handleInput: (): void => done(),
	};
}
