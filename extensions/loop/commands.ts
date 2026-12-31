import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { notify as uiNotify } from "../ui/notify.ts";
import { GOAL_MUTEX_MESSAGE } from "../../lib/session-exclusivity.ts";
import { durationToHuman, parseDurationMs, planSchedule, looksLikeCronToken, type Flags } from "./parser.ts";
import { ASK_MODE_NOTE, type LoopScheduler } from "./scheduler.ts";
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

interface RawToken {
	text: string;
	start: number;
	end: number;
}

function rawTokens(text: string): RawToken[] {
	const out: RawToken[] = [];
	let i = 0;
	while (i < text.length) {
		while (i < text.length && /\s/.test(text[i]!)) i += 1;
		if (i >= text.length) break;
		const start = i;
		while (i < text.length && !/\s/.test(text[i]!)) i += 1;
		out.push({ text: text.slice(start, i), start, end: i });
	}
	return out;
}

function skipRawWs(text: string, pos: number): number {
	while (pos < text.length && /\s/.test(text[pos]!)) pos += 1;
	return pos;
}

function unquote(token: string): string {
	if (token.length >= 2 && ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'")))) {
		return token.slice(1, -1);
	}
	return token;
}

export function scanFlagsRaw(args: string): { ok: true; flags: Flags; restRaw: string } | { ok: false; error: string } {
	const tokens = rawTokens(args);
	const flags: Flags = {};
	let index = 0;
	while (index < tokens.length) {
		const token = tokens[index]!;
		if (token.text === "--now") {
			flags.now = true;
			index += 1;
			continue;
		}
		if (token.text === "--delay") {
			flags.delay = true;
			index += 1;
			continue;
		}
		if (token.text === "--once") {
			flags.once = true;
			index += 1;
			continue;
		}
		if (token.text === "--max") {
			const value = tokens[index + 1]?.text;
			if (value === undefined || !/^\d+$/.test(value) || Number(value) < 1) {
				return { ok: false, error: "--max needs a positive integer (N >= 1)" };
			}
			flags.max = Number(value);
			index += 2;
			continue;
		}
		if (token.text.startsWith("--")) return { ok: false, error: `unknown flag "${token.text}" (supported: --now, --delay, --max N, --once)` };
		break;
	}
	if (flags.now && flags.delay) return { ok: false, error: "--now and --delay contradict each other; pass at most one" };
	const restStart = index < tokens.length ? tokens[index]!.start : args.length;
	return { ok: true, flags, restRaw: args.slice(skipRawWs(args, restStart)) };
}

interface CreationRequest {
	kind: "interval" | "cron" | "delay";
	intervalRaw?: string;
	cronRaw?: string;
	delayRaw?: string;
	prompt: string;
}

export type CreationParse = { ok: true; request: CreationRequest } | { ok: false; error: string };

const DURATION_SHAPE = /^(\d+[smhd])+$/i;

export function parseCreationRaw(restRaw: string): CreationParse {
	const tokens = rawTokens(restRaw);
	if (tokens.length === 0) return { ok: false, error: "no prompt given" };
	const head = tokens[0]!;
	const after = (token: RawToken): string => restRaw.slice(token.end).trim();
	const usage = (form: string): CreationParse => ({ ok: false, error: `usage: /loop ${form}` });

	if (head.text === "in") {
		const delay = tokens[1];
		const prompt = delay ? after(delay) : "";
		if (!delay || !prompt) return usage('in <delay> <prompt> (e.g. /loop in 30m check the deploy)');
		return { ok: true, request: { kind: "delay", delayRaw: unquote(delay.text), prompt } };
	}
	if (head.text === "cron") {
		const afterCron = skipRawWs(restRaw, head.end);
		const quote = restRaw[afterCron];
		if (quote === '"' || quote === "'") {
			const close = restRaw.indexOf(quote, afterCron + 1);
			if (close === -1) return { ok: false, error: `unterminated ${quote} quote in the cron expression` };
			const cronRaw = restRaw.slice(afterCron + 1, close);
			const prompt = restRaw.slice(close + 1).trim();
			if (!prompt) return usage('cron "<5 fields>" <prompt> (e.g. /loop cron "0 9 * * 1-5" standup)');
			return { ok: true, request: { kind: "cron", cronRaw, prompt } };
		}
		if (tokens.length >= 6) {
			const cronRaw = tokens.slice(1, 6).map((t) => t.text).join(" ");
			const prompt = after(tokens[5]!);
			if (prompt) return { ok: true, request: { kind: "cron", cronRaw, prompt } };
		}
		return usage('cron "<5 fields>" <prompt> (e.g. /loop cron "0 9 * * 1-5" standup)');
	}
	if (tokens.length >= 6 && tokens.slice(0, 5).every((t) => looksLikeCronToken(t.text))) {
		const prompt = after(tokens[4]!);
		if (prompt) {
			return { ok: true, request: { kind: "cron", cronRaw: tokens.slice(0, 5).map((t) => t.text).join(" "), prompt } };
		}
	}
	const durationAttempt = parseDurationMs(unquote(head.text));
	if (durationAttempt.ok) {
		const prompt = after(head);
		if (!prompt) return usage(`/loop ${head.text} <prompt>`);
		return { ok: true, request: { kind: "interval", intervalRaw: unquote(head.text), prompt } };
	}
	if (DURATION_SHAPE.test(unquote(head.text))) {
		return { ok: false, error: durationAttempt.error };
	}
	const everyMatch = /\s+every\s+(\S+)$/i.exec(restRaw);
	if (everyMatch) {
		const prompt = restRaw.slice(0, everyMatch.index).trim();
		const tail = unquote(everyMatch[1]!);
		const tailDuration = parseDurationMs(tail);
		if (prompt && tailDuration.ok) {
			return { ok: true, request: { kind: "interval", intervalRaw: tail, prompt } };
		}
		if (prompt && !tailDuration.ok && DURATION_SHAPE.test(tail)) {
			return { ok: false, error: tailDuration.error };
		}
	}
	return { ok: true, request: { kind: "interval", intervalRaw: "", prompt: restRaw.trim() } };
}

export function parseCreationTokens(tokens: string[]): CreationParse {
	return parseCreationRaw(tokens.join(" "));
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
				if (action.action === "run") {
					const result = scheduler.runNow(action.id, ctx);
					if (!result.ok) uiNotify(ctx, result.error, "warning");
				}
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
	const flagsResult = scanFlagsRaw(args);
	if (!flagsResult.ok) {
		uiNotify(ctx, flagsResult.error, "warning");
		return;
	}
	const creation = parseCreationRaw(flagsResult.restRaw);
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
	const cronSuffix = plan.plan.kind === "cron" && plan.plan.humanSchedule !== plan.plan.schedule ? ` (${plan.plan.schedule})` : "";
	const askNote = scheduler.currentMode() === "ask" ? ` ${ASK_MODE_NOTE}` : "";
	uiNotify(ctx, `${describeJobResult(scheduler, result.job.id, `${plan.plan.humanSchedule}${cronSuffix}`, runImmediately, maxRuns, result.job.expiresAt)}${askNote}`, "info");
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
