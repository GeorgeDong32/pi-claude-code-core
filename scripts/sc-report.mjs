// Smart Compaction backtest report, per session model (read-only): waits, refusals,
// natural-boundary hits, split turns, post-compaction length, repeated file reads and
// the observation-pack re-read rate.
// Usage: pnpm exec tsx scripts/sc-report.mjs <session-root | file.jsonl>... [--json] [--since <ISO>]
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export const PACKED_BYTES = 10 * 1024;
export const NEAR_PACKED_BYTES = 7.5 * 1024;
export const REREAD_WINDOW_TURNS = 32;
export const NATURAL_REASONS = new Set(["task-end", "run-goal-step", "git-commit", "verified"]);

async function sessionFiles(path, seen, out = []) {
	const absolute = resolve(path);
	if (seen.has(absolute)) return out;
	seen.add(absolute);
	const info = await stat(absolute);
	if (info.isFile()) {
		if (absolute.endsWith(".jsonl")) out.push(absolute);
		return out;
	}
	if (!info.isDirectory()) return out;
	for (const entry of await readdir(absolute, { withFileTypes: true })) {
		if (entry.isDirectory() || entry.isFile()) await sessionFiles(resolve(absolute, entry.name), seen, out);
	}
	return out;
}

/** Session files plus the ids of sessions that have an observation-pack ledger. */
export async function readSessions(paths, sinceMs = 0) {
	const seen = new Set();
	const sessions = [];
	const obsSessions = new Set();
	for (const path of paths) {
		for (const file of await sessionFiles(path, seen)) {
			if (file.includes("/observation-pack/")) {
				if (file.endsWith("ledger.jsonl")) obsSessions.add(file.split("/").at(-2));
				continue;
			}
			const entries = [];
			const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
			for await (const line of lines) {
				if (!line.trim()) continue;
				try {
					const entry = JSON.parse(line);
					// The session header and the model baseline precede any timestamped row; keep them
					// across a --since cut or the session id (and the OBS grouping) would be lost.
					const baseline = entry.type === "session" || entry.type === "model_change";
					if (!baseline && sinceMs > 0 && typeof entry.timestamp === "string" && Date.parse(entry.timestamp) < sinceMs) continue;
					entries.push(entry);
				} catch { /* torn tail */ }
			}
			sessions.push({ file, entries });
		}
	}
	return { sessions, obsSessions };
}

export function percentile(values, p) {
	const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
	if (sorted.length === 0) return null;
	return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))];
}

const round = (value, digits = 0) => (value === null || value === undefined ? null : Math.round(value * 10 ** digits) / 10 ** digits);
const pct = (numerator, denominator) => (denominator ? round((100 * numerator) / denominator, 1) : null);
const bump = (record, key) => { record[key] = (record[key] ?? 0) + 1; };

function emptyStats(model) {
	const bucket = () => ({ packed: 0, packedSoon: 0, packedLater: 0, near: 0, nearSoon: 0, nearLater: 0 });
	return {
		model, sessions: 0,
		cycles: 0, applied: 0, refused: 0, fellThrough: 0, discardedNative: 0, suppliedNative: 0,
		refusalReasons: {}, refusalFailures: {},
		readyWaitMs: [], fallbackMs: [], fallbackReasons: {}, fallbackFailed: 0,
		commitReasons: {}, cutClass: {}, split: 0, compactions: 0,
		postTokens: [], summaryTokens: [],
		reads: 0, repeatedReads: 0, reread: { obs: bucket(), noobs: bucket() },
	};
}

const modelOf = (entry) => {
	if (entry.type === "model_change" && typeof entry.modelId === "string") return `${entry.provider ?? "?"}/${entry.modelId}`;
	const message = entry.message;
	if (entry.type === "message" && typeof message?.provider === "string" && typeof message.model === "string") return `${message.provider}/${message.model}`;
	return undefined;
};

const textOf = (message) => {
	const content = message?.content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((block) => (block?.type === "text" && typeof block.text === "string" ? block.text : "")).join("\n");
};

/** Attributes every cycle, compaction and read to the model the session had at that moment. */
export function buildScReport({ sessions, obsSessions }) {
	const models = new Map();
	const stats = (key) => {
		if (!models.has(key)) models.set(key, emptyStats(key));
		return models.get(key);
	};
	for (const { entries } of sessions) {
		let model = "unknown";
		let sessionId;
		let turn = 0;
		let awaitingPost = false;
		const touched = new Set();
		const cycles = new Map();
		const cycleByProposal = new Map();
		const finishedCycles = [];
		let lastAppliedAwaitingEntry = null;
		const pendingApplied = [];
		const pendingOutcomes = [];
		const fallbacks = new Map();
		const reads = new Map();
		const readResults = [];
		const edits = [];
		const finish = (cycle, outcome) => {
			if (cycle.finished) return;
			cycle.finished = true;
			cycle.outcome = outcome;
			finishedCycles.push(cycle);
		};
		const pair = () => {
			while (pendingApplied.length > 0 && pendingOutcomes.length > 0) finish(pendingApplied.shift(), pendingOutcomes.shift());
		};
		for (let index = 0; index < entries.length; index += 1) {
			const entry = entries[index];
			if (entry.type === "session") sessionId = entry.id;
			const found = modelOf(entry);
			if (found) model = found;
			const m = stats(model);
			if (entry.type === "message") {
				const message = entry.message;
				if (message.role === "assistant") {
					turn += 1;
					touched.add(model);
					if (awaitingPost) {
						const usage = message.usage;
						const context = usage ? (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0) : 0;
						if (context > 0) {
							m.postTokens.push(context);
							if (awaitingPost.cycle) awaitingPost.cycle.postRecorded = true;
							awaitingPost = null;
						}
					}
					for (const block of Array.isArray(message.content) ? message.content : []) {
						if (block?.type !== "toolCall") continue;
						const args = block.arguments ?? {};
						const path = args.path ?? args.file_path;
						if (block.name === "read" && typeof path === "string") {
							const offset = Number(args.offset ?? 1);
							const limit = args.limit === undefined ? Number.POSITIVE_INFINITY : Number(args.limit);
							reads.set(block.id, { path, offset: Number.isFinite(offset) ? offset : 1, hi: (Number.isFinite(offset) ? offset : 1) + (Number.isFinite(limit) ? limit : 1e9) - 1, turn, model });
						}
						if ((block.name === "edit" || block.name === "write") && typeof path === "string") edits.push({ path, turn });
					}
				} else if (message.role === "toolResult" && !message.isError && reads.has(message.toolCallId)) {
					const call = reads.get(message.toolCallId);
					const text = textOf(message);
					readResults.push({ ...call, hi: Math.min(call.hi, call.offset + text.split("\n").length - 1), bytes: Buffer.byteLength(text) });
				}
			}
			if (entry.type === "custom") {
				const row = entry.data ?? {};
				if (entry.customType === "cc-core-compaction") {
					if (row.outcome === "served") m.suppliedNative += 1;
					if (row.outcome === "applied" && row.origin === "precompute") { pendingOutcomes.push(row); pair(); }
					continue;
				}
				if (entry.customType !== "cc-core-compaction-metrics") continue;
				if (row.event === "outcome") {
					if (row.origin === "precompute" && row.outcome === "refused") {
						m.refused += 1;
						bump(m.refusalReasons, row.reason ?? "unknown");
						for (const failure of row.failures ?? []) bump(m.refusalFailures, failure);
					}
					if (row.origin === "precompute" && row.outcome === "fellthrough") m.fellThrough += 1;
					if (row.outcome === "discarded" && row.origin === "native") m.discardedNative += 1;
					if (row.outcome === "served") m.suppliedNative += 1;
					if (row.outcome === "applied" && row.origin === "precompute") {
						const cycle = row.cycleId ? cycles.get(row.cycleId) : row.proposalId ? cycleByProposal.get(row.proposalId) : undefined;
						if (cycle?.appliedPhase) {
							const queued = pendingApplied.indexOf(cycle);
							if (queued >= 0) pendingApplied.splice(queued, 1);
							finish(cycle, row);
						} else if (cycle) cycle.outcome = row;
						else { pendingOutcomes.push(row); pair(); }
					}
					continue;
				}
				if (row.event === "compute-start" && row.cycleId) {
					cycles.set(row.cycleId, { model, readyAt: null, appliedPhase: undefined, outcome: undefined, finished: false });
					m.cycles += 1;
				}
				const cycle = row.cycleId ? cycles.get(row.cycleId) : undefined;
				if (cycle && row.event === "compute-ready") cycle.readyAt = row.at ?? entry.timestamp ?? null;
				if (cycle && row.event === "proposal" && row.proposalId) {
					cycleByProposal.set(row.proposalId, cycle);
					if (row.commitReason) bump(m.commitReasons, row.commitReason);
					if (row.cutClass) bump(m.cutClass, row.cutClass);
				}
				if (cycle && row.event === "applied") {
					m.applied += 1;
					cycle.appliedPhase = row;
					lastAppliedAwaitingEntry = cycle;
					if (cycle.readyAt !== null && row.at) m.readyWaitMs.push(row.at - cycle.readyAt);
					if (cycle.outcome) finish(cycle, cycle.outcome);
					else pendingApplied.push(cycle);
					pair();
				}
				if (row.event === "fallback-start") {
					fallbacks.set(row.attemptId ?? row.at, { at: row.at });
					bump(m.fallbackReasons, row.reason ?? "unknown");
				}
				if (row.event === "fallback-end") {
					const start = fallbacks.get(row.attemptId ?? row.at);
					if (start?.at && row.at) m.fallbackMs.push(row.at - start.at);
					if (row.failed) m.fallbackFailed += 1;
				}
			}
			if (entry.type === "compaction") {
				// The compaction entry is the authority for post-compaction length: its summary, then
				// the context size of the first assistant message after it (outcome rows only fill in
				// for a cycle whose entry never arrived).
				const summary = typeof entry.summary === "string" ? entry.summary : "";
				m.compactions += 1;
				if (summary.includes("Turn Context (split turn)")) m.split += 1;
				m.summaryTokens.push(Math.ceil(summary.length / 4));
				awaitingPost = { model };
				if (lastAppliedAwaitingEntry) {
					lastAppliedAwaitingEntry.entry = entry;
					awaitingPost.cycle = lastAppliedAwaitingEntry;
					lastAppliedAwaitingEntry = null;
				}
			}
		}
		// A cycle whose compaction entry never arrived, or whose entry no assistant message followed,
		// falls back to its outcome / applied row for the post-compaction size.
		for (const cycle of finishedCycles) {
			if (cycle.postRecorded) continue;
			const m = stats(cycle.model);
			const post = cycle.outcome.tokensAfter ?? cycle.appliedPhase?.estPostTokens;
			if (post !== undefined) m.postTokens.push(post);
			if (!cycle.entry && cycle.outcome.summaryChars !== undefined) m.summaryTokens.push(Math.ceil(cycle.outcome.summaryChars / 4));
		}
		// Repeated reads: a read of a path this session had already read (attributed to the re-reading model).
		const seenPaths = new Set();
		for (const result of readResults) {
			const rm = stats(result.model);
			rm.reads += 1;
			const key = `${result.model}\u0000${result.path}`;
			if (seenPaths.has(key)) rm.repeatedReads += 1;
			seenPaths.add(key);
		}
		// OBS re-read rate (口径 of research local_obs_reread.py): a later read of the same path whose
		// line range overlaps ≥ 50% of the original, before the file is edited, within 32 turns; split
		// soon (1–2 turns) / later (3–32), for packed sizes (> 10 KiB) and the bin just below (7.5–10 KiB).
		const group = sessionId !== undefined && obsSessions.has(sessionId) ? "obs" : "noobs";
		for (const result of readResults) {
			const size = result.bytes > PACKED_BYTES ? "packed" : result.bytes > NEAR_PACKED_BYTES ? "near" : undefined;
			if (!size || turn < result.turn + REREAD_WINDOW_TURNS) continue;
			const nextEdit = Math.min(...edits.filter((e) => e.path === result.path && e.turn >= result.turn).map((e) => e.turn), Number.POSITIVE_INFINITY);
			const overlap = (other) => other !== result && other.path === result.path && Math.min(result.hi, other.hi) - Math.max(result.offset, other.offset) + 1 >= 0.5 * (result.hi - result.offset + 1);
			const soon = readResults.some((other) => overlap(other) && other.turn >= result.turn + 1 && other.turn <= Math.min(result.turn + 2, nextEdit));
			const later = readResults.some((other) => overlap(other) && other.turn >= result.turn + 3 && other.turn <= Math.min(result.turn + REREAD_WINDOW_TURNS, nextEdit));
			const bucket = stats(result.model).reread[group];
			bucket[size] += 1;
			if (soon) bucket[size === "packed" ? "packedSoon" : "nearSoon"] += 1;
			if (later) bucket[size === "packed" ? "packedLater" : "nearLater"] += 1;
		}
		for (const key of touched) stats(key).sessions += 1;
	}
	return models;
}

const rereadRow = (b) => (b.packed || b.near
	? {
			packed: { n: b.packed, soon: pct(b.packedSoon, b.packed), later: pct(b.packedLater, b.packed) },
			near: { n: b.near, soon: pct(b.nearSoon, b.near), later: pct(b.nearLater, b.near) },
		}
	: null);

export function summarizeScReport(models) {
	const rows = [];
	for (const m of models.values()) {
		const reread = { obs: rereadRow(m.reread.obs), noobs: rereadRow(m.reread.noobs) };
		if (m.cycles === 0 && !reread.obs && !reread.noobs) continue;
		const decided = m.applied + m.refused + m.fellThrough;
		const natural = Object.entries(m.commitReasons).filter(([reason]) => NATURAL_REASONS.has(reason)).reduce((sum, [, count]) => sum + count, 0);
		const reasons = Object.values(m.commitReasons).reduce((sum, count) => sum + count, 0);
		rows.push({
			model: m.model,
			sessions: m.sessions,
			cycles: { started: m.cycles, applied: m.applied, refused: m.refused, fellThrough: m.fellThrough, refusedRate: pct(m.refused, decided) },
			refusalReasons: m.refusalReasons,
			refusalFailures: m.refusalFailures,
			native: { discarded: m.discardedNative, supplied: m.suppliedNative },
			waits: {
				readyHeld: { count: m.readyWaitMs.length, p50Ms: percentile(m.readyWaitMs, 0.5), p90Ms: percentile(m.readyWaitMs, 0.9) },
				blocking: { count: m.fallbackMs.length, p50Ms: percentile(m.fallbackMs, 0.5), p90Ms: percentile(m.fallbackMs, 0.9), failed: m.fallbackFailed, reasons: m.fallbackReasons },
			},
			commitReasons: m.commitReasons,
			naturalBoundary: reasons ? { natural, total: reasons, rate: pct(natural, reasons) } : null,
			splitTurns: { count: m.split, of: m.compactions, rate: pct(m.split, m.compactions) },
			cutClass: m.cutClass,
			postTokens: { p50: percentile(m.postTokens, 0.5), p90: percentile(m.postTokens, 0.9) },
			summaryTokens: { p50: percentile(m.summaryTokens, 0.5), p90: percentile(m.summaryTokens, 0.9) },
			reads: { total: m.reads, repeated: m.repeatedReads, rate: pct(m.repeatedReads, m.reads) },
			reread,
		});
	}
	return rows.sort((a, b) => b.cycles.started - a.cycles.started || b.reads.total - a.reads.total);
}

const n = (value) => (value === null || value === undefined ? "-" : String(value));
const ms = (value) => {
	if (value === null || value === undefined) return "-";
	return value >= 60_000 ? `${round(value / 60_000, 1)}min` : `${round(value / 1000, 1)}s`;
};

export function renderScReport(rows) {
	const lines = [];
	for (const r of rows) {
		lines.push(`== ${r.model} (${r.sessions} sessions)`);
		if (r.cycles.started || r.summaryTokens.p50 !== null) {
			lines.push(`   cycles ${r.cycles.started} · applied ${r.cycles.applied} · refused ${r.cycles.refused} (${n(r.cycles.refusedRate)}%) · fellthrough ${r.cycles.fellThrough} · native discarded ${r.native.discarded} · supplied-to-native ${r.native.supplied}`);
			if (Object.keys(r.refusalReasons).length) lines.push(`   refusal reasons ${JSON.stringify(r.refusalReasons)}${Object.keys(r.refusalFailures).length ? ` failures ${JSON.stringify(r.refusalFailures)}` : ""}`);
			lines.push(`   waits: ready summary held before apply ${r.waits.readyHeld.count}× p50 ${ms(r.waits.readyHeld.p50Ms)} p90 ${ms(r.waits.readyHeld.p90Ms)} · blocking fallback ${r.waits.blocking.count}× p50 ${ms(r.waits.blocking.p50Ms)} p90 ${ms(r.waits.blocking.p90Ms)} failed ${r.waits.blocking.failed} ${JSON.stringify(r.waits.blocking.reasons)}`);
			lines.push(`   commit reasons ${JSON.stringify(r.commitReasons)} · natural boundary ${r.naturalBoundary ? `${r.naturalBoundary.rate}% (${r.naturalBoundary.natural}/${r.naturalBoundary.total})` : "-"}`);
			lines.push(`   split turns ${r.splitTurns.count}/${r.splitTurns.of} (${n(r.splitTurns.rate)}%) · cut classes ${JSON.stringify(r.cutClass)}`);
			lines.push(`   post-compaction context p50/p90 ${n(r.postTokens.p50)}/${n(r.postTokens.p90)} · summary tokens p50/p90 ${n(r.summaryTokens.p50)}/${n(r.summaryTokens.p90)}`);
		}
		if (r.reads.total) lines.push(`   reads ${r.reads.total} · repeated ${r.reads.repeated} (${n(r.reads.rate)}%)`);
		for (const group of ["obs", "noobs"]) {
			const row = r.reread[group];
			if (!row) continue;
			lines.push(`   OBS re-read [${group === "obs" ? "with pack" : "no pack"}]: >10KiB n=${row.packed.n} 1-2 turns ${n(row.packed.soon)}% 3-32 turns ${n(row.packed.later)}% · 7.5-10KiB n=${row.near.n} 1-2 turns ${n(row.near.soon)}% 3-32 turns ${n(row.near.later)}%`);
		}
	}
	return lines.join("\n");
}

const invokedDirectly = process.argv[1] ? resolve(process.argv[1]) === fileURLToPath(import.meta.url) : false;
if (invokedDirectly) {
	const args = process.argv.slice(2);
	const json = args.includes("--json");
	const sinceAt = args.indexOf("--since");
	const sinceMs = sinceAt >= 0 && args[sinceAt + 1] ? Date.parse(args[sinceAt + 1]) : 0;
	if (sinceAt >= 0 && !Number.isFinite(sinceMs)) {
		process.stderr.write("--since needs an ISO timestamp\n");
		process.exit(2);
	}
	const paths = args.filter((a, i) => !a.startsWith("--") && !(sinceAt >= 0 && i === sinceAt + 1));
	if (paths.length === 0) {
		process.stderr.write("usage: tsx scripts/sc-report.mjs <session-root | file.jsonl>... [--json]\n");
		process.exit(2);
	}
	const rows = summarizeScReport(buildScReport(await readSessions(paths, sinceMs)));
	process.stdout.write(json ? `${JSON.stringify(rows, null, 1)}\n` : `${renderScReport(rows)}\n`);
}
