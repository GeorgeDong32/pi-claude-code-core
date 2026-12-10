import { createReadStream, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { dedupCorpus } from "./compaction-replay-economics.mjs";

const DAY_MS = 86_400_000;
// pi 1.8.0 `createAllTools`; the package entry exports neither the list nor the factory.
export const PI_BUILTIN_TOOLS = new Set(["read", "bash", "powershell", "edit", "write", "grep", "find", "ls"]);
const PARAMETER_KEYS = {
	bash: ["timeout", "waitFor", "background", "description"],
	edit: ["then_run"],
	write: ["then_run"],
	TaskOutput: ["id", "latest", "filter", "block", "timeout"],
	obs_recall: ["id", "offset", "filter", "context", "tail"],
	pi_review_report: ["threshold", "verdictPolicy"],
};
const NOT_IN_TOOL_LIST = new Set(["codemode", "deferred", "hidden"]);
const OTHER_TABLE_ROWS = 25;

async function sessionFiles(path, seen = new Set()) {
	const absolute = resolve(path);
	if (seen.has(absolute)) return [];
	seen.add(absolute);
	const info = statSync(absolute);
	if (info.isFile()) return absolute.endsWith(".jsonl") ? [absolute] : [];
	if (!info.isDirectory()) return [];
	const files = [];
	for (const entry of readdirSync(absolute, { withFileTypes: true })) {
		if (entry.isDirectory() || entry.isFile()) files.push(...await sessionFiles(join(absolute, entry.name), seen));
	}
	return files;
}

function blocksOf(content) {
	if (typeof content === "string") return [{ type: "text", text: content }];
	return Array.isArray(content) ? content : [];
}

async function scanSession(file) {
	const session = { lastTs: 0, firstTs: null, assistantTurns: 0, malformedLines: 0, calls: [], results: new Map(), called: new Set() };
	const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
	for await (const line of lines) {
		if (!line.trim()) continue;
		let entry;
		try {
			entry = JSON.parse(line);
		} catch {
			session.malformedLines += 1;
			continue;
		}
		const ts = Date.parse(entry?.timestamp ?? "");
		if (Number.isFinite(ts)) {
			session.lastTs = Math.max(session.lastTs, ts);
			session.firstTs = session.firstTs === null ? ts : Math.min(session.firstTs, ts);
		}
		if (entry?.type !== "message" || !entry.message) continue;
		const message = entry.message;
		if (message.role === "assistant") {
			session.assistantTurns += 1;
			for (const block of blocksOf(message.content)) {
				if (block?.type !== "toolCall" || typeof block.name !== "string") continue;
				session.calls.push({ id: block.id, name: block.name, args: block.arguments, ts: Number.isFinite(ts) ? ts : null });
			}
		} else if (message.role === "toolResult") {
			session.results.set(message.toolCallId, { name: message.toolName, isError: message.isError === true });
		}
	}
	return session;
}

function emptyToolStats(name) {
	return { name, calls: 0, sessions: 0, errors: 0, lastCallTs: 0, parameters: {} };
}

function round(value) {
	return Math.round(value * 1000) / 1000;
}

function usageOf(tool, sessionsAnalyzed, now) {
	return {
		calls: tool.calls,
		sessions: tool.sessions,
		sessionCoverage: sessionsAnalyzed > 0 ? round(tool.sessions / sessionsAnalyzed) : 0,
		lastUsedDaysAgo: tool.lastCallTs > 0 ? Math.max(0, Math.floor((now - tool.lastCallTs) / DAY_MS)) : null,
		errorRate: tool.calls > 0 ? round(tool.errors / tool.calls) : 0,
	};
}

function sourceOf(def) {
	if (PI_BUILTIN_TOOLS.has(def.name)) return "core-override";
	return NOT_IN_TOOL_LIST.has(def.exposure) ? "core-codemode" : "core-declared";
}

function exposureOf(def) {
	const source = sourceOf(def);
	if (source === "core-override") return "override";
	return source === "core-codemode" ? "codemode" : "declared";
}

/**
 * @param {{ description?: string, parameters?: unknown, promptSnippet?: string, promptGuidelines?: string[] }} def
 * @returns {{ schemaChars: number, estTokens: number }}
 */
export function schemaOf(def) {
	const description = typeof def.description === "string" ? def.description : "";
	const parameters = def.parameters === undefined ? "" : JSON.stringify(def.parameters);
	const promptSnippet = typeof def.promptSnippet === "string" ? def.promptSnippet : "";
	const promptGuidelines = Array.isArray(def.promptGuidelines) ? def.promptGuidelines.join("\n") : "";
	const schemaChars = description.length + parameters.length + promptSnippet.length + promptGuidelines.length;
	return { schemaChars, estTokens: Math.ceil(schemaChars / 4) };
}

/** @returns {Promise<CoreToolDefinition[]>} */
export async function loadCoreToolDefinitions() {
	const envKeys = ["PI_SUBAGENT_CHILD", "PI_SUBAGENT_PARENT_SESSION", "PERMISSION_MODES_INHERITED_MODE"];
	const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
	for (const key of envKeys) delete process.env[key];
	try {
		const { FakeHost, clearCoreGlobals } = await import("../test/contracts/fake-host.ts");
		const { default: coreExtension } = await import("../extensions/index.ts");
		clearCoreGlobals();
		const host = new FakeHost();
		const base = host.asPi();
		// The fake host answers getActiveTools() with a fixed builtin list; track the
		// host's own rule instead: registering a direct/model-only tool activates it,
		// setActiveTools() replaces the set.
		const active = new Set(base.getActiveTools());
		const pi = new Proxy(base, {
			get(target, prop) {
				if (prop === "registerTool") {
					return (def) => {
						target.registerTool(def);
						if ((def.exposure === undefined || def.exposure === "direct" || def.exposure === "model-only") && def.defaultActive !== false) active.add(def.name);
					};
				}
				if (prop === "getActiveTools") return () => [...active];
				if (prop === "setActiveTools") {
					return (names) => {
						target.setActiveTools(names);
						active.clear();
						for (const name of names) active.add(name);
					};
				}
				const value = target[prop];
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
		await coreExtension(pi);
		return [...host.tools.values()].map((def) => ({
			name: def.name,
			source: sourceOf(def),
			exposure: exposureOf(def),
			activeAtFactory: active.has(def.name) || PI_BUILTIN_TOOLS.has(def.name),
			...schemaOf(def),
		}));
	} finally {
		for (const key of envKeys) {
			if (saved[key] === undefined) delete process.env[key];
			else process.env[key] = saved[key];
		}
	}
}

/**
 * @typedef {{ name: string, source: string, exposure: "override" | "declared" | "codemode", activeAtFactory: boolean, schemaChars: number, estTokens: number }} CoreToolDefinition
 * @param {string[]} paths
 * @param {{ days?: number, dedup?: boolean, now?: number, coreTools?: CoreToolDefinition[] }} [options]
 */
export async function collectToolUsage(paths, { days, dedup = true, now = Date.now(), coreTools } = {}) {
	const all = [];
	const seen = new Set();
	for (const path of paths) all.push(...await sessionFiles(path, seen));
	const { files, stats } = dedupCorpus(all, { enabled: dedup });
	const cutoff = days !== undefined && days !== null ? now - days * DAY_MS : null;
	const sessions = [];
	let sessionsOutsideWindow = 0;
	let malformedLines = 0;
	for (const file of files) {
		const session = await scanSession(file);
		malformedLines += session.malformedLines;
		if (cutoff !== null && session.lastTs < cutoff) {
			sessionsOutsideWindow += 1;
			continue;
		}
		sessions.push(session);
	}
	const tools = new Map();
	let firstTs = null;
	let lastTs = 0;
	let totalAssistantTurns = 0;
	let totalToolCalls = 0;
	for (const session of sessions) {
		totalAssistantTurns += session.assistantTurns;
		if (session.firstTs !== null) firstTs = firstTs === null ? session.firstTs : Math.min(firstTs, session.firstTs);
		lastTs = Math.max(lastTs, session.lastTs);
		for (const call of session.calls) {
			totalToolCalls += 1;
			session.called.add(call.name);
			const tool = tools.get(call.name) ?? emptyToolStats(call.name);
			tool.calls += 1;
			if (session.results.get(call.id)?.isError) tool.errors += 1;
			if (call.ts !== null && call.ts > tool.lastCallTs) tool.lastCallTs = call.ts;
			const keys = PARAMETER_KEYS[call.name];
			if (keys) {
				for (const key of keys) {
					const hit = call.args !== null && typeof call.args === "object" && call.args[key] !== undefined;
					const slot = (tool.parameters[key] ??= { hits: 0 });
					if (hit) slot.hits += 1;
				}
			}
			tools.set(call.name, tool);
		}
		for (const name of session.called) tools.get(name).sessions += 1;
	}
	const dateOf = (ts) => (Number.isFinite(ts) && ts > 0 ? new Date(ts).toISOString().slice(0, 10) : null);
	const corpus = {
		filesScanned: stats.filesBefore,
		filesAfterDedup: stats.filesAfter,
		sessionsAnalyzed: sessions.length,
		sessionsOutsideWindow,
		totalAssistantTurns,
		totalToolCalls,
		dateRange: { min: dateOf(firstTs), max: dateOf(lastTs) },
		malformedLines,
		dedup: {
			enabled: stats.enabled,
			exactDuplicatesCollapsed: stats.exactDuplicatesCollapsed,
			prefixSnapshotsCollapsed: stats.prefixSnapshotsCollapsed,
			forksResolvedToLongest: stats.forksResolvedToLongest,
		},
	};
	const definitions = coreTools ?? (await loadCoreToolDefinitions());
	const idleTurnsOf = (name) => sessions.reduce((sum, session) => (session.called.has(name) ? sum : sum + session.assistantTurns), 0);
	const coreToolsReport = definitions
		.map((def) => {
			const perTurnCost = def.exposure === "codemode" || !def.activeAtFactory ? 0 : def.estTokens;
			return { ...def, ...usageOf(tools.get(def.name) ?? emptyToolStats(def.name), sessions.length, now), idleTurnTokens: perTurnCost * idleTurnsOf(def.name) };
		})
		.sort((a, b) => b.idleTurnTokens - a.idleTurnTokens || a.name.localeCompare(b.name));
	const coreNames = new Set(definitions.map((def) => def.name));
	const otherTools = [...tools.values()]
		.filter((tool) => !coreNames.has(tool.name))
		.map((tool) => ({ name: tool.name, ...usageOf(tool, sessions.length, now) }))
		.sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name));
	const parameters = {};
	for (const [tool, keys] of Object.entries(PARAMETER_KEYS)) {
		const usage = tools.get(tool);
		const calls = usage?.calls ?? 0;
		parameters[tool] = {
			calls,
			keys: Object.fromEntries(keys.map((key) => {
				const hits = usage?.parameters[key]?.hits ?? 0;
				return [key, { hits, rate: calls > 0 ? round(hits / calls) : null }];
			})),
		};
	}
	return { generatedAt: dateOf(now), windowDays: days ?? null, corpus, coreTools: coreToolsReport, otherTools, parameters };
}

function table(headers, rows) {
	const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((row) => String(row[i] ?? "").length)));
	const line = (cells) => headers.map((_, i) => String(cells[i] ?? "").padEnd(widths[i])).join("  ").trimEnd();
	return [line(headers), widths.map((w) => "-".repeat(w)).join("  "), ...rows.map(line)].join("\n");
}

const pct = (value) => (value === null || value === undefined ? "-" : `${(value * 100).toFixed(1)}%`);
const num = (value) => (value === null || value === undefined ? "-" : value.toLocaleString("en-US"));
const ago = (value) => (value === null ? "never" : `${value}d`);

export function formatToolUsageReport(report) {
	const { corpus } = report;
	const overview = [
		["filesScanned", num(corpus.filesScanned)],
		["filesAfterDedup", num(corpus.filesAfterDedup)],
		["sessionsAnalyzed", num(corpus.sessionsAnalyzed)],
		["sessionsOutsideWindow", num(corpus.sessionsOutsideWindow)],
		["totalAssistantTurns", num(corpus.totalAssistantTurns)],
		["totalToolCalls", num(corpus.totalToolCalls)],
		["dateRange", corpus.dateRange.min && corpus.dateRange.max ? `${corpus.dateRange.min} .. ${corpus.dateRange.max}` : "-"],
		["malformedLines", num(corpus.malformedLines)],
		["dedup", corpus.dedup.enabled ? `exact ${corpus.dedup.exactDuplicatesCollapsed} · prefix ${corpus.dedup.prefixSnapshotsCollapsed} · forks ${corpus.dedup.forksResolvedToLongest}` : "off"],
	];
	const core = table(
		["tool", "source", "exposure", "active", "calls", "sessions", "coverage", "lastUsed", "errorRate", "estTok", "idleTurnTok"],
		report.coreTools.map((t) => [t.name, t.source, t.exposure, t.activeAtFactory ? "yes" : "no", num(t.calls), num(t.sessions), pct(t.sessionCoverage), ago(t.lastUsedDaysAgo), pct(t.errorRate), num(t.estTokens), num(t.idleTurnTokens)]),
	);
	const other = table(
		["tool", "calls", "sessions", "coverage", "lastUsed", "errorRate"],
		report.otherTools.slice(0, OTHER_TABLE_ROWS).map((t) => [t.name, num(t.calls), num(t.sessions), pct(t.sessionCoverage), ago(t.lastUsedDaysAgo), pct(t.errorRate)]),
	);
	const params = table(
		["tool.param", "hits", "calls", "rate"],
		Object.entries(report.parameters).flatMap(([tool, { calls, keys }]) =>
			Object.entries(keys).map(([key, { hits, rate }]) => [`${tool}.${key}`, num(hits), num(calls), pct(rate)])),
	);
	return [
		`tool usage audit ${report.generatedAt}${report.windowDays !== null ? ` (last ${report.windowDays} days)` : ""}`,
		"",
		"## corpus",
		table(["field", "value"], overview),
		"",
		"## core tools (by idleTurnTokens)",
		core,
		"",
		`## other / builtin / mcp tools (top ${Math.min(OTHER_TABLE_ROWS, report.otherTools.length)} by calls)`,
		other,
		"",
		"## optional parameter hit rates",
		params,
	].join("\n");
}

/**
 * @param {string[]} argv
 * @returns {{ paths: string[], json?: boolean, dedup?: boolean, days?: number }}
 */
export function parseArgs(argv) {
	const paths = [];
	const options = {};
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === "--json") options.json = true;
		else if (arg === "--no-dedup") options.dedup = false;
		else if (arg === "--days") {
			const value = Number(argv[i + 1]);
			if (!Number.isFinite(value) || value < 0) throw new Error("--days needs a non-negative number");
			options.days = value;
			i += 1;
		} else paths.push(arg);
	}
	options.paths = paths.length > 0 ? paths : [join(homedir(), ".pi", "agent", "sessions")];
	return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	try {
		const options = parseArgs(process.argv.slice(2));
		const report = await collectToolUsage(options.paths, options);
		console.log(options.json ? JSON.stringify(report, null, 2) : formatToolUsageReport(report));
	} catch (err) {
		console.error(`tool-usage-audit failed: ${err instanceof Error ? err.message : String(err)}`);
		process.exitCode = 1;
	}
}
