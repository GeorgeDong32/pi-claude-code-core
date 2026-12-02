import { existsSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { defineTool, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { agentDir, defaultNotesDir, sessionsDirFor } from "../../lib/agent-paths.ts";
import { loadCoreEconomy } from "../../lib/core-economy.ts";
import { readSessionProjection } from "../../lib/session-branch.ts";
import { renderRows } from "../../lib/tool-render.ts";
import { notify as uiNotify } from "../ui/notify.ts";
import { buildIndexBlock } from "./index-block.ts";
import { isDirectory, scanNotesDirCached, type NoteFile, type NoteScan } from "./notes-dir.ts";
import { renderSessionRecallCall, sessionRecallResultRows, type SessionRecallArgs } from "./recall-renderers.ts";
import { recallTransparencyLine, sessionRecall } from "./session-recall.ts";

function pinnedNotes(): NoteFile[] {
	const dir = loadCoreEconomy().notesIndex.pinnedDir ?? join(agentDir(), "memory");
	if (!isDirectory(dir)) return [];
	return scanNotesDirCached(dir).files.filter((n) => n.pinned);
}

function countCompactions(ctx: ExtensionContext): number {
	let n = 0;
	for (const m of readSessionProjection(ctx.sessionManager) as Array<{ role?: string }>) {
		if (m?.role === "compactionSummary") n += 1;
	}
	return n;
}

function registerSessionRecall(pi: ExtensionAPI): void {
	pi.registerTool(defineTool({
		name: "session_recall",
		label: "Session Recall",
		exposure: "codemode",
		description:
			"Search past pi sessions for this project (read-only). AND-matched query over user/assistant text. Returns matching excerpts with file/line pointers.",
		parameters: Type.Object({
			query: Type.String({ description: "Space-separated AND terms" }),
			project: Type.Optional(Type.String({ description: "Project cwd (defaults to current)" })),
			since: Type.Optional(Type.String({ description: "ISO date or -Nd (days ago)" })),
			until: Type.Optional(Type.String({ description: "ISO date" })),
			limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50, description: "Max hits (default 20)" })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx: ExtensionContext) {
			const p = params as { query: string; project?: string; since?: string; until?: string; limit?: number };
			const effectiveCwd = p.project ?? ctx.cwd ?? process.cwd();
			const result = await sessionRecall({
				query: p.query,
				project: effectiveCwd,
				since: p.since,
				until: p.until,
				limit: p.limit,
			});
			const footer = `\n\n${recallTransparencyLine(result)}`;
			if (result.hits.length === 0) {
				const dir = sessionsDirFor(effectiveCwd);
				const text = existsSync(dir)
					? `session_recall: no matches for "${p.query}" (${result.scannedFiles} files scanned${result.skippedLines ? `, ${result.skippedLines} malformed lines skipped` : ""})${footer}`
					: `session_recall: no sessions found for ${dir}`;
				return { content: [{ type: "text", text }], details: { hits: 0, skippedLines: 0 } };
			}
			const text = result.hits
				.map(
					(h) =>
						`[${h.file}:${h.line}] ${h.role}${h.timestamp ? ` @ ${h.timestamp}` : ""}:\n${h.text.slice(0, 500)}`,
				)
				.join("\n\n");
			return {
				content: [{ type: "text", text: `session_recall: ${result.hits.length} hit(s)\n\n${text}${footer}` }],
				details: { hits: result.hits.length, skippedLines: result.skippedLines },
			};
		},
		renderCall: (args, theme) => renderSessionRecallCall(args as SessionRecallArgs, theme as never),
		renderResult: (result, _options, theme) =>
			renderRows(sessionRecallResultRows(result), theme as never),
	}));
}

// The notes directory is the only memory core keeps: the store (default: the
// project layer; the Obsidian vault when configured), an index injected at
// session start so the model knows what exists, and a recall tool over past
// session logs. Capture lives in the global AGENTS.md discipline.
export default function notesExtension(pi: ExtensionAPI): void {
	registerSessionRecall(pi);

	let cache: { text: string; compactions: number; dir: string } | null = null;
	let warned = false;

	function injectionFor(ctx: ExtensionContext): string | null {
		const config = loadCoreEconomy().notesIndex;
		if (!config.enabled) return null;
		const dir = config.dir ?? defaultNotesDir(ctx.cwd ?? process.cwd());
		if (!isDirectory(dir)) return null;
		const compactions = countCompactions(ctx);
		if (cache && cache.compactions === compactions && cache.dir === dir) return cache.text;
		const scan: NoteScan = scanNotesDirCached(dir);
		const text = buildIndexBlock(dir, scan.files, pinnedNotes(), scan.skipped);
		cache = { text, compactions, dir };
		return text;
	}

	pi.on("session_start", () => {
		cache = null;
		warned = false;
	});

	pi.on("before_agent_start", async (event, ctx: ExtensionContext) => {
		let text: string | null = null;
		try {
			text = injectionFor(ctx);
		} catch {
			if (!warned && ctx?.hasUI) {
				warned = true;
				uiNotify(ctx, "project notes index could not be read — running without it", "warning");
			}
		}
		if (!text) return undefined;
		return { systemPrompt: `${event.systemPrompt ?? ""}\n\n${text}` };
	});
}
