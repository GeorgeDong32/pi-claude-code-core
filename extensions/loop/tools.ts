import { Type } from "typebox";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { planSchedule } from "./parser.ts";
import { ASK_MODE_NOTE, type LoopScheduler } from "./scheduler.ts";

const RECURSION_RE = /^\/(loop|goal|goals)\b/i;

export function registerLoopTools(pi: ExtensionAPI, scheduler: LoopScheduler): void {
	pi.registerTool(defineTool({
		name: "loop_create",
		label: "Create Loop",
		exposure: "codemode" as const,
		description: "Create a session loop that re-sends a prompt on a schedule (interval, one-shot delay, or 5-field local cron) while this session is open. Loops cannot be scheduled while a goal is active.",
		parameters: Type.Object({
			prompt: Type.String({ description: "The prompt to send on every fire. Must not start with /loop, /goal or /goals." }),
			interval: Type.Optional(Type.String({ description: 'Fixed interval, e.g. "5m", "1h30m". Recurring.' })),
			delay: Type.Optional(Type.String({ description: 'One-shot delay, e.g. "30m". Runs once after the delay, then is removed.' })),
			cron: Type.Optional(Type.String({ description: '5-field local cron, e.g. "*/5 * * * *", "0 9 * * 1-5".' })),
			recurring: Type.Optional(Type.Boolean({ description: "Only meaningful with cron: false makes it a one-shot at the next matching time." })),
			maxRuns: Type.Optional(Type.Integer({ description: "Stop and remove the loop after this many runs.", minimum: 1 })),
			runImmediately: Type.Optional(Type.Boolean({ description: "Run once right away before the schedule (default: true for interval, false for delay/cron)." })),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const kinds = [params.interval !== undefined, params.delay !== undefined, params.cron !== undefined].filter(Boolean).length;
			if (kinds !== 1) {
				return fail("provide exactly one of interval, delay or cron");
			}
			const prompt = params.prompt.trim();
			if (!prompt) return fail("prompt must not be empty");
			if (RECURSION_RE.test(prompt)) {
				return fail(`loops cannot schedule "${prompt.split("\n", 1)[0]}": /loop and /goal commands would recurse`);
			}
			const now = scheduler.now();
			const plan = params.interval !== undefined
				? planSchedule({ kind: "interval", intervalRaw: params.interval }, now)
				: params.delay !== undefined
					? planSchedule({ kind: "once", delayRaw: params.delay }, now)
					: planSchedule({ kind: "cron", cronRaw: params.cron! }, now);
			if (!plan.ok) return fail(plan.error);
			const recurring = params.interval !== undefined ? true : params.delay !== undefined ? false : params.recurring !== false;
			if (params.recurring !== undefined && params.interval !== undefined && params.recurring !== true) {
				return fail("recurring only applies to cron loops; interval loops are always recurring");
			}
			if (params.recurring !== undefined && params.delay !== undefined && params.recurring !== false) {
				return fail("recurring only applies to cron loops; a delay loop runs once");
			}
			const runImmediately = params.runImmediately ?? (params.interval !== undefined);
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
					maxRuns: params.maxRuns,
				},
				ctx,
			);
			if (!result.ok) return fail(result.error);
			const job = result.job;
			const selfStop = params.maxRuns !== undefined ? `auto-stops after ${params.maxRuns} run(s)` : job.recurring ? `auto-expires ${new Date(job.expiresAt).toLocaleString()} (7d); stop early with tools.loop_delete({ id: "${job.id}" })` : "one-shot: removed after its run";
			const askNote = scheduler.currentMode() === "ask" ? ` ${ASK_MODE_NOTE}` : "";
			return {
				content: [{
					type: "text",
					text: `Created ${job.id} (${job.schedule}) — ${runImmediately ? "first run due now while idle" : `first fire ${new Date(plan.plan.nextFireAt).toLocaleString()}`}; ${selfStop}.${askNote}`,
				}],
				details: {
					id: job.id,
					kind: job.kind,
					schedule: job.schedule,
					humanSchedule: plan.plan.humanSchedule,
					recurring: job.recurring,
					maxRuns: job.maxRuns,
					nextFireAt: job.nextFireAt,
					expiresAt: job.expiresAt,
					runImmediately,
				},
				structuredContent: {
					id: job.id,
					kind: job.kind,
					schedule: job.schedule,
					humanSchedule: plan.plan.humanSchedule,
					recurring: job.recurring,
					nextFireAt: job.nextFireAt,
					expiresAt: job.expiresAt,
					runImmediately,
					...(job.maxRuns !== undefined ? { maxRuns: job.maxRuns } : {}),
				},
			};
		},
	}));

	pi.registerTool(defineTool({
		name: "loop_list",
		label: "List Loops",
		exposure: "codemode" as const,
		description: "List this session's loops: id, status, schedule, run counts, next fire time.",
		parameters: Type.Object({}),
		async execute() {
			const jobs = scheduler.jobs().sort((a, b) => a.createdAt - b.createdAt);
			const activeCount = jobs.filter((job) => job.status === "active").length;
			const lines = jobs.map((job) => `${job.id} [${job.status}] ${job.schedule} · ${job.runCount} run(s) — ${job.prompt.split("\n", 1)[0]}`);
			return {
				content: [{ type: "text", text: lines.length > 0 ? `${lines.join("\n")}\n\nStop one with tools.loop_delete({ id }) or all with tools.loop_delete({ id: "all" }).` : "No session loops. Create one with tools.loop_create." }],
				details: { count: jobs.length, activeCount, pausedCount: jobs.length - activeCount },
				structuredContent: {
					count: jobs.length,
					activeCount,
					pausedCount: jobs.length - activeCount,
					jobs: jobs.map((job) => ({
						id: job.id,
						kind: job.kind,
						schedule: job.schedule,
						status: job.status,
						runCount: job.runCount,
						nextFireAt: job.nextFireAt,
						expiresAt: job.expiresAt,
						...(job.maxRuns !== undefined ? { maxRuns: job.maxRuns } : {}),
					})),
				},
			};
		},
	}));

	pi.registerTool(defineTool({
		name: "loop_delete",
		label: "Delete Loop",
		exposure: "codemode" as const,
		description: 'Delete one session loop by id (e.g. "lp-1") or every loop with "all". This is how a loop stops itself when its purpose is served.',
		parameters: Type.Object({
			id: Type.String({ description: 'Loop id ("lp-1") or "all".' }),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const targets = params.id === "all" ? scheduler.jobs().map((job) => job.id) : [params.id];
			const result = scheduler.stop(params.id, ctx);
			if (!result.ok) return fail(result.error);
			const remaining = scheduler.jobs().length;
			return {
				content: [{ type: "text", text: `Removed. ${remaining} loop(s) remain.` }],
				details: { removed: targets, remaining },
				structuredContent: { removed: targets, remaining },
			};
		},
	}));
}

function fail(error: string): { content: [{ type: "text"; text: string }]; details: undefined; isError: true } {
	return {
		content: [{ type: "text", text: `error: ${error}` }],
		details: undefined,
		isError: true,
	};
}
