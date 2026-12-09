export type GoalDraftingFocus = "goal";

export interface GoalConfirmationIntentLike {
	focus: GoalDraftingFocus;
	originalTopic: string;
	startedAt?: number;
}

export interface DraftProposalInput {
	intent: GoalConfirmationIntentLike | null;
	hasUnfinishedGoal: boolean;
	objective: string;
}

export type DraftProposalValidation =
	| { ok: true; objective: string }
	| { ok: false; message: string; clearDrafting?: boolean };

export function promptSafeObjective(objective: string): string {
	return objective.replace(/<\/?untrusted_objective>/gi, (tag) => tag.replace(/</g, "&lt;").replace(/>/g, "&gt;"));
}

export function buildDraftConfirmationText(args: {
	originalTopic: string;
	objective: string;
	autoContinue: boolean;
}): string {
	const lines: string[] = [];
	lines.push("Goal draft ready for confirmation.");
	lines.push("");
	lines.push("Draft details:");
	lines.push(`Auto-continue: ${args.autoContinue ? "yes" : "no"}`);
	lines.push("");
	lines.push("Original topic:");
	lines.push("");
	lines.push(args.originalTopic.trim());
	lines.push("");
	lines.push("Proposed goal:");
	lines.push("");
	lines.push(args.objective);
	return lines.join("\n");
}

export function validateGoalDraftProposal(input: DraftProposalInput): DraftProposalValidation {
	if (input.intent === null) {
		return {
			ok: false,
			message: "propose_goal_draft REJECTED: no /goals intent discussion is in progress. Tell the user to invoke /goals <topic> first, or use /goals-set <objective> for immediate creation.",
		};
	}

	const objective = input.objective.trim();
	if (!objective) {
		return { ok: false, message: "propose_goal_draft REJECTED: objective is empty." };
	}

	return { ok: true, objective };
}

export function goalDraftingPrompt(topic: string): string {
	const safeTopic = promptSafeObjective(topic.trim() || "(no topic provided — ask the user what they want to accomplish)");
	const header = "[GOAL CONFIRMATION focus=goal]\nThe user invoked goal intent discussion (/goals). Help turn their request into a confirmed goal contract. Do NOT start substantive work yet.";

	const commonProtocol = [
		"Confirmation protocol:",
		"- Treat this as a lightweight conversation with the user, not a separate long-running runtime phase.",
		"- If the topic is vague, ask one focused question with a recommended default. For structured answers call tools.goal_question or tools.goal_questionnaire from a codemode script (1-3 focused questions in one batch; `recommended` marks the best default), but plain conversation is acceptable.",
		"- Targeted read-only research is allowed when it helps define a better goal contract; do not start implementation before confirmation.",
		"- If the topic is already concrete, call the `propose_goal_draft` tool directly — as a normal tool call, NOT inside a codemode script.",
		"- The goal contract should make the objective, success criteria, boundaries, constraints, and blocker rule explicit.",
		"- Keep grilling assumptions until the objective, success criteria, boundaries, constraints, and blocker rule are clear enough to confirm.",
		"- propose_goal_draft (a direct tool call) opens the user's Confirm / Continue Chatting dialog. Confirm creates and focuses the goal; Continue Chatting means keep clarifying.",
		"- create_goal is not a shortcut. Direct create_goal calls are rejected so the user keeps explicit say in goal creation.",
	];

	const goalFocusItems = [
		"For /goals, propose a normal goal in this shape when ready:",
		"=== Goal ===",
		"Objective: <one-sentence outcome>",
		"Success criteria: <observable evidence the goal is done>",
		"Boundaries: <in scope / out of scope>",
		"Constraints: <hard rules>",
		"If blocked: <default = stop and ask the user>",
		"Call propose_goal_draft with autoContinue=true unless the user asked otherwise.",
	];

	return [
		header,
		"",
		"Topic the user provided:",
		"<goal_topic>",
		safeTopic,
		"</goal_topic>",
		"",
		...commonProtocol,
		"",
		...goalFocusItems,
	].join("\n");
}
