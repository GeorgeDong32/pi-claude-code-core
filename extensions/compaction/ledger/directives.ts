import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { CompressedRegionView, LedgerDirective } from "./types.ts";

const FLOW_DISPATCH_PATTERNS: RegExp[] = [
	/【(worker|planner|gatekeeper|orchestrator)】/,
	/读[^\n]{0,80}dispatch[^]{0,80}(开工|派单)/,
	/(read|follow)[^]{0,80}dispatch[^]{0,80}(start|begin|work)/i,
	/===FLOW-DISPATCH===/,
	/\[rex-flow 角色[:：]/,
	/<!-- assignment-meta:/,
	/<!-- skill-inject: begin/,
];

/** rex-flow dispatch texts and pasted templates are machine traffic, not the
 * user's own words; they never enter the directives section. */
export function isFlowDispatch(text: string): boolean {
	return FLOW_DISPATCH_PATTERNS.some((pattern) => pattern.test(text));
}

/** Every user-authored message of the compressed region, oldest first. */
export function collectDirectives(region: CompressedRegionView): LedgerDirective[] {
	const out: LedgerDirective[] = [];
	for (const { sourceEntry, messages } of region.entries) {
		if ((sourceEntry as { type?: string }).type !== "message") continue;
		for (const message of messages) {
			if (message.role !== "user") continue;
			const text = textOf(message).trim();
			if (text.length === 0 || isFlowDispatch(text)) continue;
			out.push({
				text,
				entryId: (sourceEntry as { id?: string }).id ?? "",
				time: (sourceEntry as { timestamp?: string }).timestamp,
			});
		}
	}
	return out;
}

function textOf(message: AgentMessage): string {
	const content = (message as { content?: unknown }).content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return (content as Array<{ type?: string; text?: string }>)
		.filter((block) => block?.type === "text" && typeof block.text === "string")
		.map((block) => block.text as string)
		.join("\n");
}

export const LEDGER_BLOCK_OPEN = '<cc-core-ledger v="1">';
export const LEDGER_BLOCK_CLOSE = "</cc-core-ledger>";

export function renderDirectiveText(text: string): string {
	return text.replace(/\n/g, "\n  ");
}

export function clampDirectiveText(text: string, perDirectiveMax: number): string {
	return text.length > perDirectiveMax ? `${text.slice(0, perDirectiveMax)}… [truncated]` : text;
}

export function lastLedgerBlockBody(summary: string | undefined): string | undefined {
	if (!summary || summary.length === 0) return undefined;
	const open = summary.lastIndexOf(LEDGER_BLOCK_OPEN);
	if (open === -1) return undefined;
	const close = summary.indexOf(LEDGER_BLOCK_CLOSE, open);
	if (close === -1) return undefined;
	return summary.slice(open + LEDGER_BLOCK_OPEN.length, close);
}

export interface DirectivesBudget {
	directivesMax: number;
	perDirectiveMax: number;
	maxDirectiveLines: number;
}

export interface DirectivesRest {
	sessionFile?: string;
	sessionRecall: boolean;
}

export interface RenderedDirectives {
	lines: string[];
	kept: LedgerDirective[];
	dropped: number;
}

/** The most recent user messages verbatim, newest first, within the character
 * and line budgets; everything older collapses into one pointer line that names
 * the session file and prefers `session_recall` over reading outside the cwd. */
export function renderDirectives(directives: readonly LedgerDirective[], budget: DirectivesBudget, rest: DirectivesRest): RenderedDirectives {
	const lines: string[] = [];
	const kept: LedgerDirective[] = [];
	let used = 0;
	for (const directive of [...directives].reverse()) {
		if (lines.length >= budget.maxDirectiveLines) break;
		const line = `- ${renderDirectiveText(clampDirectiveText(directive.text, budget.perDirectiveMax))}${directive.entryId ? ` [#${directive.entryId} @${directive.time ?? "?"}]` : ""}`;
		if (used + line.length + 1 > budget.directivesMax) break;
		lines.push(line);
		kept.push(directive);
		used += line.length + 1;
	}
	const dropped = directives.length - kept.length;
	if (dropped > 0) {
		const where = rest.sessionFile ? `the session file ${rest.sessionFile}` : "the session file";
		const how = rest.sessionRecall
			? "prefer session_recall; ask mode prompts for reads outside the working directory, session_recall does not"
			: "prefer session_recall when available; ask mode prompts for reads outside the working directory";
		lines.push(`+${dropped} older user messages — originals remain in ${where} (${how})`);
	}
	return { lines, kept, dropped };
}
