import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";

export type ControllerMode = "off" | "shadow" | "on";

export interface ProjectedEntry {
	sourceEntry: SessionEntry;
	messages: AgentMessage[];
}

export type BoundaryClass =
	| "run-closed"
	| "goal-step"
	| "user"
	| "git-commit"
	| "verified"
	| "idle-gap"
	| "plain-turn"
	| "tool-turn"
	| "native-equivalent";

export interface CutSelection {
	firstKeptEntryId: string;
	firstKeptEntryIndex: number;
	isSplitTurn: boolean;
	turnStartIndex: number;
	tailTokens: number;
	boundaryClass: BoundaryClass;
	score: number;
}

export type CutpointResult =
	| { status: "ok"; cut: CutSelection }
	| { status: "native-equivalent"; cut: CutSelection }
	| { status: "infeasible"; reason: string; neededTn?: number };


export type ControllerPhase =
	| "idle"
	| "computing"
	| "ready"
	| "proposed"
	| "refused"
	| "infeasible-window";

export type DiscardReason =
	| "overridden"
	| "dropped"
	| "branch-changed"
	| "v1-branch-prefix"
	| "v2-new-compaction"
	| "v3-cut-invalid"
	| "v4-conflict-edit"
	| "v5-window-shift"
	| "v6-summary-invalid"
	| "v7-unsafe-boundary"
	| "v8a-hard-fit"
	| "v8b-efficiency"
	| "v9-degraded"
	| "v10-same-boundary-conflict"
	| "snapshot-oversized"
	| "aborted";

export type CommitReason = "task-end" | "run-goal-step" | "git-commit" | "verified" | "forced";

export type CycleOutcome =
	| "applied"
	| "served"
	| "discarded"
	| "refused"
	| "fellthrough"
	| "infeasible";

export interface ControllerState {
	phase: ControllerPhase;
	generation: number;
	proposalId?: string;
	refusedCooldownTurns: number;
	precomputeGapTurns: number;
	/** Pressure at which a refused controller may compute again even if the turn
	 * cooldown has not elapsed, so one more try always fits before the force line. */
	refusedUntilP?: number;
	refusals: number;
	conflictEdits: number;
	degraded: boolean;
	infeasibleReported: boolean;
	lastOutcome?: { outcome: CycleOutcome; reason?: DiscardReason | string; atTurn?: number };
	turns: number;
}

export interface PressureSample {
	tokens: number | null;
	tn: number;
}

export type PolicyAction =
	| { type: "none" }
	| { type: "start-computing" }
	| { type: "propose"; proposalId: string }
	| { type: "refuse"; cooldownTurns: number; untilP?: number }
	| { type: "discard"; reason: DiscardReason }
	| { type: "mark-infeasible"; neededTn?: number }
	| { type: "reset" };

export interface ApplyPointSafety {
	stopReason?: string;
	outcome?: string;
	nativeRecoveryPending: boolean;
}


export type SubCallKind = "history" | "turn-prefix" | "unknown";

export interface SubCallRecord {
	kind: SubCallKind;
	stopReason: string;
	narrativeText: string;
	hasToolCall: boolean;
	usage?: { input?: number; output?: number; reasoning?: number };
}

export interface ValidationVerdict {
	ok: boolean;
	failures: string[];
}


export interface PrecomputedSnapshot {
	generation: number;
	cut: CutSelection;
	branchPathIds: string[];
	summary: string;
	summaryTokens: number;
	tnAtSnapshot: number;
	validated: boolean;
}
