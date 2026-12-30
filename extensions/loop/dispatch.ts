import type { LoopJob } from "./types.ts";

export const LOOP_TICK_CUSTOM_TYPE = "cc-core-loop-tick";

export function runLabel(job: LoopJob): string {
	return job.maxRuns !== undefined ? `${job.runCount + 1}/${job.maxRuns}` : `${job.runCount + 1}`;
}

export function formatLoopTickContent(job: LoopJob): string {
	const header = `[LOOP TICK id=${job.id} schedule="${job.schedule}" run=${runLabel(job)}]`;
	const body = `${header}\n${job.prompt}`;
	if (!job.recurring) return `${body}\n\n(One-shot loop; already completed and removed.)`;
	return `${body}\n\n(When done or the stopping condition is met, cancel this loop in codemode with \`await tools.loop_delete({ id: "${job.id}" })\`.)`;
}

export interface LoopTickDetails {
	v: 1;
	loopId: string;
	kind: LoopJob["kind"];
	schedule: string;
	runNumber: number;
	maxRuns?: number;
	firedAt: number;
	prompt: string;
}

export function loopTickDetails(job: LoopJob, firedAt: number): LoopTickDetails {
	return {
		v: 1,
		loopId: job.id,
		kind: job.kind,
		schedule: job.schedule,
		runNumber: job.runCount + 1,
		...(job.maxRuns !== undefined ? { maxRuns: job.maxRuns } : {}),
		firedAt,
		prompt: job.prompt,
	};
}

export interface LoopDispatchApi {
	sendMessage: (message: { customType: string; content: string; display: boolean; details: LoopTickDetails }, options: { triggerTurn: boolean }) => void;
	sendUserMessage: (content: string, options?: { expandPromptTemplates?: boolean }) => void;
}

export function dispatchPrompt(api: LoopDispatchApi, job: LoopJob, firedAt: number): void {
	if (job.prompt.startsWith("/")) {
		api.sendUserMessage(job.prompt, { expandPromptTemplates: true });
		return;
	}
	api.sendMessage(
		{
			customType: LOOP_TICK_CUSTOM_TYPE,
			content: formatLoopTickContent(job),
			display: true,
			details: loopTickDetails(job, firedAt),
		},
		{ triggerTurn: true },
	);
}
