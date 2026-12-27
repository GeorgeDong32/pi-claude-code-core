// Smart Compaction backtest report, per session model: compute/apply latency,
// snapshot reuse, compaction intervals, cold/hot ratio, summary sizes, commit
// reasons and suggested thresholds.
// Usage: pnpm exec tsx scripts/sc-report.mjs <session-root | file.jsonl>... [--json]
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export const FORCE_MARGIN_TOKENS = 12_000;
export const DEFAULT_COMPUTE_GROWTH_TOKENS = 17_000;

async function sessionFiles(path, seen) {
	const absolute = resolve(path);
	if (seen.has(absolute)) return [];
	seen.add(absolute);
	const info = await stat(absolute);
	if (info.isFile()) return absolute.endsWith(".jsonl") ? [absolute] : [];
	if (!info.isDirectory()) return [];
	const files = [];
	for (const entry of await readdir(absolute, { withFileTypes: true })) {
		if (entry.isDirectory() || entry.isFile()) files.push(...await sessionFiles(resolve(absolute, entry.name), seen));
	}
	return files;
}

export async function readSessions(paths) {
	const seen = new Set();
	const sessions = [];
	for (const path of paths) {
		for (const file of await sessionFiles(path, seen)) {
			const entries = [];
			const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
			for await (const line of lines) {
				if (!line.trim()) continue;
				try { entries.push(JSON.parse(line)); } catch { /* torn tail */ }
			}
			sessions.push({ file, entries });
		}
	}
	return sessions;
}

export function percentile(values, p) {
	const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
	if (sorted.length === 0) return null;
	return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))];
}

const round = (value, digits = 0) => (value === null || value === undefined ? null : Math.round(value * 10 ** digits) / 10 ** digits);
const ceilTo = (value, step) => (value === null || value === undefined ? null : Math.ceil(value / step) * step);

function emptyStats(model) {
	return {
		model, cycles: 0, applied: 0, refused: 0, fellThrough: 0, suppliedToNative: 0, fallbacks: 0, softAccepted: 0,
		computeMs: [], applyMs: [], waitedMs: [], turnsBetween: [], tokensBetween: [], msBetween: [],
		summaryTokens: [], keptTokens: [], regionTokens: [], postRatio: [], coldTokens: [], hotTokens: [], ratios: [],
		commitReasons: {}, tn: [],
	};
}

/** Attributes every cycle to the model the session had when its compute started. */
export function buildScReport(sessions) {
	const models = new Map();
	const stats = (key) => {
		if (!models.has(key)) models.set(key, emptyStats(key));
		return models.get(key);
	};
	for (const { entries } of sessions) {
		// An applied cycle is recorded from its phase row; the outcome row and the compaction
		// entry that follow enrich it with compute time, soft-accept and summary size.
		const recordApplied = (cycle, m) => {
			if (cycle.applied) return cycle.applied;
			const appliedPhase = cycle.appliedPhase ?? {};
			cycle.applied = { tokensBefore: appliedPhase.tokens ?? cycle.readyTokens, tokensAfter: appliedPhase.estPostTokens ?? null, tn: appliedPhase.tn ?? cycle.tn ?? null, computeMs: NaN, summaryChars: null, soft: false };
			appliedOrder.push(cycle);
			m.keptTokens.push(cycle.applied.tokensAfter ?? NaN);
			m.regionTokens.push((cycle.applied.tokensBefore ?? NaN) - (cycle.applied.tokensAfter ?? NaN));
			if (cycle.applied.tokensBefore !== null && cycle.applied.tokensAfter !== null && cycle.applied.tn) m.postRatio.push(cycle.applied.tokensAfter / cycle.applied.tn);
			if (cycle.applied.tn) m.tn.push(cycle.applied.tn);
			return cycle.applied;
		};
		const cycles = new Map();
		const proposalToCycle = new Map();
		const unpairedApplied = [];
		const unpairedOutcomes = new Map();
		const appliedOrder = [];
		let lastAppliedAwaitingSummary = null;
		let model = "unknown";
		let userTurns = 0;
		let pendingUsages = [];
		let lastApplied = null;
		for (const entry of entries) {
			if (entry.type === "model_change" && typeof entry.modelId === "string") model = `${entry.provider ?? "?"}/${entry.modelId}`;
			if (entry.type === "message" && entry.message?.role === "user") userTurns += 1;
			if (entry.type === "compaction" && lastAppliedAwaitingSummary) {
				lastAppliedAwaitingSummary.applied.summaryChars = typeof entry.summary === "string" ? entry.summary.length : 0;
				lastAppliedAwaitingSummary.summarySeen = true;
				lastAppliedAwaitingSummary = null;
			}
			if (entry.type === "usage" && entry.kind === "compaction") pendingUsages.push(entry);
			if (entry.type !== "custom") continue;
			const row = entry.data ?? {};
			const m = stats(model);
			if (entry.customType === "cc-core-compaction") {
				// Outcome rows carry a proposal id when the controller wrote one; otherwise they
				// pair with the phase-applied cycle that has no outcome yet, in either arrival order.
				const cycle = row.proposalId ? proposalToCycle.get(row.proposalId) : unpairedApplied.shift();
				if (row.origin === "precompute" && row.outcome === "refused") m.refused += 1;
				if (row.origin === "precompute" && row.outcome === "fell-through") m.fellThrough += 1;
				if (row.outcome === "supplied") m.suppliedToNative += 1;
				if (row.outcome === "applied" && row.origin === "precompute") {
					const target = cycle ?? unpairedApplied.shift();
					if (target) {
						const applied = recordApplied(target, stats(target.model));
						applied.computeMs = row.computeMs ?? applied.computeMs;
						applied.soft = Boolean(row.softAccepted);
						if (row.summaryChars !== undefined) applied.summaryChars = row.summaryChars;
					} else unpairedOutcomes.set(row.proposalId ?? `pending-${unpairedOutcomes.size}`, row);
				}
				continue;
			}
			if (entry.customType !== "cc-core-compaction-metrics") continue;
			if (row.event === "compute-start" && row.cycleId) {
				cycles.set(row.cycleId, { model, tokensBefore: row.tokens ?? null, startAt: row.at ?? entry.timestamp, readyAt: null, readyTokens: row.tokens ?? null, usages: pendingUsages.splice(0), applied: null, appliedPhase: null, userTurnsAtApply: 0 });
				m.cycles += 1;
			}
			const cycle = row.cycleId ? cycles.get(row.cycleId) : undefined;
			if (cycle && row.event === "compute-ready") {
				cycle.readyAt = row.at ?? entry.timestamp;
				cycle.readyTokens = row.tokens ?? cycle.readyTokens;
				cycle.usages.push(...pendingUsages.splice(0));
			}
			if (row.event === "fallback-start") m.fallbacks += 1;
			if (row.event === "proposal" && row.proposalId && cycle) {
				cycle.tn = row.tn ?? cycle.tn;
				proposalToCycle.set(row.proposalId, cycle);
			}
			if (row.event === "proposal" && row.commitReason) m.commitReasons[row.commitReason] = (m.commitReasons[row.commitReason] ?? 0) + 1;
			if (row.event === "applied" && cycle) {
				cycle.appliedPhase = row;
				cycle.tn = row.tn ?? cycle.tn;
				cycle.userTurnsAtApply = userTurns;
				m.applied += 1;
				const applied = recordApplied(cycle, m);
				const outcomeKey = row.proposalId && unpairedOutcomes.has(row.proposalId) ? row.proposalId : [...unpairedOutcomes.keys()].shift();
				const outcome = outcomeKey === undefined ? undefined : unpairedOutcomes.get(outcomeKey);
				if (outcome) {
					unpairedOutcomes.delete(outcomeKey);
					applied.computeMs = outcome.computeMs ?? applied.computeMs;
					applied.soft = Boolean(outcome.softAccepted);
					if (outcome.summaryChars !== undefined) applied.summaryChars = outcome.summaryChars;
				}
				if (!cycle.summarySeen) lastAppliedAwaitingSummary = cycle;
				m.applyMs.push(row.elapsedMs ?? NaN);
				if (cycle.readyAt !== null) m.waitedMs.push((row.at ?? entry.timestamp) - cycle.readyAt);
				if (lastApplied && lastApplied !== cycle) {
					m.turnsBetween.push(cycle.userTurnsAtApply - lastApplied.userTurnsAtApply);
					m.msBetween.push((cycle.startAt - lastApplied.startAt) / 1000);
					m.tokensBetween.push((cycle.tokensBefore ?? NaN) - (lastApplied.applied?.tokensAfter ?? NaN));
				}
				lastApplied = cycle;
			}
		}
		// Cold/hot: the summary call's tokens versus the context it kept off the wire until the next compaction.
		for (const cycle of appliedOrder) {
			const m = stats(cycle.model);
			if (Number.isFinite(cycle.applied.computeMs)) m.computeMs.push(cycle.applied.computeMs);
			if (cycle.applied.summaryChars !== null) m.summaryTokens.push(Math.ceil(cycle.applied.summaryChars / 4));
			if (cycle.applied.soft) m.softAccepted += 1;
		}
		for (let i = 0; i < appliedOrder.length; i += 1) {
			const cycle = appliedOrder[i];
			const m = stats(cycle.model);
			const cold = cycle.usages.reduce((sum, u) => sum + (u.usage?.input ?? 0) + (u.usage?.output ?? 0) + (u.usage?.cacheRead ?? 0), 0);
			if (cold === 0) continue;
			const resends = Math.max(1, (appliedOrder[i + 1]?.userTurnsAtApply ?? userTurns) - cycle.userTurnsAtApply);
			const hot = ((cycle.applied.tokensBefore ?? 0) - (cycle.applied.tokensAfter ?? 0)) * resends;
			m.coldTokens.push(cold);
			m.hotTokens.push(hot);
			m.ratios.push(hot / cold);
		}
	}
	return models;
}

export function summarizeScReport(models) {
	const rows = [];
	for (const m of models.values()) {
		const decided = m.applied + m.refused + m.fellThrough;
		const tn = percentile(m.tn, 0.5);
		rows.push({
			model: m.model,
			cycles: m.cycles,
			applied: m.applied,
			refused: m.refused,
			fellThrough: m.fellThrough,
			suppliedToNative: m.suppliedToNative,
			fallbacks: m.fallbacks,
			softAccepted: m.softAccepted,
			reuseRate: decided ? round(m.applied / decided, 3) : null,
			computeMs: { p50: percentile(m.computeMs, 0.5), p90: percentile(m.computeMs, 0.9) },
			applyMs: { p50: percentile(m.applyMs, 0.5), p90: percentile(m.applyMs, 0.9) },
			waitedMs: { p50: percentile(m.waitedMs, 0.5), p90: percentile(m.waitedMs, 0.9) },
			interval: { turnsP50: percentile(m.turnsBetween, 0.5), tokensP50: percentile(m.tokensBetween, 0.5), minutesP50: round(percentile(m.msBetween, 0.5) === null ? null : percentile(m.msBetween, 0.5) / 60, 1) },
			summaryTokens: { p50: percentile(m.summaryTokens, 0.5), p90: percentile(m.summaryTokens, 0.9) },
			keptTokens: { p50: percentile(m.keptTokens, 0.5), p90: percentile(m.keptTokens, 0.9) },
			regionTokensP50: percentile(m.regionTokens, 0.5),
			postRatioP90: round(percentile(m.postRatio, 0.9), 3),
			coldHot: { coldP50: percentile(m.coldTokens, 0.5), hotP50: percentile(m.hotTokens, 0.5), ratioP50: round(percentile(m.ratios, 0.5), 2), ratioP90: round(percentile(m.ratios, 0.9), 2) },
			commitReasons: m.commitReasons,
			suggested: tn
				? {
						summaryTokenEstimate: ceilTo(percentile(m.summaryTokens, 0.9), 1000),
						targetPostRatio: round(Math.max(0.3, Math.min(0.6, Math.ceil((percentile(m.postRatio, 0.9) ?? 0.45) * 20) / 20)), 2),
						precomputeRatio: round(Math.min(0.92, 1 - (DEFAULT_COMPUTE_GROWTH_TOKENS + 10_000) / tn), 3),
						applyRatio: round(1 - FORCE_MARGIN_TOKENS / tn, 3),
					}
				: null,
		});
	}
	return rows.sort((a, b) => b.cycles - a.cycles);
}

export function renderScReport(rows) {
	const lines = [];
	const n = (value) => (value === null || value === undefined ? "-" : String(value));
	for (const r of rows) {
		lines.push(`== ${r.model}: ${r.cycles} cycles · applied ${r.applied} · refused ${r.refused} · fell-through ${r.fellThrough} · supplied-to-native ${r.suppliedToNative} · fallbacks ${r.fallbacks} · soft-accepted ${r.softAccepted} · reuse ${n(r.reuseRate)}`);
		lines.push(`   compute ms p50/p90 ${n(r.computeMs.p50)}/${n(r.computeMs.p90)} · apply ms p50/p90 ${n(r.applyMs.p50)}/${n(r.applyMs.p90)} · ready→applied wait ms p50/p90 ${n(r.waitedMs.p50)}/${n(r.waitedMs.p90)}`);
		lines.push(`   interval p50: ${n(r.interval.turnsP50)} turns · ${n(r.interval.tokensP50)} tokens · ${n(r.interval.minutesP50)} min`);
		lines.push(`   summary tokens p50/p90 ${n(r.summaryTokens.p50)}/${n(r.summaryTokens.p90)} · kept p50/p90 ${n(r.keptTokens.p50)}/${n(r.keptTokens.p90)} · region p50 ${n(r.regionTokensP50)} · post ratio p90 ${n(r.postRatioP90)}`);
		lines.push(`   cold/hot (summary-call tokens vs resend tokens saved): cold p50 ${n(r.coldHot.coldP50)} · hot p50 ${n(r.coldHot.hotP50)} · ratio p50/p90 ${n(r.coldHot.ratioP50)}/${n(r.coldHot.ratioP90)}`);
		lines.push(`   commit reasons ${JSON.stringify(r.commitReasons)}`);
		if (r.suggested) lines.push(`   suggested thresholds: ${JSON.stringify(r.suggested)}`);
	}
	return lines.join("\n");
}

const invokedDirectly = process.argv[1] ? resolve(process.argv[1]) === fileURLToPath(import.meta.url) : false;
if (invokedDirectly) {
	const args = process.argv.slice(2);
	const json = args.includes("--json");
	const paths = args.filter((a) => !a.startsWith("--"));
	if (paths.length === 0) {
		process.stderr.write("usage: tsx scripts/sc-report.mjs <session-root | file.jsonl>... [--json]\n");
		process.exit(2);
	}
	const rows = summarizeScReport(buildScReport(await readSessions(paths)));
	process.stdout.write(json ? `${JSON.stringify(rows, null, 1)}\n` : `${renderScReport(rows)}\n`);
}
