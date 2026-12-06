/**
 * pi-subagents contract: chatProgress must be "auto" | "off" | "live-card"
 * (anything else is rejected by schema validation); every reviewer child
 * declares `cwd` (target workspace) and `outputSchema` so pi-subagents
 * returns `result.structuredOutput`; "inherit" reviewer models are NOT
 * expanded into concrete model ids — the workflow script leaves `model:` off
 * so the orchestrator keeps the inheritance link.
 */
import {
	FALSE_POSITIVE_GUIDANCE,
	LEAN_BUDGETS,
	LEAN_GATE_AGENT,
	leanAgentName,
	toolBudgetForReviewer,
	type LeanBudgetSpec,
} from "./lean-agents.js";
import type { ReviewerSpec, ReviewTarget } from "./types.js";

export function buildWorkflowScript(input: {
	reviewers: ReviewerSpec[];
	gateModelWithThinking: string;
	gateThinking?: string;
	gateModel: string;
	budgets: LeanBudgetSpec;
	lite: boolean;
	gateEnabled?: boolean;
	threshold: number;
	verdictPolicy?: "strict" | "legacy";
	targetLabel: string;
	userContext?: string;
	workspacePath: string;
	manifestPath: string;
	diffPath: string;
}): string {
	const {
		reviewers,
		gateModelWithThinking,
		gateThinking,
		gateModel,
		budgets,
		lite,
		gateEnabled = true,
		threshold,
		verdictPolicy = "strict",
		targetLabel,
		userContext,
		workspacePath,
		manifestPath,
		diffPath,
	} = input;
	const gateOn = !lite && gateEnabled;

	const READ_ONLY_PREFIX =
		"READ-ONLY task — review only. Do not write any files. Do not edit files. Return findings only.";

	const lines: string[] = [];
	lines.push("");

	const baseTaskParts = [
		READ_ONLY_PREFIX,
		`Read ${JSON.stringify(diffPath)} as the change — the diff is the authoritative change record; workspace files are context only. When a workspace file disagrees with the diff, trust the diff and note the discrepancy in coverage.limitations.`,
		`Also read ${JSON.stringify(manifestPath)} for change-profile (docsOnly, file list, rule file paths). Do not re-fetch via gh/git.`,
		`Your cwd is the target workspace (${JSON.stringify(workspacePath)}). Run all read/grep/git from there.`,
		"Stay within budgets; finish with your Markdown report (Summary / Findings / Coverage) as your final message and stop.",
		"Do not read plan.md, progress.md, anything under .pi-subagents/ (artifacts and transcripts included), or node_modules.",
		"Prefer Read/Grep. If you use bash, only simple allowlisted commands (no &&/||/; compounds).",
	];
	lines.push("const baseTask = [");
	for (const part of baseTaskParts) {
		lines.push(`  ${JSON.stringify(part)},`);
	}
	lines.push(`].join(" ");`);
	lines.push(
		`const diffOnlyExtra = ${JSON.stringify(`If change-profile.docsOnly is true, return status: skipped with empty issues. Otherwise prefer diff-only; at most 3 extra file reads.`)};`,
	);
	if (userContext?.trim()) {
		lines.push(`const userTask = ${JSON.stringify(`User request: ${userContext.trim()}`)};`);
	}
	lines.push("");
	lines.push("const reviewers = await runs.all([");
	for (const r of reviewers) {
		const tbForId = toolBudgetForReviewer(r.id);
		const taskParts: string[] = ["baseTask"];
		if (r.id === "rulesheriff") {
			taskParts.push(
				`If change-profile.rulePaths is empty, return status: skipped with empty issues — do not invent rule violations.`,
			);
		}
		if (r.id === "history-context") {
			taskParts.push(
				`If change-profile.history.available is false, return status: skipped with empty issues. Take ≤5 paths from the file list and run ONE bash: git log -n 5 --oneline -- <file1> <file2> ...`,
			);
		}
		if (r.id === "code-comments") {
			taskParts.push(
				`If change-profile.docsOnly is true, return status: skipped with empty issues.`,
			);
		}
		if (r.id === "bugbot" || r.id === "security-review") {
			taskParts.push("diffOnlyExtra");
		}
		if (userContext?.trim()) {
			taskParts.push("userTask");
		}

		const modelClause =
			r.model && r.model !== "inherit"
				? `\n      model: ${JSON.stringify(r.model)},`
				: "";
		lines.push("    {");
		lines.push(`      key: ${JSON.stringify(r.id)},`);
		lines.push(`      agent: ${JSON.stringify(leanAgentName(r.id))},`);
		lines.push(`      task: [`);
		for (const part of taskParts) {
			lines.push(part === "baseTask" || part === "diffOnlyExtra" || part === "userTask"
				? `        ${part},`
				: `        ${JSON.stringify(part)},`);
		}
		lines.push(`      ].join(" "),`);
		lines.push(`      cwd: ${JSON.stringify(workspacePath)},`);
		if (r.thinking) {
			lines.push(`      thinking: ${JSON.stringify(r.thinking)},`);
		}
		lines.push(`      toolBudget: { soft: ${tbForId.soft}, hard: ${tbForId.hard} },`);
		lines.push(
			`      turnBudget: { maxTurns: ${budgets.turnBudget.maxTurns}, graceTurns: ${budgets.turnBudget.graceTurns} },${modelClause}`,
		);
		lines.push("    },");
	}
	lines.push("]);");
	lines.push("");

	// pi-subagents' workflowScript AST walker rejects nested async functions
	// ("Use top-level await, plain helper functions, or explicit Promise chains").
	if (gateOn) {
		const gateTaskParts = [
			READ_ONLY_PREFIX,
			`Synthesize reviewer findings for ${targetLabel}.`,
			`The full diff is at ${JSON.stringify(diffPath)} and your cwd is the target workspace — you CAN and SHOULD verify candidates yourself.`,
			`Threshold ${threshold}: drop candidates with finalConfidence < ${threshold}.`,
			`Inputs are the reviewers' Markdown reports (## Summary / ## Findings / ## Coverage sections, one per reviewer).`,
			`Re-score every candidate 1–10. For each blocker/major candidate, first try to verify it by reading the diff hunk and the touched file in the workspace; state what you checked in the disposition reason.`,
			`Never raise a candidate above 8 without your own verification evidence from the diff or workspace files.`,
			`If you cannot verify a blocker/major candidate (missing context, truncated diff), do NOT silently drop it: keep it at the reviewer's original confidence, prefix the reason with "unverified:", and let the human decide — the parent's report tool floors unverified blocker/major candidates at the threshold so they stay visible.`,
			`Every candidate must appear in dispositions with decision (kept | dropped | merged), originalConfidence, finalConfidence, sourceReviewers, reason.`,
			verdictPolicy === "legacy"
				? `Verdict (legacy): request_changes if any blocker OR >=3 majors; approve if no blocker/major; else comment.`
				: `Verdict (strict): request_changes if any surviving blocker or major; comment if only minor/nit; approve if no surviving issues.`,
			`The parent re-applies verdict in code; this is a recommendation.`,
			`Skip false positives: ${FALSE_POSITIVE_GUIDANCE}.`,
			`End your report with exactly one fenced json block containing { status, verdict, issues[], dispositions[], reason } — the parent machine-reads that block.`,
		];

		lines.push("const reviewerSections = reviewers.map((r) => {");
		lines.push("  const head = '## Reviewer: ' + r.key + (r.ok ? '' : ' (FAILED: ' + String(r.error || 'run failed').slice(0, 120) + ')');");
		lines.push("  return head + '\\n\\n' + String(r.output || '(no output)').slice(0, 6000);");
		lines.push("});");
		lines.push("const gateTask = [");
		for (const part of gateTaskParts) {
			lines.push(`  ${JSON.stringify(part)},`);
		}
		lines.push(`].join(" ") + '\\n\\n# Reviewer reports (Markdown)\\n\\n' + reviewerSections.join('\\n\\n---\\n\\n');`);
		// Proxy providers may report bare child model ids ("MiniMax-M2.7") that
		// fail pi-subagents' launch-candidate model verification
		// ("CPA/Minimax/MiniMax-M2.7:high"); the runtime rejects same-key
		// relaunches with different params.
		lines.push("let gateRun;");
		lines.push("try {");
		lines.push("  gateRun = await runs.run('gate', {");
		lines.push(`    agent: ${JSON.stringify(LEAN_GATE_AGENT)},`);
		lines.push("    task: gateTask,");
		lines.push(`    cwd: ${JSON.stringify(workspacePath)},`);
		lines.push(`    model: ${JSON.stringify(gateModelWithThinking)},`);
		lines.push(`    toolBudget: { soft: ${budgets.gateToolBudget.soft}, hard: ${budgets.gateToolBudget.hard} },`);
		lines.push(`    turnBudget: { maxTurns: ${budgets.gateTurnBudget.maxTurns}, graceTurns: ${budgets.gateTurnBudget.graceTurns} },`);
		lines.push("  });");
		lines.push("} catch (gateLaunchError) {");
		lines.push("  gateRun = await runs.run('gate-fallback', {");
		lines.push(`    agent: ${JSON.stringify(LEAN_GATE_AGENT)},`);
		lines.push("    task: gateTask,");
		lines.push(`    cwd: ${JSON.stringify(workspacePath)},`);
		if (gateThinking && gateThinking !== "off" && gateThinking !== "false") {
			lines.push(`    thinking: ${JSON.stringify(gateThinking)},`);
		}
		lines.push(`    toolBudget: { soft: ${budgets.gateToolBudget.soft}, hard: ${budgets.gateToolBudget.hard} },`);
		lines.push(`    turnBudget: { maxTurns: ${budgets.gateTurnBudget.maxTurns}, graceTurns: ${budgets.gateTurnBudget.graceTurns} },`);
		lines.push("  });");
		lines.push("}");
		lines.push("const gate = {");
		lines.push("  ok: gateRun.ok,");
		lines.push("  error: gateRun.error,");
		lines.push("  output: gateRun.output,");
		
		lines.push("};");
		lines.push("");
	}

	lines.push("return {");
	lines.push("  reviewers,");
	if (gateOn) {
		lines.push("  gate,");
	} else {
		lines.push("  gate: null,");
	}

	lines.push("  reviewersShaped: reviewers.map((r) => ({");
	lines.push("    key: r.key,");
	lines.push("    ok: r.ok,");
	lines.push("    error: r.error,");
	lines.push("    output: r.output,");
	lines.push("  })),");
	lines.push("};");
	return lines.join("\n");
}

export function buildWorkflowReturnShape() {
	return "{ reviewers, reviewersShaped, gate }";
}
