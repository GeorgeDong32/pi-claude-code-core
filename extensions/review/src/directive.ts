/**
 * pi-subagents contract: chatProgress must be "auto" | "off" | "live-card"
 * (anything else is rejected by schema validation); every reviewer child
 * declares `cwd` (target workspace) and `outputSchema` so pi-subagents
 * returns `result.structuredOutput`; "inherit" reviewer models are NOT
 * expanded into concrete model ids — the workflow script leaves `model:` off
 * so the orchestrator keeps the inheritance link.
 */
import { writeFileSync } from "node:fs";

import {
	FALSE_POSITIVE_GUIDANCE,
	resolveLeanBudgets,
	withThinkingSuffix,
	type LeanBudgetSpec,
} from "./lean-agents.js";
import type { ReviewerSpec, ReviewTarget } from "./types.js";
import { buildWorkflowScript } from "./workflow-script.js";

export const REVIEW_DIRECTIVE_MAX_CHARS = 2_000;
export const REVIEW_DIRECTIVE_CUSTOM_TYPE = "pi-review-directive";

export interface ReviewDirectiveInput {
	runId: string;
	target: ReviewTarget;
	reviewers: ReviewerSpec[];
	gateModel: string;
	gateThinking?: string;
	threshold: number;
	verdictPolicy?: "strict" | "legacy";
	lite: boolean;
	gateEnabled?: boolean;
	cwd: string;
	workspacePath: string;
	manifestPath: string;
	diffPath: string;
	workflowPath: string;
	budgets?: LeanBudgetSpec;
}

// The main agent only launches the prepared workflow file and hands the return
// value to pi_review_report through a codemode script; the script, the manifest
// and the diff never travel through the model (pi-subagents reads `workflow`
// paths itself).
export function buildReviewDirective(input: ReviewDirectiveInput): string {
	const { target, reviewers, gateModel, gateThinking, threshold, lite, workspacePath, manifestPath, diffPath, workflowPath } = input;
	const policy = input.verdictPolicy ?? "strict";
	const gateOn = !lite && input.gateEnabled !== false;
	const budgets = input.budgets ?? resolveLeanBudgets();
	const gateModelWithThinking = withThinkingSuffix(gateModel, gateThinking);
	const fan = lite
		? "It runs the single lite-reviewer, which returns a Markdown report ending in a fenced JSON block."
		: gateOn
			? `It fans out ${reviewers.length} lean reviewers in parallel (Markdown reports), then feeds them to the gate, which returns a Markdown synthesis ending in a fenced JSON verdict block.`
			: `It fans out ${reviewers.length} lean reviewers in parallel (gate disabled in config); each returns a Markdown report.`;

	const script = buildWorkflowScript({
		reviewers,
		gateModelWithThinking,
		gateThinking,
		gateModel,
		budgets,
		lite,
		gateEnabled: gateOn,
		threshold,
		verdictPolicy: policy,
		targetLabel: target.label,
		userContext: target.userContext,
		workspacePath,
		manifestPath,
		diffPath,
	});
	try {
		new Function(`return (async () => {\n${script}\n})`);
	} catch (err) {
		throw new Error(
			`pi-review: generated workflow script is not valid JavaScript — refusing to hand it to pi-subagents. This is a plugin bug; please report it. Underlying error: ${err instanceof Error ? err.message : String(err)}`,
		);
	}
	writeFileSync(workflowPath, script, "utf-8");

	return [
		"# Code review (token-lean)",
		"",
		...(target.userContext?.trim() ? [`**User request:** ${target.userContext.trim()}`, ""] : []),
		`Review the change (${target.label}). The plugin has already prepared the workspace, the diff and the run manifest (${manifestPath}) and written the review workflow to ${workflowPath}.`,
		`**Skip these false positives:** ${FALSE_POSITIVE_GUIDANCE}`,
		"",
		"1. Run the review with exactly one `subagent` call — never one call per reviewer, never a hand-edited script:",
		"",
		"```js",
		"subagent({",
		'  label: "Code review",',
		`  workflow: ${JSON.stringify(workflowPath)},`,
		"  async: false,",
		'  context: "fresh",',
		`  timeoutMs: ${budgets.timeoutMs},`,
		'  chatProgress: "auto",',
		"})",
		"```",
		"",
		fan,
		"",
		`2. Call \`tools.pi_review_report({ runId: "${input.runId}", workflowReturn })\` **exactly once** from a codemode script, with \`workflowReturn\` set to the workflow's return value passed through unchanged (paste it as the object literal). Never re-parse findings, never read \`.pi-subagents/\`, never re-write findings yourself. The tool enforces the verdict and posts the report to the user; your final message is a one-line confirmation, and follow-up answers come from that report.`,
		"",
		"If the `subagent` call fails before any reviewer starts, stop and tell the user — do not retry the workflow. Do not retry a completed review either; a re-run needs a new `/review`.",
	].join("\n");
}
