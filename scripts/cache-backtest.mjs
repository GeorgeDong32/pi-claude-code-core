#!/usr/bin/env node
// Prefix-cache backtest over local pi session logs.
//
// A "prefix miss" is a provider request whose cacheRead dropped by half or more
// compared with the previous request of the same model in the same session
// while more than 10K tokens were sent uncached. Each miss is attributed to the
// custom entries that landed between the two requests (goal / modes events,
// compaction), so a module that moved the system prompt shows up as a cluster.
//
// Usage: node scripts/cache-backtest.mjs [--since YYYY-MM-DD] [--sessions <dir>]

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (name) => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
};
const ROOT = opt("--sessions") ?? join(homedir(), ".pi", "agent", "sessions");
const SINCE = opt("--since") ? Date.parse(opt("--since")) : NaN;

function walk(dir, out) {
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		const st = statSync(full);
		if (st.isDirectory()) walk(full, out);
		else if (name.endsWith(".jsonl")) out.push(full);
	}
	return out;
}

function ts(v) {
	if (v == null) return null;
	if (typeof v === "number") return v > 1e12 ? v / 1000 : v;
	const parsed = Date.parse(String(v));
	return Number.isNaN(parsed) ? null : parsed / 1000;
}

function* entries(path) {
	for (const line of readFileSync(path, "utf-8").split("\n")) {
		if (!line.trim()) continue;
		try {
			yield JSON.parse(line);
		} catch {
			// a torn last line is not worth aborting the scan
		}
	}
}

const files = walk(ROOT, []).sort();
const misses = [];
const pairs = [];

for (const path of files) {
	let prev = null;
	let between = new Map();
	const note = (key) => between.set(key, (between.get(key) ?? 0) + 1);
	for (const e of entries(path)) {
		const t = e.type;
		if (t === "custom" || t === "custom_message") {
			note(e.customType ?? "?");
			if (t === "custom" && e.customType === "pi-goal-state") {
				const d = e.data ?? {};
				note(`goal-status:${(d.goal ?? d).status}`);
			}
			continue;
		}
		if (t === "compaction") {
			note("<compaction>");
			continue;
		}
		if (t !== "message") continue;
		if (e.message?.role === "user") {
			prev = null;
			between = new Map();
			continue;
		}
		if (e.message?.role !== "assistant") continue;
		const u = e.message.usage ?? {};
		const c = u.cost ?? {};
		const cur = {
			in: u.input ?? 0,
			cr: u.cacheRead ?? 0,
			t: ts(e.message.timestamp),
			model: e.message.model,
			stop: e.message.stopReason,
			cIn: c.input ?? 0,
			cCr: c.cacheRead ?? 0,
			total: u.totalTokens ?? 0,
		};
		const miss = prev !== null && prev.cr > 20_000 && cur.cr < prev.cr / 2 && cur.in > 10_000;
		if (prev && prev.model === cur.model) {
			const gap = cur.t != null && prev.t != null ? cur.t - prev.t : null;
			// Within one run the system prompt and the tool list are fixed, so a miss
			// on the request after a tool result can only come from expiry or a
			// projection edit (compaction, observation-pack).
			if (gap != null && prev.stop === "toolUse") {
				pairs.push({ gap, miss, clean: !between.has("<compaction>") && ![...between.keys()].some((k) => k.startsWith("cc-tui/observation")) });
			}
			if (miss && !(SINCE && cur.t < SINCE / 1000)) {
				const pIn = cur.in ? cur.cIn / cur.in : 0;
				const pCr = cur.cr ? cur.cCr / cur.cr : prev.cr ? prev.cCr / prev.cr : 0;
				misses.push({
					session: path.slice(-40),
					model: cur.model,
					in: cur.in,
					prevCr: prev.cr,
					gap,
					extra: cur.in * (pIn - pCr),
					between: Object.fromEntries(between),
				});
			}
		}
		prev = cur;
		between = new Map();
	}
}

const usd = (v) => `$${v.toFixed(2)}`;
const group = (label, filter) => {
	const rows = misses.filter(filter);
	const cost = rows.reduce((s, r) => s + r.extra, 0);
	const tokens = rows.reduce((s, r) => s + r.in, 0);
	console.log(`${label.padEnd(44)} ${String(rows.length).padStart(5)}  ${usd(cost).padStart(8)}  ${(tokens / 1e6).toFixed(1)}M uncached tokens`);
	return rows;
};

console.log(`sessions scanned: ${files.length}  (misses after ${Number.isNaN(SINCE) ? "beginning" : opt("--since")})\n`);
console.log("prefix misses by what landed between the two requests");
group("all misses", () => true);
const goalRows = group("goal-related (any pi-goal entry between)", (r) => Object.keys(r.between).some((k) => k.startsWith("pi-goal")));
group("  completion / audit (pi-goal-audit-event)", (r) => "pi-goal-audit-event" in r.between);
group("  activation / focus (pi-goal-focus)", (r) => "pi-goal-focus" in r.between);
group("compaction between", (r) => "<compaction>" in r.between);
group("modes-related (pi-modes-event between, post-Lane-2)", (r) => "pi-modes-event" in r.between);
if (goalRows.length) {
	const worst = [...goalRows].sort((a, b) => b.extra - a.extra)[0];
	console.log(`\nworst single goal miss: ${usd(worst.extra)} (${worst.model}, ${(worst.in / 1000).toFixed(0)}K uncached, ${worst.session})`);
}

console.log(`\nTTL probe: miss rate by gap between a tool call and its follow-up request in one run (n=${pairs.filter((p) => p.clean).length} clean pairs; is expiry the cause?)`);
const buckets = [[0, 30], [30, 60], [60, 120], [120, 300], [300, 600], [600, 1200], [1200, 3600], [3600, 1e9]];
for (const [lo, hi] of buckets) {
	const rows = pairs.filter((p) => p.clean && p.gap >= lo && p.gap < hi);
	const m = rows.filter((p) => p.miss).length;
	if (rows.length) console.log(`  ${String(lo).padStart(5)}–${String(hi).padEnd(5)}s  n=${String(rows.length).padStart(6)}  miss ${(100 * m / rows.length).toFixed(1).padStart(5)}%`);
}
