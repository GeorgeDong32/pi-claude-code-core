import { strict as assert } from "node:assert";
import { describe, test } from "node:test";

import { buildReportReply } from "../src/tool-wrapper.js";
import type { ReportToolSuccess } from "../src/report-tool.js";

function fakeSuccess(markdown: string): ReportToolSuccess {
	return {
		ok: true,
		runId: "run-test",
		verdict: "comment",
		markdown,
		report: {
			totals: { bySeverity: { blocker: 0, major: 1, minor: 2, nit: 3 } },
		},
	} as unknown as ReportToolSuccess;
}

describe("buildReportReply (the tool posts the report; the model only confirms)", () => {
	test("does not hand the markdown back for verbatim echoing", () => {
		const md = "## pi-review — PR #1\n\n**Verdict: COMMENT**\n\nbody line";
		const reply = buildReportReply(fakeSuccess(md));
		assert.ok(!reply.includes("body line"), "the report must not travel back through the model");
		assert.doesNotMatch(reply, /verbatim as your final chat message/i);
	});

	test("includes the delivery line with severity counts and the runId", () => {
		const reply = buildReportReply(fakeSuccess("x"));
		assert.ok(reply.includes("Report delivered to the user (runId run-test): pi-review result: comment · 0 blocker · 1 major · 2 minor · 3 nit"));
	});

	test("asks for a one-line confirmation only", () => {
		const reply = buildReportReply(fakeSuccess("x"));
		assert.match(reply, /one-line confirmation/);
		assert.match(reply, /do not repeat, summarize or reformat/);
	});
});

describe("buildReportReply when the chat post fails (W-PR2.5)", () => {
	test("falls back to handing the markdown to the model with the verbatim instruction", () => {
		const md = "## pi-review — PR #1\n\n**Verdict: COMMENT**\n\nbody line";
		const reply = buildReportReply(fakeSuccess(md), false);
		assert.ok(reply.includes(md), "the report must still reach the user through the model");
		assert.match(reply, /could not be posted/);
		assert.match(reply, /verbatim as your final chat message/);
	});
});

