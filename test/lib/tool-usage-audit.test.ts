import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	collectToolUsage,
	formatToolUsageReport,
	loadCoreToolDefinitions,
	parseArgs,
	schemaOf,
} from "../../scripts/tool-usage-audit.mjs";
import { PI_BUILTIN_TOOLS } from "../../scripts/tool-usage-audit.mjs";
import { clearCoreGlobals, restoreCoreGlobals, snapshotCoreGlobals } from "../contracts/fake-host.ts";

const NOW = Date.UTC(2026, 11, 9, 12);
const DAY = 86_400_000;
const SECRETS = ["SECRET-CWD", "SECRET-USER-TEXT", "SECRET-ARG", "SECRET-ARG-PATH", "SECRET-QUERY", "SECRET-BROKEN", "sess-alpha", "sess-beta", "sess-old"];

type Block = Record<string, unknown>;
let entrySeq = 0;
const entry = (timestamp: number, message: Record<string, unknown>) => ({ type: "message", id: `e-${entrySeq++}`, timestamp: new Date(timestamp).toISOString(), message });
const assistant = (timestamp: number, ...toolCalls: Array<{ name: string; args: Block }>) =>
	entry(timestamp, { role: "assistant", content: [{ type: "thinking", thinking: "SECRET-THINKING" }, ...toolCalls.map((c, i) => ({ type: "toolCall", id: `${c.name}-${i}-${timestamp}`, name: c.name, arguments: c.args }))] });
const toolResult = (timestamp: number, toolCallId: string, toolName: string, isError = false) =>
	entry(timestamp, { role: "toolResult", toolCallId, toolName, isError, content: [{ type: "text", text: "SECRET-RESULT-TEXT" }] });
const header = (id: string, timestamp: number) => ({ type: "session", id, cwd: "/home/SECRET-CWD/project", version: 3, timestamp: new Date(timestamp).toISOString() });

function sessionAlpha() {
	const t = NOW - 1 * DAY;
	const bash1 = `bash-0-${t}`;
	const edit1 = `edit-1-${t}`;
	const bash2 = `bash-0-${t + 1000}`;
	return [
		JSON.stringify(header("sess-alpha", t)),
		JSON.stringify(entry(t, { role: "user", content: "SECRET-USER-TEXT" })),
		JSON.stringify(assistant(t, { name: "bash", args: { command: "echo SECRET-ARG", timeout: 30 } }, { name: "edit", args: { path: "/tmp/SECRET-ARG-PATH" } })),
		JSON.stringify(toolResult(t, bash1, "bash")),
		JSON.stringify(toolResult(t, edit1, "edit", true)),
		JSON.stringify(assistant(t + 1000, { name: "bash", args: { command: "ls" } })),
		JSON.stringify(toolResult(t + 1000, bash2, "bash")),
		JSON.stringify(assistant(t + 2000, { name: "read", args: { path: "/etc/hosts" } })),
		"{SECRET-BROKEN",
	].join("\n");
}

function sessionBeta() {
	const t = NOW - 2 * DAY;
	return [
		JSON.stringify(header("sess-beta", t)),
		JSON.stringify(assistant(t, { name: "bash", args: { command: "x", background: true, waitFor: "listening" } })),
		JSON.stringify(toolResult(t, `bash-0-${t}`, "bash")),
		JSON.stringify(assistant(t + 1000, { name: "mcp_exa__search", args: { query: "SECRET-QUERY" } })),
		JSON.stringify(toolResult(t + 1000, `mcp_exa__search-0-${t + 1000}`, "mcp_exa__search", true)),
	].join("\n");
}

function sessionOld() {
	const t = NOW - 200 * DAY;
	return [
		JSON.stringify(header("sess-old", t)),
		JSON.stringify(assistant(t, { name: "bash", args: { command: "pwd" } })),
		JSON.stringify(toolResult(t, `bash-0-${t}`, "bash")),
	].join("\n");
}

function fixture() {
	const dir = mkdtempSync(join(tmpdir(), "tool-usage-"));
	mkdirSync(join(dir, "project-a"));
	mkdirSync(join(dir, "project-b"));
	const alpha = sessionAlpha();
	writeFileSync(join(dir, "project-a", "a1.jsonl"), alpha);
	writeFileSync(join(dir, "project-a", "a1-copy.jsonl"), alpha);
	writeFileSync(join(dir, "project-a", "notes.txt"), "not a session");
	writeFileSync(join(dir, "project-b", "b.jsonl"), sessionBeta());
	writeFileSync(join(dir, "project-b", "old.jsonl"), sessionOld());
	return dir;
}

type CoreDef = { name: string; source: string; exposure: "override" | "declared" | "codemode"; activeAtFactory: boolean; schemaChars: number; estTokens: number };
const coreTools: CoreDef[] = [
	{ name: "bash", source: "core-override", exposure: "override", activeAtFactory: true, schemaChars: 400, estTokens: 100 },
	{ name: "pi_review_report", source: "core-declared", exposure: "declared", activeAtFactory: true, schemaChars: 1_200, estTokens: 300 },
	{ name: "update_goal", source: "core-codemode", exposure: "codemode", activeAtFactory: false, schemaChars: 800, estTokens: 200 },
	{ name: "create_goal", source: "core-declared", exposure: "declared", activeAtFactory: false, schemaChars: 2_000, estTokens: 500 },
];

describe("tool usage audit (spec: historical tool usage & schema overhead)", () => {
	let dir: string;
	afterEach(() => {
		rmSync(dir, { recursive: true, force: true });
	});

	it("counts calls, session coverage, error rates and optional-parameter hits; dedups synced copies; skips broken lines", async () => {
		dir = fixture();
		const report = await collectToolUsage([dir], { now: NOW, coreTools });
		expect(report.corpus).toMatchObject({
			filesScanned: 4,
			filesAfterDedup: 3,
			sessionsAnalyzed: 3,
			sessionsOutsideWindow: 0,
			totalAssistantTurns: 6,
			totalToolCalls: 7,
			malformedLines: 1,
			dedup: { enabled: true, exactDuplicatesCollapsed: 1 },
		});
		expect(report.corpus.dateRange).toEqual({ min: new Date(NOW - 200 * DAY).toISOString().slice(0, 10), max: new Date(NOW - 1 * DAY).toISOString().slice(0, 10) });
		const other: Record<string, { calls: number; sessions: number; sessionCoverage: number; lastUsedDaysAgo: number | null; errorRate: number }> = Object.fromEntries(
			[...report.coreTools, ...report.otherTools].map((t) => [t.name, t]),
		);
		expect(other.bash).toMatchObject({ calls: 4, sessions: 3, sessionCoverage: 1, lastUsedDaysAgo: 0, errorRate: 0 });
		expect(other.edit).toMatchObject({ calls: 1, sessions: 1, sessionCoverage: round3(1 / 3), lastUsedDaysAgo: 1, errorRate: 1 });
		expect(other.read).toMatchObject({ calls: 1, sessions: 1 });
		expect(other.mcp_exa__search).toMatchObject({ calls: 1, sessions: 1, errorRate: 1 });
		const parameters = report.parameters as Record<string, { calls: number; keys: Record<string, { hits: number; rate: number | null }> }>;
		expect(parameters.bash).toEqual({
			calls: 4,
			keys: {
				timeout: { hits: 1, rate: 0.25 },
				waitFor: { hits: 1, rate: 0.25 },
				background: { hits: 1, rate: 0.25 },
				description: { hits: 0, rate: 0 },
			},
		});
		expect(parameters.edit.keys.then_run).toEqual({ hits: 0, rate: 0 });
		expect(parameters.obs_recall).toMatchObject({ calls: 0, keys: { id: { hits: 0, rate: null } } });
	});

	it("--days keeps only sessions whose latest event is inside the window", async () => {
		dir = fixture();
		const report = await collectToolUsage([dir], { now: NOW, days: 60, coreTools });
		expect(report.windowDays).toBe(60);
		expect(report.corpus).toMatchObject({ sessionsAnalyzed: 2, sessionsOutsideWindow: 1, totalToolCalls: 6 });
		expect(report.coreTools.find((t) => t.name === "bash")).toMatchObject({ calls: 3, sessions: 2 });
		const noDedup = await collectToolUsage([dir], { now: NOW, days: 60, dedup: false, coreTools });
		expect(noDedup.corpus).toMatchObject({ filesAfterDedup: 4, sessionsAnalyzed: 3, sessionsOutsideWindow: 1 });
	});

	it("lists registered core tools with zero calls and prices their idle schema per unused assistant turn", async () => {
		dir = fixture();
		const report = await collectToolUsage([dir], { now: NOW, coreTools });
		expect(report.coreTools.map((t) => t.name)).toEqual(["pi_review_report", "bash", "create_goal", "update_goal"]);
		const review = report.coreTools[0]!;
		expect(review).toMatchObject({ calls: 0, sessions: 0, sessionCoverage: 0, lastUsedDaysAgo: null, errorRate: 0, estTokens: 300, idleTurnTokens: 300 * 6 });
		expect(report.coreTools.find((t) => t.name === "bash")).toMatchObject({ calls: 4, idleTurnTokens: 0 });
		expect(report.coreTools.find((t) => t.name === "update_goal")).toMatchObject({ exposure: "codemode", idleTurnTokens: 0 });
		expect(report.coreTools.find((t) => t.name === "create_goal")).toMatchObject({ exposure: "declared", activeAtFactory: false, idleTurnTokens: 0 });
	});

	it("schema size = description + parameters JSON + promptSnippet + promptGuidelines, 4 chars per token", () => {
		expect(schemaOf({ description: "abcd", parameters: { a: 1 }, promptSnippet: "xy", promptGuidelines: ["p", "q"] })).toEqual({ schemaChars: 16, estTokens: 4 });
		expect(schemaOf({ description: "abcd" })).toEqual({ schemaChars: 4, estTokens: 1 });
	});

	it("loads the real core registrations through the fake host: overrides, declared and codemode tools are told apart", async () => {
		const globals = snapshotCoreGlobals();
		try {
			clearCoreGlobals();
			const defs = await loadCoreToolDefinitions();
			const byName = Object.fromEntries(defs.map((d) => [d.name, d]));
			for (const name of ["bash", "edit"]) {
				expect(byName[name], name).toMatchObject({ source: "core-override", exposure: "override", activeAtFactory: true });
			}
			expect(byName.write).toBeUndefined();
			expect(byName.plan_ready).toMatchObject({ source: "core-codemode", exposure: "codemode", activeAtFactory: false });
			expect(byName.update_goal).toMatchObject({ source: "core-codemode", exposure: "codemode", activeAtFactory: false });
			expect(byName.pi_review_report).toMatchObject({ source: "core-codemode", exposure: "codemode", activeAtFactory: false });
			expect(byName.session_recall).toMatchObject({ source: "core-codemode", exposure: "codemode" });
			expect(byName.TaskList).toMatchObject({ source: "core-codemode", exposure: "codemode", activeAtFactory: false });
			expect(byName.create_goal).toBeUndefined();
			expect(PI_BUILTIN_TOOLS.has("powershell")).toBe(true);
			for (const d of defs) expect(d.estTokens).toBeGreaterThanOrEqual(0);
		} finally {
			restoreCoreGlobals(globals);
		}
	});

	it("INV-7: neither the JSON nor the text report carries a path, a session id, a cwd, message text or an argument value", async () => {
		dir = fixture();
		const report = await collectToolUsage([dir], { now: NOW, days: 60, coreTools });
		const json = JSON.stringify(report);
		const text = formatToolUsageReport(report);
		for (const secret of [...SECRETS, dir, tmpdir()]) {
			expect(json, `json leaks ${secret}`).not.toContain(secret);
			expect(text, `text leaks ${secret}`).not.toContain(secret);
		}
		expect(json).not.toMatch(/SECRET/);
		expect(text).not.toMatch(/SECRET/);
		expect(report.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(text).toContain("tool usage audit");
		expect(text).toContain("pi_review_report");
	});

	it("parseArgs: paths, --days, --json, --no-dedup and the default sessions directory", () => {
		expect(parseArgs([])).toMatchObject({ paths: [join(process.env.HOME ?? "", ".pi", "agent", "sessions")] });
		expect(parseArgs(["/a", "/b", "--days", "60", "--json", "--no-dedup"])).toEqual({ paths: ["/a", "/b"], days: 60, json: true, dedup: false });
		expect(() => parseArgs(["--days", "soon"])).toThrow(/--days/);
	});
});

function round3(value: number): number {
	return Math.round(value * 1000) / 1000;
}
