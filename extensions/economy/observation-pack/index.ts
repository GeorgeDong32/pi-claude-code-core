// Ported from NVlabs/SoL-Pi (MIT).
import { join } from "node:path";
import { VERSION } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { assessEconomyModule, probePiCompat } from "../../../lib/pi-compat.ts";
import { diag } from "../../../lib/diag.ts";
import { setFooterLine } from "../../ui/footer-lines.ts";
import { coreBus } from "../../bus.ts";
import { createLedger, type Ledger } from "./ledger.ts";
import {
	countLines,
	createObservation,
	ensureStored,
	estimateTokens,
	FULL_SENDS,
	isObservationId,
	isPureTextResult,
	observationPath,
	placeholderFor,
	readRecallChunk,
	readRecallSelected,
	RecallSelectionError,
	type SelectedRecall,
	RECALL_TOOL_NAME,
	THRESHOLD_BYTES,
} from "./observation.ts";
import { activeMemoKeys, createProjectionState, projectContext, pruneProjectionState, resetProjectionState } from "./projection.ts";
import { renderRecallCall, renderRecallResult, type RecallCallArgs } from "./renderers.ts";

const RECALL_MAX_BYTES = 16 * 1024;
const RECALL_MAX_LINES = 400;
const RECALL_HEADER_RESERVE_BYTES = 512;
const RECALL_HEADER_LINES = 2;

const RECALL_LIMITS = {
	maxBytes: RECALL_MAX_BYTES - RECALL_HEADER_RESERVE_BYTES,
	maxLines: RECALL_MAX_LINES - RECALL_HEADER_LINES,
};

export interface ObservationRoots {
	readonly root: string;
}

export function observationRootsFor(ctx: ExtensionContext): ObservationRoots {
	const sessionDir = ctx.sessionManager.getSessionDir();
	if (!sessionDir) return { root: "" };
	const sessionId = ctx.sessionManager.getSessionId();
	if (!/^[a-z0-9][a-z0-9._-]*$/iu.test(sessionId)) return { root: "" };
	return { root: join(sessionDir, "observation-pack", sessionId) };
}

export function createObservationPackExtension(hostExports: {
	version?: string;
} = {}): ExtensionFactory {
	return (pi: ExtensionAPI) => {
		const compat = probePiCompat({ version: hostExports.version ?? VERSION });
		const assessment = assessEconomyModule(compat, "observation-pack");
		if (!assessment.enabled) {
			diag.warn(assessment.warning!);
			pi.on("session_start", () => {
				setFooterLine("observation-pack", assessment.footerLine);
			});
			return;
		}

		const ledgers = new Map<string, Ledger>();
		const projectionState = createProjectionState();
		const failOpenReported = new Set<string>();
		let noSessionWarned = false;
		let pruneAfterProjection = false;

		const resetState = () => {
			resetProjectionState(projectionState);
			ledgers.clear();
			failOpenReported.clear();
			pruneAfterProjection = false;
		};
		pi.on("session_start", resetState);
		pi.on("session_shutdown", resetState);
		pi.on("session_compact", () => {
			pruneAfterProjection = true;
		});

		const ledgerFor = (root: string): Ledger => {
			let ledger = ledgers.get(root);
			if (!ledger) {
				ledger = createLedger(join(root, "ledger.jsonl"));
				ledgers.set(root, ledger);
			}
			return ledger;
		};

		pi.registerTool({
			name: RECALL_TOOL_NAME,
			label: "Recall Observation",
			description: "Read a stored large tool result by observation id. Page with byte offset, or filter lines by regex.",
			parameters: Type.Object({
				id: Type.String({ description: "Observation id (obs_<hex>)." }),
				offset: Type.Optional(Type.Number({ description: "Byte offset to resume from (default 0)." })),
				filter: Type.Optional(Type.String({ description: "Regex to keep matching lines (with 1-based line numbers)." })),
			}),
			async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
				const id = String(params.id);
				if (!isObservationId(id)) {
					return { content: [{ type: "text", text: `Unknown observation id: ${id}` }], details: {} };
				}
				const offset = Math.max(0, Number(params.offset ?? 0));
				const { root } = observationRootsFor(ctx);
				const wantsSelection = params.filter !== undefined;
				try {
					const chunk = wantsSelection
						? await readRecallSelected(observationPath(root, id), { offset, filter: params.filter }, RECALL_LIMITS)
						: await readRecallChunk(observationPath(root, id), offset, RECALL_LIMITS);
					const selected = wantsSelection ? (chunk as SelectedRecall) : null;
					const header = [
						`[obs_recall id=${id} offset=${offset} next_offset=${chunk.nextOffset} eof=${chunk.eof}]`,
						`[chunk_bytes=${chunk.bytes} chunk_lines=${chunk.lines}; use next_offset to continue]`,
						...(selected ? [selected.selection] : []),
					].join("\n");
					const text = `${header}\n${chunk.text}`;
					if (Buffer.byteLength(text, "utf8") > RECALL_MAX_BYTES || countLines(text) > RECALL_MAX_LINES) {
						return { content: [{ type: "text", text: "Recall output exceeded its hard limit" }], details: { id, offset } };
					}
					const base = { id, offset, bytes: chunk.bytes, lines: chunk.lines, nextOffset: chunk.nextOffset, eof: chunk.eof };
					const details = selected
						? { ...base, filter: params.filter, matchedLines: selected.matchedLines, totalLines: selected.totalLines }
						: base;
					return { content: [{ type: "text", text }], details };
				} catch (error) {
					if (error instanceof RecallSelectionError) {
						return { content: [{ type: "text", text: `obs_recall: ${error.message}` }], details: { id, offset, filter: params.filter } };
					}
					const reason = error instanceof Error ? error.message : String(error);
					return { content: [{ type: "text", text: `Unknown observation id: ${id} (${reason})` }], details: { id } };
				}
			},
			renderCall: (args, theme) => renderRecallCall(args as RecallCallArgs, theme as never),
			renderResult: (result, options, theme, context) =>
				renderRecallResult(result, options as { isError?: boolean; isPartial?: boolean; expanded?: boolean }, theme as never, (context as { lastComponent?: unknown }).lastComponent),
		});

		// `undefined` when the host cannot answer: this factory registers obs_recall
		// itself, so assume it is present rather than point the model at the file.
		const hasRecallTool = (): boolean => {
			try {
				return new Set(pi.getActiveTools()).has(RECALL_TOOL_NAME);
			} catch {
				return true;
			}
		};

		pi.on("context", async (event, ctx) => {
			try {
				const { root } = observationRootsFor(ctx);
				if (!root) {
					if (!noSessionWarned) {
						noSessionWarned = true;
						diag.warn("[observation-pack] no persistent session directory; projection disabled for this session");
					}
					return undefined;
				}

				const outcome = await projectContext({
					messages: event.messages,
					root,
					state: projectionState,
					recall: hasRecallTool(),
					ports: {
						store: ensureStored,
						appendLedger: ledgerFor(root),
					},
				});
				if (pruneAfterProjection) {
					pruneAfterProjection = false;
					pruneProjectionState(projectionState, activeMemoKeys(event.messages, root));
				}
				for (const reason of outcome.failOpenReasons) {
					// The same mismatch is re-found on every LLM call until the file is fixed; report it once per session.
					if (failOpenReported.has(reason)) continue;
					failOpenReported.add(reason);
					diag.error(`[observation-pack] fail-open for tool result: ${reason}`);
				}
				if (outcome.sentinelWarning !== null) diag.warn(outcome.sentinelWarning);
				if (outcome.counters !== null) {
					coreBus().publish({
						observation: {
							tokensAvoided: outcome.counters.tokensAvoided,
							placeholders: outcome.counters.placeholders,
							sites: outcome.counters.sites,
						},
					});
				}
				return { messages: [...outcome.messages] };
			} catch (error) {
				try {
					diag.error(`[observation-pack] context projection failed open: ${error instanceof Error ? error.message : String(error)}`);
				} catch {
				}
				return undefined;
			}
		});
	};
}

export default createObservationPackExtension;
