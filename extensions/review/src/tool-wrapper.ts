import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { coreBus } from "../../bus.js";
import { runReportTool, type ReportToolSuccess } from "./report-tool.js";

export function buildReportReply(result: ReportToolSuccess, delivered = true): string {
	const t = result.report.totals.bySeverity;
	const summary = `pi-review result: ${result.verdict} · ${t.blocker} blocker · ${t.major} major · ${t.minor} minor · ${t.nit} nit`;
	if (!delivered) {
		return [
			`Report persisted (runId ${result.runId}) but could not be posted to the chat: ${summary}`,
			"Output the FULL markdown below verbatim as your final chat message — every line unchanged, no summarizing, no reformatting, no extra commentary before or after.",
			"",
			result.markdown,
		].join("\n");
	}
	return [
		`Report delivered to the user (runId ${result.runId}): ${summary}`,
		"Reply with a one-line confirmation only — the report is already in the chat; do not repeat, summarize or reformat it. Answer follow-up questions from it.",
	].join("\n");
}

export function registerReviewReportTool(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "pi_review_report",
		label: "pi-review Report",
		description:
			"Finalize a pi-review run. Inputs: runId + the workflow return value from the `subagent({ workflow })` call. Loads the manifest, enforces the verdict in code, posts the report to the user and persists a session entry; the reply only confirms delivery.",
		parameters: Type.Object({
			runId: Type.String({ description: "Run id from the prepared manifest (e.g. 'xyz123-abc')." }),
			workflowReturn: Type.Any({
				description: "The workflow return value `{ reviewers, gate }` from the most recent subagent() call.",
			}),
			threshold: Type.Optional(Type.Integer({ minimum: 0, maximum: 10 })),
			verdictPolicy: Type.Optional(Type.Union([
				Type.Literal("strict"),
				Type.Literal("legacy"),
			])),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const result = runReportTool({
				runId: params.runId,
				workflowReturn: params.workflowReturn,
				threshold: params.threshold,
				verdictPolicy: params.verdictPolicy,
				cwd: ctx.cwd,
			});
			if (!result.ok) {
				return {
					content: [{ type: "text", text: `pi_review_report failed: ${result.error}` }],
					details: { error: result.error },
				};
			}
			try {
				coreBus().publish({ review: { status: "done", lastRunAt: Date.now() } });
			} catch {
			}
			try {
				pi.appendEntry("pi-review", {
					runId: result.runId,
					verdict: result.verdict,
					markdown: result.markdown,
					report: result.report,
					createdAt: Date.now(),
				});
			} catch {
			}
			let delivered = true;
			try {
				pi.sendMessage({ customType: "pi-review", content: result.markdown, display: true }, { triggerTurn: false });
			} catch {
				delivered = false;
			}
			return {
				content: [{ type: "text", text: buildReportReply(result, delivered) }],
				details: { runId: result.runId, verdict: result.verdict, report: result.report },
			};
		},
	});
}
