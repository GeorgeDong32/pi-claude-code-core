import type { CoreSnapshot } from "../types/index.d.mts";

/** A focused goal in any non-terminal state (active or paused — goal.ts sets
 * `active: true` for both) or a drafting flow occupies the session. */
export function isGoalOccupyingSession(snapshot: CoreSnapshot): boolean {
	return Boolean(snapshot.goal?.active || snapshot.goal?.drafting);
}

export function isLoopOccupyingSession(snapshot: CoreSnapshot): boolean {
	const loop = snapshot.loop;
	return Boolean(loop && loop.activeCount + loop.pausedCount > 0);
}

export const GOAL_MUTEX_MESSAGE =
	"Cannot start loop while a goal is active or focused in this session. Run /goal-clear (unfocuses without deleting) or finish/abort the goal first.";

export const LOOP_MUTEX_MESSAGE = "Cannot start or focus a goal while session loops exist. Run /loop stop all first.";
