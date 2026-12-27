import { commandsOfCall, commitSucceeded, isGitCommitCommand, isTestCommand, outputOf, owningToolCall, testPassed, textOf, toolCallsOf } from "./commands.ts";
import type { CommitReason, ProjectedEntry } from "../types.ts";

const GOAL_EVENT_TYPES = new Set(["pi-goal-event", "cc-core-goal"]);
const GOAL_STEP_KINDS = new Set(["complete", "aborted"]);
const RUN_DONE = /\brun-done\b|\brun_done\b|\[PI GOAL (COMPLETE|ABORTED)\b/;

function roleOf(entry: ProjectedEntry): string | undefined {
	for (const message of entry.messages) {
		if (message.role !== "toolResult") return message.role;
	}
	return entry.messages[0]?.role;
}

function isGoalStepEvent(entry: ProjectedEntry | undefined): boolean {
	if (!entry) return false;
	const customType = (entry.sourceEntry as { customType?: string }).customType;
	if (!customType || !GOAL_EVENT_TYPES.has(customType)) return false;
	const kind = (entry.sourceEntry as { details?: { kind?: unknown } }).details?.kind;
	return typeof kind === "string" && GOAL_STEP_KINDS.has(kind);
}

/** The natural boundary the conversation sits on right now, judged from the
 * tail of the projection; `forced` when it sits on none of them. */
export function commitPositionOf(entries: ReadonlyArray<ProjectedEntry>): CommitReason {
	let last = entries.length - 1;
	while (last >= 0 && entries[last]!.messages.length === 0) last -= 1;
	const tail = entries[last];
	if (!tail) return "forced";

	const owner = owningToolCall(entries, last);
	if (owner && owner.isLastResult) {
		const committed = owner.results.some((result) => result.call !== undefined && commandsOfCall(result.call).some(isGitCommitCommand) && commitSucceeded(outputOf(result.entry)));
		if (committed) return "git-commit";
		const tested = owner.results.some((result) => {
			const call = result.call;
			return call !== undefined && commandsOfCall(call).some(isTestCommand) && testPassed(outputOf(result.entry));
		});
		if (tested) return "verified";
	}
	const role = roleOf(tail);
	if (role === "user") return "task-end";
	if (role === "assistant" && toolCallsOf(tail).length === 0) {
		if (RUN_DONE.test(textOf(tail)) || isGoalStepEvent(entries[last - 1])) return "run-goal-step";
		return "task-end";
	}
	if (isGoalStepEvent(tail)) return "run-goal-step";
	return "forced";
}
