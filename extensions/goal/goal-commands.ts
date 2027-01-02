import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { GOAL_EVENT_ENTRY } from "./goal-record.ts";
import { notify as uiNotify } from "../ui/notify.ts";
import { oneLineSummary, truncateText } from "./goal-core.ts";
import { buildGoalListText, buildUnfocusedOpenGoalsSummary, goalSelectorLabel, otherOpenGoalCount } from "./goal-pool.ts";
import type { GoalEventDetails, GoalRecord } from "./goal-record.ts";
import { clearGoalCommandMessage, validateResumeGoal } from "./goal-policy.ts";
import { goalDraftingPrompt } from "./goal-draft.ts";
import { goalTweakDraftingPrompt } from "./prompts/goal-prompts.ts";
import { detailedSummary } from "./goal-summary.ts";
import type { GoalLifecycle } from "./goal-lifecycle.ts";
import { handleGoalSettings } from "./goal-settings.ts";
import { LOOP_MUTEX_MESSAGE } from "../../lib/session-exclusivity.ts";
import { registerCoreSection, registerCoreSubcommand, type CorePanelRegistry } from "../core-panel.ts";

export interface GoalCommandsDeps {
	lifecycle: GoalLifecycle;
	isLoopOccupying: () => boolean;
	reconcileFocusedGoalFromDisk: (ctx: ExtensionContext, opts?: { captureDiskGoal?: { goal: GoalRecord | null } }) => boolean;
	syncGoalPromptFromDisk: (ctx: ExtensionContext, readCtx?: { goal: GoalRecord | null }) => boolean;
	persist: (ctx?: ExtensionContext, readCtx?: { goal: GoalRecord | null }) => void;
	syncGoalTools: () => void;
	updateUI: (ctx: ExtensionContext) => void;
	openGoals: () => GoalRecord[];
	goalForDisplay: () => GoalRecord | null;
	clearContinuationState: () => void;
	clearActiveAccounting: () => void;
	armFocusedContinuation: (ctx: ExtensionContext) => void;
	queueContinuation: (ctx: ExtensionContext, force?: boolean) => void;
	pauseActiveGoal: (ctx: ExtensionContext, note?: string) => void;
	setPendingResumeNote: (note: string | null) => void;
	resetErrorStreak: (goalId: string) => void;
}

export interface GoalCommands {
	focusGoalCommand: (ctx: ExtensionContext) => Promise<void>;
	startGoalTweakDrafting: (hint: string, ctx: ExtensionContext) => Promise<void>;
}

export function createGoalCommands(pi: ExtensionAPI, deps: GoalCommandsDeps, corePanel?: CorePanelRegistry): GoalCommands {
	const {
		lifecycle,
		isLoopOccupying,
		reconcileFocusedGoalFromDisk,
		syncGoalPromptFromDisk,
		persist,
		syncGoalTools,
		updateUI,
		openGoals,
		goalForDisplay,
		clearContinuationState,
		clearActiveAccounting,
		armFocusedContinuation,
		queueContinuation,
		pauseActiveGoal,
		setPendingResumeNote,
		resetErrorStreak,
	} = deps;

async function startGoalTweakDrafting(hint: string, ctx: ExtensionContext): Promise<void> {
	reconcileFocusedGoalFromDisk(ctx);
	clearContinuationState();
	clearActiveAccounting();
	if (!lifecycle.focused()) {
		if (openGoals().length > 0) {
			const selected = await chooseOpenGoal(ctx, "Tweak which open goal?");
			if (!selected) return;
		} else {
			uiNotify(ctx, "No goal is set. Use /goals to discuss, or /goals-set to start immediately.", "warning");
			return;
		}
	}
	const currentGoal = lifecycle.focused();
	if (!currentGoal) return;
	if (currentGoal.status === "complete") {
		uiNotify(ctx, "Goal is complete. Use /goals to discuss a new one or /goals-set to start immediately.", "warning");
		return;
	}
	syncGoalPromptFromDisk(ctx);
	persist(ctx);
	const trimmed = hint.trim();
	const focused = lifecycle.focused();
	if (!focused) return;
	const label = "Goal tweak drafting";
	lifecycle.handle({ tag: "draft-start", kind: "tweak", goalId: focused.id });
	syncGoalTools();
	uiNotify(ctx, 
		`${label} started${trimmed ? `: ${truncateText(trimmed, 60)}` : ""}. The agent will interview you and then call apply_goal_tweak.`,
		"info",
	);
	const draftId = `tweak-${focused.id}-${Date.now().toString(36)}`;
	try {
		pi.sendMessage<GoalEventDetails>(
			{
				customType: GOAL_EVENT_ENTRY,
				content: goalTweakDraftingPrompt(focused, trimmed),
				display: false,
				details: {
					kind: "drafting",
					goalId: draftId,
					objective: trimmed,
					focus: "goal",
					timestamp: Date.now(),
				},
			},
			{ triggerTurn: true, deliverAs: ctx.isIdle() ? "followUp" : "steer" },
		);
	} catch (err) {
		lifecycle.handle({ tag: "draft-cancel", kind: "tweak" });
		syncGoalTools();
		uiNotify(ctx, `Could not start goal tweak: ${(err as Error).message}`, "error");
	}
}

function startGoalDrafting(topic: string, ctx: ExtensionContext): void {
	clearContinuationState();
	clearActiveAccounting();
	const trimmed = topic.trim();
	const label = "Goal intent discussion";
	const hint = "The agent will clarify, research, or grill assumptions as needed, then propose a draft for you to Confirm.";
	uiNotify(ctx, 
		`${label} started${trimmed ? `: ${truncateText(trimmed, 60)}` : ""}. ${hint}`,
		"info",
	);

	lifecycle.handle({ tag: "draft-start", kind: "goal", focus: "goal", topic: trimmed, startedAt: Date.now() });
	syncGoalTools();
	try {
		pi.sendMessage<GoalEventDetails>(
			{
				customType: GOAL_EVENT_ENTRY,
				content: goalDraftingPrompt(trimmed),
				display: true,
				details: {
					kind: "drafting",
					goalId: `draft-${Date.now().toString(36)}`,
					objective: trimmed || undefined,
					focus: "goal",
					timestamp: Date.now(),
				},
			},
			{ triggerTurn: true, deliverAs: ctx.isIdle() ? "followUp" : "steer" },
		);
	} catch (err) {
		lifecycle.handle({ tag: "draft-cancel", kind: "goal" });
		syncGoalTools();
		uiNotify(ctx, `Could not start ${label.toLowerCase()}: ${(err as Error).message}`, "error");
	}
}

async function chooseOpenGoal(ctx: ExtensionContext, title: string): Promise<GoalRecord | null> {
	reconcileFocusedGoalFromDisk(ctx);
	const chooseCurrent = lifecycle.focused();
	if (chooseCurrent && chooseCurrent.status !== "complete") return chooseCurrent;
	const open = openGoals();
	if (open.length === 0) return null;
	if (open.length === 1) {
		const only = open[0];
		if (!only) return null;
		lifecycle.focus(only.id, ctx, "selected");
		return lifecycle.focused();
	}
	if (!ctx.hasUI) {
		uiNotify(ctx, buildUnfocusedOpenGoalsSummary(open.length), "warning");
		return null;
	}
	const labels = open.map((item) => goalSelectorLabel(item, lifecycle.focusedId));
	const byLabel = new Map(labels.map((label, index) => [label, open[index]?.id]));
	const selected = await ctx.ui.select(title, labels);
	const selectedId = selected ? byLabel.get(selected) : undefined;
	if (!selectedId) {
		uiNotify(ctx, "Goal focus unchanged.", "info");
		return null;
	}
	lifecycle.focus(selectedId, ctx, "selected");
	return lifecycle.focused();
}

async function focusGoalCommand(ctx: ExtensionContext): Promise<void> {
	if (isLoopOccupying()) {
		uiNotify(ctx, LOOP_MUTEX_MESSAGE, "warning");
		return;
	}
	const open = openGoals();
	if (open.length === 0) {
		uiNotify(ctx, "No open goals. Use /goal <topic> to discuss one.", "warning");
		return;
	}
	if (open.length === 1) {
		const only = open[0];
		if (!only) return;
		lifecycle.focus(only.id, ctx, "selected");
		armFocusedContinuation(ctx);
		uiNotify(ctx, `Focused goal: ${oneLineSummary(only)}`, "info");
		return;
	}
	if (!ctx.hasUI) {
		uiNotify(ctx, buildGoalListText(lifecycle.pool, lifecycle.focusedId), "info");
		return;
	}
	const labels = open.map((item) => goalSelectorLabel(item, lifecycle.focusedId));
	const byLabel = new Map(labels.map((label, index) => [label, open[index]?.id]));
	const selected = await ctx.ui.select("Focus open goal", labels);
	const selectedId = selected ? byLabel.get(selected) : undefined;
	if (!selectedId) {
		uiNotify(ctx, "Goal focus unchanged.", "info");
		return;
	}
	lifecycle.focus(selectedId, ctx, "selected");
	armFocusedContinuation(ctx);
	uiNotify(ctx, `Focused goal: ${oneLineSummary(lifecycle.focused())}`, "info");
}

async function handleGoalCommandTopic(rawTopic: string, ctx: ExtensionContext, opts: { replace: boolean }): Promise<void> {
	const topic = rawTopic.trim();
	if (isLoopOccupying()) {
		uiNotify(ctx, LOOP_MUTEX_MESSAGE, "warning");
		return;
	}
	if (opts.replace) {
		const replacementTarget = await chooseOpenGoal(ctx, "Replace which open goal?");
		if (openGoals().length > 0 && !replacementTarget) return;
		lifecycle.retireForReplacement(ctx);
	}
	startGoalDrafting(topic, ctx);
}

async function showGoalStatus(ctx: ExtensionContext): Promise<void> {
	reconcileFocusedGoalFromDisk(ctx);
	if (lifecycle.focused()) syncGoalPromptFromDisk(ctx);
	const view = goalForDisplay() ?? lifecycle.focused();
	const otherCount = otherOpenGoalCount(lifecycle.pool, lifecycle.focusedId);
	const extra = view && otherCount > 0 ? `\nOther open goals: ${otherCount}` : "";
	const text = view ? `${detailedSummary(view)}${extra}` : openGoals().length > 0 ? buildUnfocusedOpenGoalsSummary(openGoals().length) : detailedSummary(null);
	uiNotify(ctx, text, "info");
	updateUI(ctx);
}

async function handleGoalPause(ctx: ExtensionContext, rawNote?: string): Promise<void> {
	reconcileFocusedGoalFromDisk(ctx);
	if (!lifecycle.focused()) {
		if (openGoals().length > 0) {
			const selected = await chooseOpenGoal(ctx, "Pause which open goal?");
			if (!selected) return;
		} else {
			uiNotify(ctx, "No goal is set.", "warning");
			return;
		}
	}
	const currentGoal = lifecycle.focused();
	if (!currentGoal) return;
	if (currentGoal.status === "complete") {
		uiNotify(ctx, "Goal is complete.", "warning");
		return;
	}
	if (currentGoal.status === "paused") {
		uiNotify(ctx, "Goal is already paused. Use /goal resume to continue.", "info");
		return;
	}
	pauseActiveGoal(ctx, rawNote);
}

async function handleGoalResume(ctx: ExtensionContext, rawNote?: string): Promise<void> {
	if (isLoopOccupying()) {
		uiNotify(ctx, LOOP_MUTEX_MESSAGE, "warning");
		return;
	}
	reconcileFocusedGoalFromDisk(ctx);
	if (!lifecycle.focused() && openGoals().length > 0) {
		const selected = await chooseOpenGoal(ctx, "Resume or focus open goal");
		if (!selected) return;
		if (selected.status === "active") {
			armFocusedContinuation(ctx);
			uiNotify(ctx, `Goal focused: ${oneLineSummary(selected)}`, "info");
			return;
		}
	}
	const resumeGate = validateResumeGoal(lifecycle.focused());
	if (!resumeGate.ok) {
		const level = resumeGate.message.includes("already running") ? "info" : "warning";
		uiNotify(ctx, resumeGate.message, level);
		return;
	}
	const resumeTarget = lifecycle.focused();
	if (!resumeTarget) throw new Error("Goal disappeared during resume validation.");
	resetErrorStreak(resumeTarget.id);
	lifecycle.resume(ctx);
	const note = rawNote?.trim() || null;
	setPendingResumeNote(note);
	uiNotify(ctx, note ? "Goal resumed (note attached to the next checkpoint)." : "Goal resumed.", "info");
	queueContinuation(ctx, true);
}
async function handleGoalClear(ctx: ExtensionContext, rawNote?: string): Promise<void> {
	if (lifecycle.isDrafting) {
		lifecycle.handle({ tag: "draft-cancel" });
		syncGoalTools();
		updateUI(ctx);
		uiNotify(ctx, clearGoalCommandMessage({ archived: false, wasDrafting: true }), "info");
		return;
	}
	reconcileFocusedGoalFromDisk(ctx);
	if (!lifecycle.focused() && openGoals().length > 0) {
		const selected = await chooseOpenGoal(ctx, "Clear which open goal?");
		if (!selected) return;
	}
	const report = lifecycle.terminate("clear", ctx, { note: rawNote });
	const didArchive = !!report.record;
	const wasDrafting = lifecycle.confirmationIntent !== null;
	lifecycle.handle({ tag: "draft-applied", kind: "goal" });
	syncGoalTools();
	const msg = clearGoalCommandMessage({ archived: didArchive, wasDrafting });
	uiNotify(ctx, msg, didArchive || wasDrafting ? "info" : "warning");
}

const GOAL_SUBCOMMANDS = ["pause", "resume", "clear"] as const;

pi.registerCommand("goal", {
	description:
		"Autonomous goal: bare = status; /goal <topic> discusses and drafts one; /goal pause|resume|clear [note] manages the focused goal",
	getArgumentCompletions: (prefix: string) => {
		const value = prefix.trim();
		return GOAL_SUBCOMMANDS.filter((t) => t.startsWith(value)).map((t) => ({ value: t, label: t }));
	},
	handler: async (rawArgs, ctx) => {
		const trimmed = rawArgs.trim();
		const [first] = trimmed.split(/\s+/);
		const rest = trimmed.slice(first?.length ?? 0).trim();
		const keyword = (first ?? "").toLowerCase();
		if (!trimmed) {
			await showGoalStatus(ctx);
			return;
		}
		if (keyword === "pause") {
			await handleGoalPause(ctx, rest || undefined);
			return;
		}
		if (keyword === "resume") {
			await handleGoalResume(ctx, rest || undefined);
			return;
		}
		if (keyword === "clear") {
			await handleGoalClear(ctx, rest || undefined);
			return;
		}
		await handleGoalCommandTopic(trimmed, ctx, { replace: false });
	},
});
if (corePanel) {
	registerCoreSubcommand(corePanel, "goal-settings", {
		description: "Open pi-goal settings, including auditor provider/model/thinking_level",
		handler: async (_args, ctx) => {
			await handleGoalSettings(ctx);
		},
	});
	registerCoreSection(corePanel, {
		id: "goal-settings",
		title: "Goal auditor settings",
		label: () => "Goal auditor settings",
		run: (ctx) => handleGoalSettings(ctx),
	});
}

return { focusGoalCommand, startGoalTweakDrafting };
}
