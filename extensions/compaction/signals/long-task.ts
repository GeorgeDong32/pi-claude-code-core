import type { BoundarySignal } from "./generic.ts";
import type { ProjectedEntry } from "../types.ts";
import { commandsOfCall, commitSucceeded, isGitCommitCommand, isTestCommand, outputOf, owningToolCall, testPassed } from "./commands.ts";

const GOAL_EVENT_TYPES = new Set(["pi-goal-event", "cc-core-goal"]);
const GOAL_STEP_KINDS = new Set(["complete", "aborted"]);

function goalKindOf(entry: ProjectedEntry): string | undefined {
	const source = entry.sourceEntry as { customType?: string; details?: { kind?: unknown } };
	if (GOAL_EVENT_TYPES.has(source.customType ?? "") && typeof source.details?.kind === "string") return source.details.kind;
	for (const message of entry.messages) {
		const details = (message as { details?: { kind?: unknown; customType?: string } }).details;
		if (details && GOAL_EVENT_TYPES.has(details.customType ?? "") && typeof details.kind === "string") return details.kind;
	}
	return undefined;
}

function textOf(entry: ProjectedEntry): string {
	const parts: string[] = [];
	for (const message of entry.messages as Array<{ content?: unknown }>) {
		if (!Array.isArray(message.content)) continue;
		for (const block of message.content as Array<{ type?: string; text?: unknown }>) {
			if (block?.type === "text" && typeof block.text === "string") parts.push(block.text);
		}
	}
	return parts.join(" ");
}

const TURN_START_ROLES = new Set(["user", "bashExecution", "custom", "branchSummary", "compactionSummary"]);

/** Only a finished goal (complete / aborted) is a boundary; checkpoints,
 * drafting, active, paused and resync events are progress noise. The cut is the
 * turn boundary that follows the event, never a split of the turn it opens. */
export const goalStepSignal: BoundarySignal = {
	name: "goal-step",
	weight: (ctx) => {
		const entry = ctx.entries[ctx.index];
		const next = ctx.entries[ctx.index + 1];
		if (next && !TURN_START_ROLES.has(next.messages[0]?.role ?? "")) return 0;
		const kind = goalKindOf(entry);
		if (kind !== undefined) return GOAL_STEP_KINDS.has(kind) ? 1 : 0;
		return /\bgoal achieved\b|\bgoal completed\b/i.test(textOf(entry)) ? 1 : 0;
	},
};

/** Fires after the last tool result of a call that committed successfully. */
export const gitCommitSignal: BoundarySignal = {
	name: "git-commit",
	weight: (ctx) => {
		const owner = owningToolCall(ctx.entries, ctx.index);
		if (!owner || !owner.isLastResult) return 0;
		return owner.results.some((result) => result.call !== undefined && commandsOfCall(result.call).some(isGitCommitCommand) && commitSucceeded(outputOf(result.entry)))
			? 1
			: 0;
	},
};

/** Fires after the last tool result of a call whose test command passed. */
export const verifiedSignal: BoundarySignal = {
	name: "verified",
	weight: (ctx) => {
		const owner = owningToolCall(ctx.entries, ctx.index);
		if (!owner || !owner.isLastResult) return 0;
		return owner.results.some((result) => result.call !== undefined && commandsOfCall(result.call).some(isTestCommand) && testPassed(outputOf(result.entry)))
			? 1
			: 0;
	},
};
