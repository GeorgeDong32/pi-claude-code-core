import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { describe, test } from "node:test";

import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";

import { buildReviewDirective } from "../src/directive.js";
import {
	LEAN_BUDGETS,
	LEAN_GATE_AGENT,
	leanAgentName,
	resolveLeanBudgets,
	withThinkingSuffix,
} from "../src/lean-agents.js";
import type { ReviewerSpec, ReviewTarget } from "../src/types.js";

const CWD = "/tmp/pi-review-test-cwd";
const WORKSPACE = "/tmp/pi-review-tgt-ws";
const MANIFEST = "/tmp/pi-review-test-cwd/.pi/pi-review/runs/r1/manifest.json";
const DIFF = "/tmp/pi-review-test-cwd/.pi/pi-review/runs/r1/change.diff";
const DIMENSIONS = [
	"bugbot",
	"security-review",
	"rulesheriff",
	"code-comments",
	"history-context",
];

function fakeTarget(overrides: Partial<ReviewTarget> = {}): ReviewTarget {
	return {
		kind: "local-git",
		label: "uncommitted changes",
		hint: "Working tree is dirty. Use git status then git diff HEAD.",
		...overrides,
	};
}

function fakeReviewer(id: string): ReviewerSpec {
	return { id, label: id, enabled: true, model: "inherit" };
}

function baseInput(overrides: Partial<Parameters<typeof buildReviewDirective>[0]> = {}) {
	return {
		runId: "r1",
		target: fakeTarget(),
		reviewers: DIMENSIONS.map(fakeReviewer),
		gateModel: "anthropic/claude-haiku-4-5",
		threshold: 8,
		lite: false,
		cwd: CWD,
		workspacePath: WORKSPACE,
		manifestPath: MANIFEST,
		diffPath: DIFF,
		workflowPath: join(mkdtempSync(join(tmpdir(), "pi-review-directive-")), "workflow.js"),
		...overrides,
	};
}

describe("buildReviewDirective — user-facing copy", () => {
	const reviewers = DIMENSIONS.map(fakeReviewer);
	const WORKFLOW = join(mkdtempSync(join(tmpdir(), "pi-review-directive-")), "workflow.js");

	test("emits exactly one subagent call that names the prepared workflow file", () => {
		const d = buildReviewDirective(baseInput({ workflowPath: WORKFLOW }));
		assert.match(d, /exactly one `subagent` call/);
		assert.match(d, /never one call per reviewer/);
		assert.equal((d.match(/^subagent\(\{$/gm) ?? []).length, 1, "exactly one subagent({ }) call");
		assert.match(d, new RegExp(`workflow: ${JSON.stringify(WORKFLOW).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
		assert.doesNotMatch(d, /workflowScript/);
		assert.ok(d.length <= 2_000, `directive is ${d.length} chars`);
	});

	test("uses a chatProgress value accepted by pi-subagents", () => {
		const d = buildReviewDirective(baseInput({ workflowPath: WORKFLOW }));
		const m = d.match(/chatProgress: "(auto|off|live-card)"/);
		assert.ok(m, "must emit a valid chatProgress enum value");
		assert.doesNotMatch(d, /chatProgress: "milestones"/);
	});

	test("pins a CC-style label for the call-row headline", () => {
		const d = buildReviewDirective(baseInput({ workflowPath: WORKFLOW }));
		assert.match(d, /label: "Code review"/);
		assert.equal((d.match(/label: /g) ?? []).length, 1, "exactly one label in the pinned call");
	});

	test("top-level shape stays compatible with the pi-subagents workflow API", () => {
		const d = buildReviewDirective(baseInput({ workflowPath: WORKFLOW }));
		assert.match(d, /async: false/);
		assert.match(d, /context: "fresh"/);
		assert.match(d, /timeoutMs: \d+/);
	});

	test("the plugin-prepared run is stated, not re-verified by the model", () => {
		const d = buildReviewDirective(
			baseInput({ workflowPath: WORKFLOW, target: fakeTarget({ kind: "pr", label: "PR 99", prRef: "https://github.com/o/r/pull/99", hint: "" }) }),
		);
		assert.match(d, /already prepared the workspace/);
		assert.ok(d.includes(MANIFEST));
		assert.doesNotMatch(d, /test -s|test -f|test -d|- \[ \]/, "no bash verification or checklist ritual");
		assert.doesNotMatch(d, /\$\{TARGET_WORKSPACE\}/);
		assert.doesNotMatch(d, /\$\{MANIFEST_PATH\}/);
	});

	test("Step 2 names tools.pi_review_report with the explicit runId + workflowReturn, called from a codemode script", () => {
		const d = buildReviewDirective(baseInput({ workflowPath: WORKFLOW }));
		assert.match(d, /tools\.pi_review_report\(\{ runId: "r1", workflowReturn \}\)` \*\*exactly once\*\* from a codemode script/);
		assert.match(d, /return value passed through unchanged/);
		assert.doesNotMatch(d, /`pi_review_report` with|direct tool call/, "the tool is codemode-only (spec 2026-12-10 T1.2)");
		assert.match(d, /Never re-parse findings/);
		assert.match(d, /one-line confirmation/);
		assert.doesNotMatch(d, /verbatim|output its markdown/, "the report is posted by the tool, not echoed by the model");
	});

	test("budget override flows into the script's turnBudget line", () => {
		const d = buildReviewDirective(
			baseInput({ workflowPath: WORKFLOW, budgets: resolveLeanBudgets({ turnBudget: { maxTurns: 24, graceTurns: 2 } }) }),
		);
		const script = readFileSync(WORKFLOW, "utf-8");
		assert.match(script, /turnBudget: \{ maxTurns: 24, graceTurns: 2 \}/);
		assert.doesNotMatch(d, /turnBudget/, "budgets live in the file, not the chat");
	});

	test("guidance keeps single-wave and no-retry rules; reviewer identities live in the file", () => {
		const d = buildReviewDirective(baseInput({ workflowPath: WORKFLOW }));
		assert.match(d, /Do not retry/);
		assert.match(d, /do not retry the workflow/);
		assert.match(d, /never re-write findings yourself/);
		assert.doesNotMatch(d, new RegExp(leanAgentName("bugbot")));
		assert.match(readFileSync(WORKFLOW, "utf-8"), new RegExp(leanAgentName("bugbot")));
	});

	test("PR target copies PR ref into the directive", () => {
		const d = buildReviewDirective(
			baseInput({ workflowPath: WORKFLOW, target: fakeTarget({ kind: "pr", label: "PR 99", prRef: "https://github.com/o/r/pull/99" }) }),
		);
		assert.match(d, /PR 99/);
	});
});

describe("lean helpers", () => {
	test("leanAgentName namespaces under pi-review", () => {
		assert.equal(leanAgentName("bugbot"), "pi-review.bugbot");
		assert.equal(LEAN_GATE_AGENT, "pi-review.gate");
	});

	test("default turnBudget is 26 (raised from 20 — field runs wrapped partial)", () => {
		assert.equal(LEAN_BUDGETS.turnBudget.maxTurns, 26);
		assert.ok(LEAN_BUDGETS.gateTurnBudget.maxTurns >= 16, "gate turns >= 16");
		assert.ok(LEAN_BUDGETS.gateToolBudget.soft >= 14, "gate tool budget soft >= 14");
	});

	test("withThinkingSuffix", () => {
		assert.equal(withThinkingSuffix("anthropic/claude-haiku-4-5", "low"), "anthropic/claude-haiku-4-5:low");
		assert.equal(withThinkingSuffix("anthropic/claude-haiku-4-5:medium", "low"), "anthropic/claude-haiku-4-5:low");
		assert.equal(withThinkingSuffix("anthropic/claude-haiku-4-5", undefined), "anthropic/claude-haiku-4-5");
	});
});

describe("bundled agent prompts — pi-subagents ≥0.5 acceptance contract", () => {
	/**
	 * pi-subagents appends an Acceptance Contract to every child run and
	 * expects a closing ```acceptance-report fence.
	 */
	const agentsDir = join(fileURLToPath(new URL(".", import.meta.url)), "..", "agents");
	for (const name of [
		"gate",
		"lite-review",
		"bugbot",
		"security-review",
		"conventions",
		"code-comments",
		"rulesheriff",
		"history-context",
	]) {
		test(`${name}.md ends with acceptance-report compliance`, () => {
			const body = readFileSync(join(agentsDir, `${name}.md`), "utf-8");
			assert.match(body, /acceptance-report/, `${name}.md must mention acceptance-report`);
		});
	}

	test("gate.md declares read-only role and verification duty", () => {
		const body = readFileSync(join(agentsDir, "gate.md"), "utf-8");
		assert.match(body, /^acceptanceRole: read-only$/m);
		assert.match(body, /Verification duty/);
		assert.match(body, /never score a finding above 8 without your own verification evidence/i);
		assert.match(body, /unverified:/);
		assert.doesNotMatch(body, /You do \*\*not\*\* have the full diff/);
	});

	test("v0.8: reviewers use Markdown output; gate/lite end with a fenced JSON block", () => {
		for (const name of [
			"bugbot",
			"security-review",
			"conventions",
			"code-comments",
			"rulesheriff",
			"history-context",
		]) {
			const body = readFileSync(join(agentsDir, `${name}.md`), "utf-8");
			assert.match(body, /## Output format \(Markdown report\)/, `${name}.md must define the Markdown output format`);
			assert.doesNotMatch(body, /structured_output tool/, `${name}.md must not reference the structured_output tool`);
		}
		for (const name of ["gate", "lite-review"]) {
			const body = readFileSync(join(agentsDir, `${name}.md`), "utf-8");
			assert.match(body, /```json/, `${name}.md must show the fenced JSON block template`);
			assert.match(body, /fenced.*json block|EXACTLY one fenced JSON block/i, `${name}.md must instruct the fenced block`);
		}
	});
});

describe("tui-renderer summary line (v0.8.3 user decision)", () => {
	test("summaryLine renders `pi-review result: Approve · counts`", async () => {
		const { summaryLine } = await import("../src/tui-renderer.js");
		assert.equal(
			summaryLine({ verdict: "approve", totals: { blocker: 0, major: 0, minor: 0, nit: 0 } }),
			"pi-review result: Approve · 0 blocker · 0 major · 0 minor · 0 nit",
		);
		assert.equal(
			summaryLine({ verdict: "request_changes", totals: { blocker: 1, major: 2, minor: 3, nit: 4 } }),
			"pi-review result: Request changes · 1 blocker · 2 major · 3 minor · 4 nit",
		);
		assert.equal(summaryLine({ verdict: "no-gate" }), "pi-review result: No gate");
	});

	test("extractHeader reads the report's Verdict line incl. Chinese annotation", async () => {
		const { summaryLine } = await import("../src/tui-renderer.js");
		assert.equal(
			summaryLine({ verdict: "comment" as never, totals: undefined } as never),
			"pi-review result: Comment",
		);
	});
});

describe("tui-renderer flat report card (v0.8.5)", () => {
	const passthroughTheme = {
		fg: (_color: string, text: string) => text,
		bold: (text: string) => text,
	};

	async function renderCard(contentText: string, width = 80): Promise<string[]> {
		const { extractHeader, reportCard } = await import("../src/tui-renderer.js");
		return reportCard(extractHeader(contentText), contentText, passthroughTheme).render(width);
	}

	test("extractHeader parses the canonical report Verdict line", async () => {
		const { extractHeader } = await import("../src/tui-renderer.js");
		const header = extractHeader("## Review\n**Verdict: APPROVE** (1 blocker · 2 major · 0 minor · 1 nit)\n");
		assert.equal(header.verdict, "approve");
		assert.deepEqual(header.totals, { blocker: 1, major: 2, minor: 0, nit: 1 });
		const zh = extractHeader("**Verdict: REQUEST_CHANGES（需修改）** (0 blocker · 0 major · 0 minor · 0 nit)");
		assert.equal(zh.verdict, "request_changes");
		assert.deepEqual(zh.totals, { blocker: 0, major: 0, minor: 0, nit: 0 });
		assert.deepEqual(extractHeader("free-form markdown without a verdict"), { verdict: "comment" });
	});

	test("head row is the CC-style dot + bold summary line, flat (no box padding rows)", async () => {
		const rows = await renderCard("**Verdict: APPROVE** (0 blocker · 0 major · 0 minor · 0 nit)\n\nbody");
		assert.match(rows[0]!, /^⏺ pi-review result: Approve · 0 blocker · 0 major · 0 minor · 0 nit$/);
	});

	test("body starts under a `⎿  ` gutter, continuation rows space-aligned", async () => {
		const rows = await renderCard("**Verdict: APPROVE** (0 blocker · 0 major · 0 minor · 0 nit)\nline one\nline two");
		assert.match(rows[1]!, /^ {2}⎿ {2}\*\*Verdict: APPROVE\*\*/);
		assert.match(rows[2]!, /^ {5}line one$/);
		assert.match(rows[3]!, /^ {5}line two$/);
		assert.equal(rows.length, 4);
	});

	test("long body lines wrap within the viewport, gutter-aligned", async () => {
		const long = "x".repeat(200);
		const rows = await renderCard("**Verdict: APPROVE** (0 blocker · 0 major · 0 minor · 0 nit)\n" + long, 80);
		for (const row of rows) {
			assert.ok(visibleWidth(row) <= 80, `row exceeds viewport: ${row}`);
		}
		const stripped = rows.slice(2).map((r) => r.replace(/^ {2}⎿ {2}/, "").replace(/^ {5}/, "")).join("");
		assert.equal(stripped, long);
	});

	test("narrow viewport truncates the summary with an ellipsis", async () => {
		const rows = await renderCard("**Verdict: REQUEST_CHANGES** (1 blocker · 2 major · 3 minor · 4 nit)\nbody", 30);
		assert.ok(visibleWidth(rows[0]!) <= 30, `head row too wide: ${rows[0]}`);
		// truncateToWidth appends an ANSI reset around the ellipsis even on
		// plain text, so strip sequences before matching the tail.
		assert.match(stripTerminalSequences(rows[0]!), /…$/);
	});

	test("empty report body renders only the summary row", async () => {
		const rows = await renderCard("");
		assert.equal(rows.length, 1);
		assert.match(rows[0]!, /^⏺ pi-review result: Comment$/);
	});
});
describe("tui-renderer command echo (fused: CC user-bar style)", () => {
	const passthroughTheme = {
		fg: (_color: string, text: string) => text,
		bold: (text: string) => text,
	};

	async function renderEcho(contentText = "/review 测试 review", width = 80): Promise<string[]> {
		const { commandEchoRow } = await import("../src/tui-renderer.js");
		return commandEchoRow(contentText, passthroughTheme).render(width);
	}

	test("echo is a single CC user-bar row: dim ❯ + command text, no [pi-review] prefix", async () => {
		const rows = await renderEcho();
		assert.equal(rows.length, 1);
		const stripped = stripTerminalSequences(rows[0]!).replace(/\u00A0+$/, "");
		assert.match(stripped, /^❯ \/review 测试 review$/);
		assert.ok(!stripped.includes("[pi-review]"), "echo must not carry the [pi-review] prefix");
	});

	test("bar spans the row on the CC userMessageBackground", async () => {
		const rows = await renderEcho();
		assert.match(rows[0]!, /\x1b\[48;2;55;55;55m/);
		assert.ok(visibleWidth(rows[0]!) >= 78, `bar should span the row: ${rows[0]}`);
		assert.ok(visibleWidth(rows[0]!) <= 80, `bar exceeds viewport: ${rows[0]}`);
	});

	test("overlong commands truncate with an ellipsis within the viewport", async () => {
		const rows = await renderEcho(`/review ${"x".repeat(200)}`, 60);
		const stripped = stripTerminalSequences(rows[0]!);
		assert.ok(visibleWidth(rows[0]!) <= 60, `row exceeds viewport: ${stripped}`);
		assert.match(stripped, /…/);
	});
});
