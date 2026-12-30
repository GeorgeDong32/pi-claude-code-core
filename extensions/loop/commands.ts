import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { notify as uiNotify } from "../ui/notify.ts";
import { GOAL_MUTEX_MESSAGE } from "../../lib/session-exclusivity.ts";
import { cronToHuman } from "./cron.ts";
import { durationToHuman, parseDurationMs, parseFlags, planSchedule, looksLikeCronToken, type Flags } from "./parser.ts";
import type { LoopScheduler } from "./scheduler.ts";
import { openLoopPanel } from "./panel.ts";
import { DEFAULT_INTERVAL_MS, MAX_JOBS } from "./types.ts";

const RECURSION_RE = /^\/(loop|goal|goals)\b/i;

export function tokenizeLoopArgs(raw: string): string[] {
	const tokens: string[] = [];
	let current = "";
	let quote: string | null = null;
	for (const ch of raw) {
		if (quote !== null) {
			if (ch === quote) {
				tokens.push(current);
				current = "";
				quote = null;
			} else current += ch;
		} else if (ch === '"' || ch === "'") {
			if (current) {
				tokens.push(current);
				current = "";
			}
			quote = ch;
		} else if (/\s/.test(ch)) {
			if (current) {
				tokens.push(current);
				current = "";
			}
		} else current += ch;
	}
	if (current) tokens.push(current);
	return tokens;
}

interface CreationRequest {
	kind: "interval" | "cron" | "delay";
	intervalRaw?: string;
	cronRaw?: string;
	delayRaw?: string;
	prompt: string;
}

export type CreationParse = { ok: true; request: CreationRequest } | { ok: false; error: string };

const DURATION_SHAPE = /^(\d+[smhd])+$/;

function regex_duration_shape(token: string): boolean {
	return DURATION_SHAPE.test(token);
}

export function parseCreationTokens(tokens: string[]): CreationParse {
	if (tokens.length === 0) return { ok: false, error: "no prompt given" };
	if (tokens[0] === "in") {
		const delayRaw = tokens[1];
		const prompt = tokens.slice(2).join(" ");
		if (!delayRaw || !prompt.trim()) return { ok: false, error: 'usage: /loop in <delay> <prompt> (e.g. /loop in 30m check the deploy)' };
		return { ok: true, request: { kind: "delay", delayRaw, prompt } };
	}
	if (tokens[0] === "cron") {
		const cronRaw = tokens[1];
		const prompt = tokens.slice(2).join(" ");
		if (!cronRaw || !prompt.trim()) return { ok: false, error: 'usage: /loop cron "<5 fields>" <prompt> (e.g. /loop cron "0 9 * * 1-5" standup)' };
		return { ok: true, request: { kind: "cron", cronRaw, prompt } };
	}
	if (tokens.length >= 6 && tokens.slice(0, 5).every(looksLikeCronToken)) {
		const cronRaw = tokens.slice(0, 5).join(" ");
		const prompt = tokens.slice(5).join(" ");
		if (prompt.trim()) return { ok: true, request: { kind: "cron", cronRaw, prompt } };
	}
	const durationAttempt = parseDurationMs(tokens[0]!);
	if (durationAttempt.ok) {
		const prompt = tokens.slice(1).join(" ");
		if (!prompt.trim()) return { ok: false, error: `usage: /loop ${tokens[0]} <prompt>` };
		return { ok: true, request: { kind: "interval", intervalRaw: tokens[0], prompt } };
	}
	if (regex_duration_shape(tokens[0])) {
		return { ok: false, error: durationAttempt.error };
	}
	for (let i = tokens.length - 2; i >= 0; i--) {
		if (tokens[i]!.toLowerCase() !== "every") continue;
		const tail = tokens[i + 1]!;
		const tailDuration = parseDurationMs(tail);
		if (!tailDuration.ok) continue;
		const prompt = tokens.slice(0, i).join(" ");
		if (!prompt.trim()) break;
		return { ok: true, request: { kind: "interval", intervalRaw: tail, prompt } };
	}
	const prompt = tokens.join(" ");
	return { ok: true, request: { kind: "interval", intervalRaw: "", prompt } };
}

const USAGE = `/loop — session loops (cleared on quit/new/resume/fork; survive /reload)

/loop                     open the management panel (usage when empty)
/loop list                list loops
/loop pause [id|all]      pause one or all
/loop resume [id|all]     resume paused loops (goal mutex applies)
/loop stop [id|all]       delete one or all

/loop 5m check ci         every 5m, first run immediately
/loop in 30m deploy check one-shot in 30m
/loop cron "0 9 * * 1-5" standup    weekdays 09:00
/loop */5 * * * * check ci          bare 5-field cron
/loop check ci every 20m            trailing "every" form
/loop check ci                       default every 10m

flags (before the schedule): --now  --delay  --max N  --once (cron only)
durations: 60s – 7d, e.g. 5m, 1h30m, 2d; max ${MAX_JOBS} loops; recurring jobs expire after 7d`;

function fireLabel(runImmediately: boolean): string {
	return runImmediately ? "first run due now (while idle)" : "waits for its first scheduled slot";
}

function describeJobResult(scheduler: LoopScheduler, id: string, humanSchedule: string, runImmediately: boolean, maxRuns: number | undefined, expiresAt: number): string {
	const expiry = Number.isFinite(expiresAt) ? ` · expires ${new Date(expiresAt).toLocaleString()}` : "";
	const selfStop = maxRuns !== undefined ? ` · stops after ${maxRuns} run${maxRuns === 1 ? "" : "s"}` : "";
	return `Loop ${id} created — ${humanSchedule} · ${fireLabel(runImmediately)}${selfStop}${expiry} · ${scheduler.jobs().length} loop(s) active`;
}

export function registerLoopCommand(pi: ExtensionAPI, scheduler: LoopScheduler): void {
	pi.registerCommand("loop", {
		description: "Create and manage session loops: /loop 5m <prompt>, /loop in 30m <prompt>, /loop cron \"* * * * *\" <prompt>, /loop list|pause|resume|stop.",
		handler: async (rawArgs, ctx) => {
			handleLoopCommand(rawArgs, ctx, scheduler);
		},
	});
}

export function handleLoopCommand(rawArgs: string, ctx: ExtensionCommandContext, scheduler: LoopScheduler): void {
	const args = rawArgs.trim();
	const tokens = tokenizeLoopArgs(args);
	if (tokens.length === 0) {
		if (scheduler.jobs().length > 0 && ctx.hasUI) {
			void openLoopPanel(ctx, scheduler).then((action) => {
				if (action.action === "run") scheduler.runNow(action.id, ctx);
			});
			return;
		}
		uiNotify(ctx, scheduler.jobs().length === 0 ? USAGE : scheduler.listText(), "info");
		return;
	}
	const head = tokens[0]!;
	if (head === "list") {
		uiNotify(ctx, scheduler.listText(), "info");
		return;
	}
	if (head === "pause" || head === "resume" || head === "stop") {
		handleLifecycle(head, tokens.slice(1), ctx, scheduler);
		return;
	}
	const flagsResult = parseFlags(tokens);
	if (!flagsResult.ok) {
		uiNotify(ctx, flagsResult.error, "warning");
		return;
	}
	const creation = parseCreationTokens(flagsResult.rest);
	if (!creation.ok) {
		uiNotify(ctx, creation.error, "warning");
		return;
	}
	const request = creation.request;
	const flags: Flags = flagsResult.flags;
	if (request.kind !== "cron" && flags.once) {
		uiNotify(ctx, "--once applies to cron loops only (interval loops are inherently recurring; `in` loops are inherently one-shot)", "warning");
		return;
	}
	const prompt = request.prompt.trim();
	if (!prompt) {
		uiNotify(ctx, "no prompt given", "warning");
		return;
	}
	if (RECURSION_RE.test(prompt)) {
		uiNotify(ctx, `refusing to schedule "${prompt.split("\n", 1)[0]}": loops cannot re-enter /loop or /goal commands`, "warning");
		return;
	}
	const now = scheduler.now();
	const plan = request.kind === "interval"
		? planSchedule({ kind: "interval", intervalRaw: request.intervalRaw || durationToHuman(DEFAULT_INTERVAL_MS) }, now)
		: request.kind === "cron"
			? planSchedule({ kind: "cron", cronRaw: request.cronRaw! }, now)
			: planSchedule({ kind: "once", delayRaw: request.delayRaw! }, now);
	if (!plan.ok) {
		uiNotify(ctx, plan.error, "warning");
		return;
	}
	const runImmediately = flags.now === true ? true : flags.delay === true ? false : request.kind === "interval";
	const recurring = request.kind === "interval" ? true : request.kind === "delay" ? false : flags.once !== true;
	const maxRuns = flags.max;
	const result = scheduler.createJob(
		{
			prompt,
			plan:
				plan.plan.kind === "interval"
					? { kind: "interval", intervalMs: plan.plan.intervalMs!, schedule: plan.plan.schedule, humanSchedule: plan.plan.humanSchedule }
					: plan.plan.kind === "cron"
						? { kind: "cron", cron: plan.plan.cron!, schedule: plan.plan.schedule, humanSchedule: plan.plan.humanSchedule, nextFireAt: plan.plan.nextFireAt }
						: { kind: "once", schedule: plan.plan.schedule, humanSchedule: plan.plan.humanSchedule, nextFireAt: plan.plan.nextFireAt },
			recurring,
			runImmediately,
			maxRuns,
		},
		ctx,
	);
	if (!result.ok) {
		uiNotify(ctx, result.error, "warning");
		return;
	}
	const cronHuman = plan.plan.kind === "cron" ? ` (${cronToHuman(plan.plan.cron!)})` : "";
	uiNotify(ctx, describeJobResult(scheduler, result.job.id, `${plan.plan.humanSchedule}${cronHuman}`, runImmediately, maxRuns, result.job.expiresAt), "info");
}

function handleLifecycle(head: "pause" | "resume" | "stop", argTokens: string[], ctx: ExtensionCommandContext, scheduler: LoopScheduler): void {
	const arg = argTokens[0]?.trim();
	const jobs = scheduler.jobs();
	let target: string | undefined;
	if (arg !== undefined) {
		target = arg;
	} else if (jobs.length === 1) {
		target = jobs[0]!.id;
	} else if (jobs.length === 0) {
		uiNotify(ctx, "No session loops.", "info");
		return;
	} else {
		uiNotify(ctx, `Multiple loops; use /loop ${head} <id|all> (${jobs.map((job) => job.id).join(", ")})`, "warning");
		return;
	}
	const result = head === "pause" ? scheduler.pause(target, ctx) : head === "resume" ? scheduler.resume(target, ctx) : scheduler.stop(target, ctx);
	if (!result.ok) uiNotify(ctx, result.error, "warning");
}
