
import type {
	AgentEndEvent,
	AgentSettledEvent,
	BeforeAgentStartEvent,
	ContextEvent,
	ExtensionAPI,
	ExtensionContext,
	MessageEndEvent,
	SessionBeforeCompactEvent,
	SessionCompactEvent,
	SessionShutdownEvent,
	SessionStartEvent,
	SessionTreeEvent,
	ToolCallEvent,
	ToolExecutionEndEvent,
	ToolResultEvent,
	TurnEndEvent,
	TurnStartEvent,
} from "@earendil-works/pi-coding-agent";
import { notify as uiNotify } from "../ui/notify.ts";
import { isSubagentChildProcess } from "../../lib/subagent.ts";
import { diag } from "../../lib/diag.ts";
import { coreBus } from "../bus.ts";
import { isLoopOccupyingSession, LOOP_MUTEX_MESSAGE } from "../../lib/session-exclusivity.ts";
import { registerCompactionLedgerProvider, registerCompactionSubscriber, type CompactionGoalLedgerView } from "../../lib/compaction-seam.ts";

import { footerStatus, truncateText, displayObjectiveTitle, pauseReasonLabel, buildGoalRunningNotification } from "./goal-core.ts";
import { renderGoalAuditEvent, renderGoalEvent, type GoalAuditEventDetails } from "./renderers.ts";
import { registerQuestionnaireTools } from "./goal-questionnaire.ts";
import { asRecord, cloneGoal, goalFocusDetails, normalizeGoalRecord, normalizeGoalFocusEntry, nowIso, type AssistantMessageLike, type GoalFocusEntry, type GoalFocusReason, type GoalCreationConfig, type GoalEventDetails, type GoalRecord, type GoalUsage, FOCUS_ENTRY, GOAL_AUDIT_ENTRY, GOAL_EVENT_ENTRY, STATE_ENTRY, extractGoalIdFromInjectedMessage, goalDetails } from "./goal-record.ts";
import { createGoalAccounting } from "./goal-accounting.ts";
import { appendGoalEvent, readGoalLedger } from "./goal-ledger.ts";
import { buildCompactionSummary } from "./goal-compaction.ts";
import { archiveGoalFile, mergeGoalPromptFromDisk, readActiveGoalFiles, readActiveGoalPool, sanitizeGoalPaths, writeActiveGoalFile } from "./storage/goal-files.ts";
import { openGoalsFromPool, otherOpenGoalCount } from "./goal-pool.ts";
import {
	auditorRejectionBlock,
	CHECKPOINTS_BETWEEN_FULL,
	continuationPrompt,
	goalAbortedMessage,
	goalCompleteMessage,
	GOAL_MODE_SKELETON,
	goalPrompt,
	pausedGoalPrompt,
	sparseContinuationPrompt,
} from "./prompts/goal-prompts.ts";
import { createGoalUi } from "./ui.ts";

import { shouldArmPostCompactReminder } from "./goal-policy.ts";
import { createContinuationLoop } from "./goal-continuation.ts";
import { createGoalLifecycle, type GoalLifecycle, type TransitionReport } from "./goal-lifecycle.ts";
import { createPendingAchievementSlot } from "./goal-audit-flow.ts";
import type { runGoalCompletionAuditor } from "./goal-auditor.ts";
import { assistantTurnCost, assistantTurnTokens, hasAbortedAssistantMessage, isAbortedAssistantMessage, isToolUseAssistantMessage, lastAssistantStopReason, toolExecutionUsage, usageEntriesAccounting } from "./goal-turn-usage.ts";
import { widgetGoalProjection } from "./goal-summary.ts";
import { createGoalCommands, type GoalCommands } from "./goal-commands.ts";
import type { CorePanelRegistry } from "../core-panel.ts";
import { registerGoalTools } from "./goal-tools.ts";

const CONTINUATION_ERROR_PAUSE_THRESHOLD = 2;
const PROVIDER_ERROR_PAUSE_PREFIX = "provider error: ";
const PROVIDER_ERROR_PAUSE_ACTION = "Check the model provider or quota (rate limit / credits), then run /goal resume to continue.";

let unregisterGoalSeam: (() => void) | undefined;
let unregisterGoalLedger: (() => void) | undefined;

/** Goal state reaches the model as append-only `pi-goal-event` messages,
 * never through the system prompt: every lifecycle transition that changes
 * what the model should do is announced here right after it happens. */
function announceGoalTransitions(
	base: GoalLifecycle,
	announce: (kind: "active" | "paused" | "complete" | "aborted", goal: GoalRecord | null, goalId: string, extra: { reason?: string; ctx?: ExtensionContext }) => void,
): GoalLifecycle {
	const ctxOf = (args: unknown[]): ExtensionContext | undefined =>
		args.find((arg) => arg && typeof arg === "object" && typeof (arg as { cwd?: unknown }).cwd === "string") as ExtensionContext | undefined;
	const wrap = (verb: "create" | "focus" | "unfocus" | "pause" | "pauseByAgent" | "resume" | "activate" | "complete" | "terminate" | "retireForReplacement") => {
		return (...args: unknown[]) => {
			const report = (base[verb] as (...a: unknown[]) => TransitionReport)(...args);
			switch (report.kind) {
				case "create":
				case "activate":
				case "resume":
				case "setGoal":
				case "focus": {
					const focused = base.focused();
					if (focused?.status === "active") announce("active", focused, focused.id, { ctx: ctxOf(args) });
					break;
				}
				case "pause": {
					const focused = base.focused();
					if (focused?.status === "paused") announce("paused", focused, focused.id, {});
					break;
				}
				case "complete":
					announce("complete", report.record ?? null, report.record?.id ?? report.previousGoalId ?? "", {});
					break;
				case "terminate":
					announce("aborted", report.record ?? null, report.record?.id ?? report.previousGoalId ?? "", { reason: report.reason });
					break;
				default:
					break;
			}
			return report;
		};
	};
	// Prototype delegation, not a copy: `focused()`, `pool` and the drafting
	// flags stay live reads of the base, and non-enumerable overrides keep the
	// wrapper's key shape identical to the bare lifecycle.
	const wrapped = Object.create(base) as GoalLifecycle;
	for (const verb of ["create", "focus", "unfocus", "pause", "pauseByAgent", "resume", "activate", "complete", "terminate", "retireForReplacement"] as const) {
		Object.defineProperty(wrapped, verb, { value: wrap(verb), enumerable: false });
	}
	return wrapped;
}

export default function goalExtension(pi: ExtensionAPI, deps: { now?: () => number; auditor?: typeof runGoalCompletionAuditor; onCommands?: (commands: GoalCommands) => void } = {}, corePanel?: CorePanelRegistry): void {
	const lifecycle = announceGoalTransitions(createGoalLifecycle({
		haltContinuation: () => clearContinuationState(),
		pauseClock: () => clearActiveAccounting(),
		forgetCarry: (goalId: string) => clock.forget(goalId),
		appendFocusEntry: (goalId: string | null, reason: GoalFocusReason) => appendFocusEntry(goalId, reason),
		appendLedger: (ctx, event) => appendGoalEvent(ctx as ExtensionContext, event as Parameters<typeof appendGoalEvent>[1]),
		syncTools: () => syncGoalTools(),
		updateUI: (ctx) => updateUI(ctx as ExtensionContext),
		nowIso,
		mergeGoalPromptFromDisk: (ctx, goal) => mergeGoalPromptFromDisk(ctx as ExtensionContext, goal),
		archiveGoal: (ctx, goal) => archiveGoalFile(ctx as ExtensionContext, goal),
		writeActiveGoalFile: (ctx, goal) => writeActiveGoalFile(ctx as ExtensionContext, goal),
		readActiveGoalPool: (ctx) => readActiveGoalPool(ctx as ExtensionContext),
		appendStateEntry: (goal) => {
			pi.appendEntry(STATE_ENTRY, goalDetails(goal));
			notePersistedUsage(goal);
		},
		beginClock: () => beginAccounting(),
		onDraftingChanged: () => publishGoalChannel(),
	}), (kind, goal, goalId, extra) => {
		const reason = extra?.reason;
		if (kind === "active") {
			if (!goal) return;
			if (extra?.ctx) seedRejectionFromLedger(extra.ctx, goal);
			checkpointCount.set(goal.id, 0);
			sendGoalEvent("active", goalPrompt(goal), goal);
		} else if (kind === "paused") {
			if (!goal) return;
			const rejection = pendingRejection;
			pendingRejection = null;
			const auditorExtra = rejection === null ? "" : `\n\n${auditorRejectionBlock(rejection, goal.id)}`;
			sendGoalEvent("paused", pausedGoalPrompt(goal, pauseExtrasFor(goal), auditorExtra), goal);
		} else if (kind === "complete") {
			sendGoalEvent("complete", goalCompleteMessage(goal as GoalRecord, lastAuditSummary), goal);
		} else {
			if (!goal && !goalId) return;
			sendGoalEvent("aborted", goalAbortedMessage(goalId, reason), goal);
		}
	});

	const pendingAchievement = createPendingAchievementSlot();
	const goalUi = createGoalUi({
		getDisplayGoal: () => goalForDisplay() ?? lifecycle.focused(),
		getOpenGoalCount: () => openGoals().length,
		getOtherOpenGoalCount: () => otherOpenGoalCount(lifecycle.pool, lifecycle.focusedId),
		isGoalActive: () => lifecycle.focused()?.status === "active",
		shouldPauseOnEscape: () => {
			const g = lifecycle.focused();
			return !!g && g.status === "active" && !!g.autoContinue;
		},
		isAgentIdle: (ctx) => {
			try {
				return ctx.isIdle() && !ctx.hasPendingMessages();
			} catch {
				return false;
			}
		},
		pauseActiveGoal,
	});
	let runningGoalId: string | null = null;
	let usageScanFrom = 0;

	let postCompactReminderPending = false;
	const checkpointCount = new Map<string, number>();
	let pendingRejection: string | null = null;
	let lastAuditSummary: string | undefined;

	/** State messages only append and never start or steer a run: idle, they land
	 * at once; mid-run, the host holds them until the turn ends. The resync is the
	 * one exception — it must reach the request that follows a mid-run
	 * compaction, so it goes to the live run's next request. */
	function sendGoalEvent(
		kind: GoalEventDetails["kind"],
		content: string,
		goal: GoalRecord | null,
		options: { deliverAs?: "nextTurn" } = {},
	): void {
		pi.sendMessage<GoalEventDetails>({
			customType: GOAL_EVENT_ENTRY,
			content,
			display: false,
			details: { kind, goalId: goal?.id ?? "", status: goal?.status, objective: goal?.objective, timestamp: Date.now() },
		}, options.deliverAs ? { deliverAs: options.deliverAs, triggerTurn: false } : { triggerTurn: false });
	}

	// Every hook fails open: a throwing host API must never reject the hook (the
	// host would surface it as an extension error) nor block a tool call.
	function guarded<E, R>(
		handler: (event: E, ctx: ExtensionContext) => Promise<R> | R,
		fallback?: (event: E) => R,
	): (event: E, ctx: ExtensionContext) => Promise<R | undefined> {
		return async (event, ctx) => {
			try {
				return await handler(event, ctx);
			} catch (error) {
				diag.error(`[goal] hook failed open: ${error instanceof Error ? error.message : String(error)}`);
				return fallback?.(event);
			}
		};
	}

	function withGoalSkeleton(prompt: string): string {
		return `${prompt}\n\n${GOAL_MODE_SKELETON}`;
	}

	/** After a restart the in-memory rejection slot is empty; the ledger's last
	 * event for the goal being a disapproved audit means the model has not yet
	 * been told in a message — deliver it once more. */
	function seedRejectionFromLedger(ctx: ExtensionContext, goal: GoalRecord): void {
		if (pendingRejection !== null) return;
		try {
			const events = readGoalLedger(ctx).events.filter((event) => "goalId" in event && event.goalId === goal.id);
			const last = events.at(-1);
			if (last?.type === "audit_result" && last.verdict === "disapproved") pendingRejection = last.report;
		} catch {
		}
	}

	function announceResumedGoal(ctx: ExtensionContext): void {
		const resumedGoal = lifecycle.focused();
		if (resumedGoal?.status !== "active") return;
		checkpointCount.set(resumedGoal.id, 0);
		seedRejectionFromLedger(ctx, resumedGoal);
		sendGoalEvent("active", goalPrompt(resumedGoal), resumedGoal);
	}

	function pauseExtrasFor(current: GoalRecord): string[] {
		const pauseExtras: string[] = [];
		if (current.stopReason === "agent") {
			pauseExtras.push("");
			pauseExtras.push(`Pause reason (you set this in a prior turn via pause_goal): ${current.pauseReason ?? "(unknown)"}`);
			if (current.pauseSuggestedAction) pauseExtras.push(`You suggested: ${current.pauseSuggestedAction}`);
		} else if (current.pauseReason?.startsWith(PROVIDER_ERROR_PAUSE_PREFIX)) {
			pauseExtras.push("");
			pauseExtras.push(`Pause reason (automatic): the goal was paused after consecutive provider errors: ${current.pauseReason.slice(PROVIDER_ERROR_PAUSE_PREFIX.length)}`);
			if (current.pauseSuggestedAction) pauseExtras.push(`Suggested: ${current.pauseSuggestedAction}`);
		} else if (current.pauseReason) {
			const { label, text } = pauseReasonLabel(current.pauseReason);
			pauseExtras.push("");
			pauseExtras.push(`${label} (the user set this via /goal pause; honor it when work resumes): ${text}`);
		}
		return pauseExtras;
	}

	let seamCtx: ExtensionContext | undefined;

	const clock = createGoalAccounting({ now: deps.now });

	const goalExecutionWorkTools = ["read", "bash", "edit", "write"] as const;

	function syncGoalTools(): void {
		try {
			const active = new Set(pi.getActiveTools());
			for (const name of goalExecutionWorkTools) active.add(name);
			pi.setActiveTools(Array.from(active));
		} catch {}
	}

	let pendingResumeNote: string | null = null;

	const continuationLoop = createContinuationLoop({
		getGoal: () => lifecycle.focused(),
		isDrafting: () => lifecycle.isDrafting,
		isSubagentChild: isSubagentChildProcess,
		promptFor: (goal) => {
			const n = (checkpointCount.get(goal.id) ?? 0) + 1;
			checkpointCount.set(goal.id, n);
			const resumeNote = pendingResumeNote ?? undefined;
			const rejection = pendingRejection;
			pendingRejection = null;
			if (rejection === null && resumeNote === undefined && n % CHECKPOINTS_BETWEEN_FULL !== 1) {
				return sparseContinuationPrompt(goal);
			}
			const full = continuationPrompt(goal, resumeNote);
			return rejection === null ? full : `${full}\n\n${auditorRejectionBlock(rejection, goal.id)}`;
		},
		sendFollowUp: (prompt, goal) => {
			pi.sendMessage<GoalEventDetails>(
				{
					customType: GOAL_EVENT_ENTRY,
					content: prompt,
					display: false,
					details: {
						kind: "checkpoint",
						goalId: goal.id,
						status: goal.status,
						objective: goal.objective,
						timestamp: Date.now(),
					},
				},
				{ triggerTurn: true, deliverAs: "followUp" },
			);
			pendingResumeNote = null;
		},
		onDispatch: syncGoalTools,
	});

	function clearContinuationTimer(): void {
		continuationLoop.stopTimer();
	}

	function clearContinuationState(): void {
		continuationLoop.halt();
	}

	function clearActiveAccounting(): void {
		clock.pause();
	}

	function openGoals(): GoalRecord[] {
		return openGoalsFromPool(lifecycle.pool);
	}

	function reconcileFocusedGoalFromDisk(ctx: ExtensionContext, opts: { captureDiskGoal?: { goal: GoalRecord | null } } = {}): boolean {
		if (isSubagentChildProcess()) return true;
		// The in-memory usage counters are the truth; the disk copy may lag.
		return lifecycle.reconcileFromDisk(ctx, { ...opts, preserveMemoryUsage: true });
	}

	function appendFocusEntry(goalId: string | null, reason: GoalFocusReason): void {
		pi.appendEntry(FOCUS_ENTRY, goalFocusDetails(goalId, reason));
	}

	function armFocusedContinuation(ctx: ExtensionContext): void {
		beginAccounting();
		const g = lifecycle.focused();
		if (g?.status === "active" && g.autoContinue) queueContinuation(ctx, true);
	}

	function beginAccounting(): void {
		if (lifecycle.isDrafting) {
			clearActiveAccounting();
			return;
		}
		const clockGoal = lifecycle.focused();
		if (!clockGoal || clockGoal.status !== "active") {
			clearActiveAccounting();
			return;
		}
		clock.begin(clockGoal.id);
	}

	function goalForDisplay(): GoalRecord | null {
		const display = lifecycle.focused();
		if (!display || display.status !== "active") {
			return display;
		}
		const liveSeconds = clock.preview(display.id);
		if (liveSeconds === 0) return display;
		const live = cloneGoal(display);
		live.usage.activeSeconds += liveSeconds;
		return live;
	}

	function branchEntriesAfter(ctx: ExtensionContext, from: number): unknown[] {
		try {
			const branch = (ctx.sessionManager as { getBranch?: () => unknown[] } | undefined)?.getBranch?.() ?? [];
			return branch.slice(from);
		} catch {
			return [];
		}
	}

	function branchLength(ctx: ExtensionContext): number {
		try {
			return ((ctx.sessionManager as { getBranch?: () => unknown[] } | undefined)?.getBranch?.() ?? []).length;
		} catch {
			return 0;
		}
	}

	function accountProgress(ctx: ExtensionContext, opts: { completedTurnTokens?: number; completedTurnCost?: number } = {}): void {
		if (lifecycle.isDrafting) {
			clearActiveAccounting();
			return;
		}
		const settleGoal = lifecycle.focused();
		if (!settleGoal || settleGoal.status !== "active") {
			beginAccounting();
			return;
		}
		const settled = clock.settle(settleGoal.id);
		if (settled === null) {
			beginAccounting();
			return;
		}
		const elapsedSeconds = settled;

		const tokens = Math.max(0, Math.trunc(opts.completedTurnTokens ?? 0));
		const cost = Math.max(0, opts.completedTurnCost ?? 0);
		if (tokens === 0 && cost === 0 && elapsedSeconds === 0) return;

		lifecycle.applyUsage({ tokens, cost, seconds: elapsedSeconds });
		updateUI(ctx);
	}

	let lastPersistedUsageGoalId: string | null = null;
	let lastPersistedUsage: GoalUsage | null = null;

	function notePersistedUsage(goal: GoalRecord | null): void {
		if (!goal) {
			lastPersistedUsageGoalId = null;
			lastPersistedUsage = null;
			return;
		}
		lastPersistedUsageGoalId = goal.id;
		lastPersistedUsage = { ...goal.usage };
	}

	function usageUnpersisted(): boolean {
		const goal = lifecycle.focused();
		if (!goal) return false;
		if (lastPersistedUsageGoalId !== goal.id || !lastPersistedUsage) return true;
		return goal.usage.tokensUsed !== lastPersistedUsage.tokensUsed
			|| goal.usage.activeSeconds !== lastPersistedUsage.activeSeconds
			|| goal.usage.costUsed !== lastPersistedUsage.costUsed;
	}

	function persistUsageIfChanged(ctx: ExtensionContext, readCtx?: { goal: GoalRecord | null }): void {
		if (!usageUnpersisted()) return;
		persist(ctx, readCtx);
	}

	function syncGoalPromptFromDisk(ctx: ExtensionContext, readCtx?: { goal: GoalRecord | null }): boolean {
		return lifecycle.syncObjectiveFromDisk(ctx, readCtx);
	}

	function persist(ctx?: ExtensionContext, readCtx?: { goal: GoalRecord | null }): void {
		lifecycle.persistRecord(ctx, readCtx);
	}

	function refreshGoalDisplayFromDisk(ctx: ExtensionContext): void {
		lifecycle.refreshDisplayFromDisk(ctx);
	}

	function publishGoalChannel(
		widget?: { focus: "focused" | "unfocused" | "none"; statusLine: string; goal?: ReturnType<typeof widgetGoalProjection>; openGoalCount?: number },
	): void {
		const goal = lifecycle.focused();
		coreBus().publish({
			goal: {
				active: !!goal,
				...(goal ? { paused: goal.status === "paused" } : {}),
				...(lifecycle.isDrafting ? { drafting: true } : {}),
				summary: goal ? displayObjectiveTitle(goal.objective) : null,
				...(widget ? { widget } : {}),
			},
		});
	}

	function isLoopOccupying(): boolean {
		try {
			return isLoopOccupyingSession(coreBus().snapshot());
		} catch {
			return false;
		}
	}

	function updateUI(ctx: ExtensionContext): void {
		if (!ctx.hasUI) {
			publishGoalChannel();
			return;
		}
		const totalOpen = openGoals().length;
		if (!lifecycle.focused() && totalOpen === 0) {
			publishGoalChannel({ focus: "none", statusLine: "" });
			goalUi.clear(ctx);
			goalUi.stopStatusRefresh();
			return;
		}
		if (!lifecycle.focused()) {
			publishGoalChannel({ focus: "unfocused", statusLine: `goal: unfocused [${totalOpen} open] - /goal resume`, openGoalCount: totalOpen });
			ctx.ui.setStatus("goal", `goal: unfocused [${totalOpen} open] - /goal resume`);
			goalUi.registerWidget(ctx);
			goalUi.stopStatusRefresh();
			return;
		}

		const displayGoal = goalForDisplay() ?? lifecycle.focused()!;
		const otherCount = otherOpenGoalCount(lifecycle.pool, lifecycle.focusedId);
		publishGoalChannel({
			focus: "focused",
			statusLine: `${footerStatus(displayGoal)}${otherCount > 0 ? ` (+${otherCount} open)` : ""}`,
			goal: widgetGoalProjection(displayGoal),
			openGoalCount: totalOpen,
		});
		ctx.ui.setStatus("goal", `${footerStatus(displayGoal)}${otherCount > 0 ? ` (+${otherCount} open)` : ""}`);
		goalUi.registerWidget(ctx);

		if (displayGoal.status === "complete") {
			goalUi.stopStatusRefresh();
		} else {
			goalUi.syncStatusRefresh(ctx);
		}
	}

	function loadState(ctx: ExtensionContext): void {
		const childSession = isSubagentChildProcess();
		let focusEntry: GoalFocusEntry | null = null;
		let legacyGoal: GoalRecord | null = null;
		let legacyStateSeen = false;
		const entries = ctx.sessionManager.getBranch();
		for (let i = entries.length - 1; i >= 0; i--) {
			const entry = entries[i] as { type?: string; customType?: string; data?: unknown };
			if (entry.type !== "custom") continue;
			if (!focusEntry && entry.customType === FOCUS_ENTRY) {
				focusEntry = normalizeGoalFocusEntry(entry.data);
			}
			if (!legacyStateSeen && entry.customType === STATE_ENTRY) {
				legacyGoal = normalizeGoalRecord(asRecord(entry.data)?.goal);
				legacyStateSeen = true;
			}
			if (focusEntry && legacyStateSeen) break;
		}
		if (legacyGoal && legacyGoal.status !== "complete") {
			legacyGoal = sanitizeGoalPaths(ctx, mergeGoalPromptFromDisk(ctx, legacyGoal));
		}
		lifecycle.restore(ctx, { childSession, focusEntry, legacyGoal });
		notePersistedUsage(lifecycle.focused());
		runningGoalId = null;
	}

	function pauseActiveGoal(ctx: ExtensionContext, note?: string): void {
		const current = lifecycle.focused();
		if (!current || current.status !== "active") return;
		const userNote = note?.trim();
		lifecycle.pause(ctx, { note: userNote });
		uiNotify(ctx, userNote ? "Goal paused (note attached)." : "Goal paused.", "info");
	}

	const consecutiveContinuationErrors = new Map<string, number>();

	function maybePauseOnProviderError(ctx: ExtensionContext, messages: unknown[]): boolean {
		const goal = lifecycle.focused();
		if (!goal) return false;
		const { stopReason, errorMessage } = lastAssistantStopReason(messages);
		if (stopReason !== "error") {
			consecutiveContinuationErrors.delete(goal.id);
			return false;
		}
		const count = (consecutiveContinuationErrors.get(goal.id) ?? 0) + 1;
		if (count < CONTINUATION_ERROR_PAUSE_THRESHOLD) {
			consecutiveContinuationErrors.set(goal.id, count);
			return false;
		}
		consecutiveContinuationErrors.delete(goal.id);
		const errorText = (errorMessage?.trim() || "unknown provider error").slice(0, 120);
		const reason = `${PROVIDER_ERROR_PAUSE_PREFIX}${errorText}`;
		lifecycle.pause(ctx, { systemReason: reason, suggestedAction: PROVIDER_ERROR_PAUSE_ACTION });
		uiNotify(ctx, `Goal paused after ${CONTINUATION_ERROR_PAUSE_THRESHOLD} consecutive provider errors: ${truncateText(errorText, 160)}`, "warning");
		return true;
	}

	function queueContinuation(ctx: ExtensionContext, force = false): void {
		continuationLoop.queue(ctx, force);
	}

	function replaceGoal(config: GoalCreationConfig, ctx: ExtensionContext, startNow = true): void {
		lifecycle.create(config, ctx);
		uiNotify(ctx, buildGoalRunningNotification(config), "info");
		if (startNow && lifecycle.focused()?.autoContinue) queueContinuation(ctx, true);
	}

	pi.registerMessageRenderer<GoalEventDetails>(GOAL_EVENT_ENTRY, renderGoalEvent);
	pi.registerMessageRenderer<GoalAuditEventDetails>(GOAL_AUDIT_ENTRY, renderGoalAuditEvent);

	const commands = createGoalCommands(pi, {
		lifecycle,
		isLoopOccupying,
		reconcileFocusedGoalFromDisk: (ctx, opts) => reconcileFocusedGoalFromDisk(ctx, opts),
		syncGoalPromptFromDisk: (ctx, readCtx) => syncGoalPromptFromDisk(ctx, readCtx),
		persist: (ctx, readCtx) => persist(ctx, readCtx),
		syncGoalTools: () => syncGoalTools(),
		updateUI: (ctx) => updateUI(ctx),
		openGoals: () => openGoals(),
		goalForDisplay: () => goalForDisplay(),
		clearContinuationState: () => clearContinuationState(),
		clearActiveAccounting: () => clearActiveAccounting(),
		armFocusedContinuation: (ctx) => armFocusedContinuation(ctx),
		queueContinuation: (ctx, force) => queueContinuation(ctx, force),
		pauseActiveGoal: (ctx, note) => pauseActiveGoal(ctx, note),
		setPendingResumeNote: (note) => {
			pendingResumeNote = note;
		},
		resetErrorStreak: (goalId) => {
			consecutiveContinuationErrors.delete(goalId);
		},
	}, corePanel);
	const { focusGoalCommand } = commands;
	deps.onCommands?.(commands);

	registerQuestionnaireTools(pi, () => lifecycle);

	registerGoalTools(pi, {
		lifecycle,
		isLoopOccupying,
		reconcileFocusedGoalFromDisk: (ctx, opts) => reconcileFocusedGoalFromDisk(ctx, opts),
		syncGoalPromptFromDisk: (ctx, readCtx) => syncGoalPromptFromDisk(ctx, readCtx),
		syncGoalTools: () => syncGoalTools(),
		goalForDisplay: () => goalForDisplay(),
		openGoals: () => openGoals(),
		getRunningGoalId: () => runningGoalId,
		accountProgress: (ctx, opts) => accountProgress(ctx, opts),
		replaceGoal: (config, ctx, startNow) => replaceGoal(config, ctx, startNow),
		pendingAchievement,
		auditor: deps.auditor,
		onAuditResult: (phase, content) => {
			if (phase === "rejected") pendingRejection = content;
			if (phase === "passed") lastAuditSummary = content;
		},
	});

	syncGoalTools();

	pi.on("context", guarded(async (event: ContextEvent) => {
		const visible = event.messages.filter((message) => {
			const candidate = message as { customType?: string; details?: unknown };
			if (candidate.customType !== GOAL_AUDIT_ENTRY) return true;
			return (asRecord(candidate.details) as { viewOnly?: boolean } | null)?.viewOnly !== true;
		});
		return visible.length === event.messages.length ? undefined : { messages: visible };
	}))

	pi.on("turn_start", guarded(async (_event: TurnStartEvent, ctx) => {
		lifecycle.handle({ tag: "turn-start" });
		beginAccounting();
		updateUI(ctx);
	}))

	pi.on("tool_call", guarded(async (event: ToolCallEvent) => {
		const verdict = lifecycle.handle({ tag: "tool-call", toolName: event.toolName, input: event.input });
		if (verdict && verdict.blocked) {
			return { block: true, reason: verdict.reason };
		}
		return;
	}))

	pi.on("tool_execution_end", guarded(async (_event: ToolExecutionEndEvent, ctx) => {
		lifecycle.handle({ tag: "usage-accounted" });
		accountProgress(ctx);
	}))

	pi.on("tool_result", guarded(async (event: ToolResultEvent, ctx) => {
		const usage = toolExecutionUsage(event);
		if (!usage) return;
		lifecycle.handle({ tag: "usage-accounted" });
		accountProgress(ctx, { completedTurnTokens: usage.tokens, completedTurnCost: usage.cost });
	}))

	pi.on("turn_end", guarded(async (event: TurnEndEvent, ctx) => {
		const message = event.message as AssistantMessageLike;
		if (lifecycle.isDrafting) return;
		lifecycle.handle({ tag: "usage-accounted" });
		const tokens = assistantTurnTokens(message);
		const cost = assistantTurnCost(message);
		accountProgress(ctx, { completedTurnTokens: tokens, completedTurnCost: cost });

		if (isAbortedAssistantMessage(message)) {
			pauseActiveGoal(ctx);
			return;
		}
		refreshGoalDisplayFromDisk(ctx);
		const turnEndGoal = lifecycle.focused();
		if (
			!isToolUseAssistantMessage(message)
			&& turnEndGoal?.status === "active"
			&& turnEndGoal.autoContinue
			&& lifecycle.goalWorkToolCalledThisTurn
		) {
			queueContinuation(ctx);
		}
	}))

	pi.on("agent_settled", guarded(async (_event: AgentSettledEvent) => {
		lifecycle.handle({ tag: "agent-settled" });
		const held = pendingAchievement.flush();
		if (!held) return;
		const t = setTimeout(() => {
			pi.sendMessage<GoalAuditEventDetails>({ customType: GOAL_AUDIT_ENTRY, ...held, display: true });
		}, 0);
		t.unref?.();
	}))

	pi.on("message_end", guarded(async (event: MessageEndEvent, ctx) => {
		if (isAbortedAssistantMessage(event.message)) pauseActiveGoal(ctx);
	}))

	pi.on("session_start", guarded(async (event: SessionStartEvent, ctx) => {
		seamCtx = ctx;
		loadState(ctx);
		if (ctx.hasUI) goalUi.remountWidget(ctx);
		announceResumedGoal(ctx);
		goalUi.syncTerminalInputPause(ctx);
		if (event.reason === "resume" && !lifecycle.focused() && openGoals().length > 1 && ctx.hasUI) {
			await focusGoalCommand(ctx);
		}
		if (event.reason === "resume" && lifecycle.focused()?.status === "paused" && ctx.hasUI) {
			const current = lifecycle.focused()!;
			const shouldResume = await ctx.ui.confirm("Resume paused goal?", `Goal: ${current.objective}`);
			if (shouldResume && !isLoopOccupying()) lifecycle.activate(ctx);
			else if (shouldResume) uiNotify(ctx, LOOP_MUTEX_MESSAGE, "warning");
		}
		if (isLoopOccupying()) {
			if (lifecycle.focused()) uiNotify(ctx, LOOP_MUTEX_MESSAGE, "warning");
			return;
		}
		beginAccounting();
		queueContinuation(ctx, true);
	}))

	const onCompactionBefore = (ctx: ExtensionContext): void => {
		lifecycle.handle({ tag: "usage-accounted" });
		accountProgress(ctx);
	};

	const onCompactionAfter = (ctx: ExtensionContext, midRun: boolean): void => {
		if (lifecycle.isDrafting) return;
		if (lifecycle.focused()) persist(ctx);
		beginAccounting();
		if (shouldArmPostCompactReminder(lifecycle.focused())) {
			postCompactReminderPending = true;
		}
		if (!midRun) queueContinuation(ctx, true);
	};

	pi.on("session_before_compact", guarded(async (_event: SessionBeforeCompactEvent, ctx) => {
		onCompactionBefore(ctx);
	}))

	pi.on("session_compact", guarded(async (_event: SessionCompactEvent, ctx) => {
		onCompactionAfter(ctx, false);
	}))

	unregisterGoalLedger?.();
	unregisterGoalLedger = registerCompactionLedgerProvider("goal", (ctx): CompactionGoalLedgerView | undefined => {
		const goals = readActiveGoalFiles({ cwd: ctx.cwd });
		if (goals.length === 0) return undefined;
		return { goalsById: new Map(goals.map((goal) => [goal.id, goal])), focusedGoalId: null, ledgerEvents: [] };
	});

	unregisterGoalSeam?.();
	unregisterGoalSeam = registerCompactionSubscriber({
		before: () => {
			if (seamCtx) onCompactionBefore(seamCtx);
		},
		after: (info) => {
			if (seamCtx) onCompactionAfter(seamCtx, info.midRun);
		},
	});

	pi.on("session_tree", guarded(async (_event: SessionTreeEvent, ctx) => {
		loadState(ctx);
		goalUi.syncTerminalInputPause(ctx);
		beginAccounting();
		announceResumedGoal(ctx);
		queueContinuation(ctx, true);
	}))

	pi.on("before_agent_start", guarded(async (event: BeforeAgentStartEvent, ctx) => {
		syncGoalTools();
		// The live prompt first: earlier handlers in this chain (modes) already
		// appended their skeleton to it, and `event.systemPrompt` predates them.
		const currentSystemPrompt = () => ctx.getSystemPrompt?.() || event.systemPrompt;
		const incomingGoalId = extractGoalIdFromInjectedMessage(event.messageType === "user" ? event.prompt : "");

		if (lifecycle.confirmationIntent !== null || lifecycle.tweakDraftingFor !== null) {
			clearContinuationState();
			clearActiveAccounting();
			runningGoalId = null;
			return { systemPrompt: withGoalSkeleton(currentSystemPrompt()) };
		}
		if (incomingGoalId !== null) {
			clearContinuationState();
			const checkpointGoal = lifecycle.focused();
			if (!checkpointGoal || checkpointGoal.id !== incomingGoalId || checkpointGoal.status !== "active" || !checkpointGoal.autoContinue) {
				try {
					ctx.abort?.();
				} catch {
				}
				updateUI(ctx);
				runningGoalId = null;
				return { systemPrompt: withGoalSkeleton(currentSystemPrompt()) };
			}
		} else {
			clearContinuationState();
			lifecycle.handle({ tag: "nudge-reset", goalId: lifecycle.focused()?.id });
		}
		reconcileFocusedGoalFromDisk(ctx);
		const focused = lifecycle.focused();
		runningGoalId = focused?.status === "active" ? focused.id : null;
		usageScanFrom = branchLength(ctx);
		if (postCompactReminderPending && focused?.status === "active") {
			postCompactReminderPending = false;
			let summary = "The conversation was just compacted. Re-read the objective and continue from the actual artifacts and state; do not rely on memory of the earlier chat.";
			try {
				const built = buildCompactionSummary({ goalsById: lifecycle.pool, focusedGoalId: lifecycle.focusedId, ledgerEvents: readGoalLedger(ctx).events });
				if (built.trim()) summary = built;
			} catch {
			}
			sendGoalEvent("resync", `[POST-COMPACTION RESYNC goalId=${focused.id}]\n${summary}`, focused, { deliverAs: "nextTurn" });
		}
		return { systemPrompt: withGoalSkeleton(currentSystemPrompt()) };
	}, (event) => ({ systemPrompt: withGoalSkeleton(event.systemPrompt ?? "") })))

	pi.on("agent_end", guarded(async (event: AgentEndEvent, ctx) => {
		if (lifecycle.isDrafting) return;
		const endedGoalId = runningGoalId;
		runningGoalId = null;

		const aborted = event.messages
			.filter(isAbortedAssistantMessage)
			.reduce(
				(sum, message) => ({
					tokens: sum.tokens + assistantTurnTokens(message),
					cost: sum.cost + assistantTurnCost(message),
				}),
				{ tokens: 0, cost: 0 },
			);
		if ((aborted.tokens > 0 || aborted.cost > 0) && endedGoalId && lifecycle.focused()?.id === endedGoalId) {
			accountProgress(ctx, { completedTurnTokens: aborted.tokens, completedTurnCost: aborted.cost });
		}
		// Spend pi recorded outside the transcript during this run (classifier,
		// compaction, subagent or auditor calls) belongs to the goal's cost too.
		if (endedGoalId && lifecycle.focused()?.id === endedGoalId) {
			const recorded = usageEntriesAccounting(branchEntriesAfter(ctx, usageScanFrom));
			if (recorded.tokens > 0 || recorded.cost > 0) {
				accountProgress(ctx, { completedTurnTokens: recorded.tokens, completedTurnCost: recorded.cost });
			}
		}

		continuationLoop.clearQueued();
		const readCtx: { goal: GoalRecord | null } = { goal: null };
		const reconciled = reconcileFocusedGoalFromDisk(ctx, { captureDiskGoal: readCtx });
		persistUsageIfChanged(ctx, readCtx);
		const endGoal = lifecycle.focused();
		if (!endGoal || endGoal.status !== "active" || !endGoal.autoContinue) return;
		if (endedGoalId && endGoal.id !== endedGoalId) return;
		if (!reconciled) return;
		if (hasAbortedAssistantMessage(event.messages) || ctx.signal?.aborted) {
			pauseActiveGoal(ctx);
			return;
		}
		if (maybePauseOnProviderError(ctx, event.messages)) return;
		updateUI(ctx);
		queueContinuation(ctx);
	}))

	pi.on("session_shutdown", guarded(async (_event: SessionShutdownEvent, ctx) => {
		accountProgress(ctx);
		clearContinuationTimer();
		consecutiveContinuationErrors.clear();
		goalUi.dispose();
		if (lifecycle.focused()) persist(ctx);
		lifecycle.handle({ tag: "dispose" });
	}))
}
