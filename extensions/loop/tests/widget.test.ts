import assert from "node:assert/strict";
import test from "node:test";

import { visibleWidth } from "@earendil-works/pi-tui";
import { renderLoopWidgetLines, loopStatusText, formatEta, formatWidgetEta, createLoopUi } from "../widget.ts";
import { job } from "./support/harness.ts";

const theme = {
	fg: (_c: string, s: string) => s,
	bold: (s: string) => s,
} as never;

test("formatEta buckets the remaining time", () => {
	const now = 10_000_000;
	assert.equal(formatEta(now + 5_000, now), "<1m");
	assert.equal(formatEta(now + 4 * 60_000, now), "4m");
	assert.equal(formatEta(now + 90 * 60_000, now), "1h30m");
	assert.equal(formatEta(now + 121 * 60_000, now), "2h1m");
	assert.equal(formatEta(null, now), "");
});

test("formatEta rounds at minute granularity without 60m / Hh60m / 23h60m", () => {
	const now = 1_000_000;
	assert.equal(formatEta(now + 60_000, now), "1m");
	assert.equal(formatEta(now + 3_599_000, now), "1h", "59m59s rolls up to 1h");
	assert.equal(formatEta(now + 7_199_000, now), "2h", "1h59m59s rolls up to 2h");
	assert.equal(formatEta(now + 86_399_000, now), "1d", "23h59m59s rolls up to 1d");
	assert.equal(formatEta(now + 3_600_000, now), "1h");
	assert.equal(formatEta(now + 5_400_000, now), "1h30m");
	assert.equal(formatEta(now + 86_400_000, now), "1d");
});

test("formatWidgetEta counts seconds under an hour and delegates above", () => {
	const now = 1_000_000;
	assert.equal(formatWidgetEta(now + 30_000, now), "30s");
	assert.equal(formatWidgetEta(now, now), "due");
	assert.equal(formatWidgetEta(now + 999, now), "1s");
	assert.equal(formatWidgetEta(now + 60_000, now), "1m");
	assert.equal(formatWidgetEta(now + 252_000, now), "4m12s");
	assert.equal(formatWidgetEta(now + 3_599_000, now), "59m59s");
	assert.equal(formatWidgetEta(now + 3_600_000, now), "1h");
	assert.equal(formatWidgetEta(now + 7_199_000, now), "2h");
	assert.equal(formatWidgetEta(null, now), "");
});

test("loopStatusText: active shows a next eta; paused shows a count; empty is undefined", () => {
	const now = 100_000;
	const active = job({ nextFireAt: now + 240_000 });
	assert.equal(loopStatusText([active], now), "⟳ 1 loop · next 4m");
	assert.ok(loopStatusText([job({ nextFireAt: now + 240_000 }), job({ id: "lp-2", nextFireAt: now + 600_000 })], now)!.includes("2 loops"));
	const paused = job({ status: "paused" });
	assert.equal(loopStatusText([paused], now), "◐ 1 loop paused");
	assert.equal(loopStatusText([paused, job({ id: "lp-2", status: "paused" })], now), "◐ 2 loops paused");
	assert.equal(loopStatusText([], now), undefined);
});

test("renderLoopWidgetLines: a single job is a schedule line plus a prompt preview line", () => {
	const now = 100_000;
	const lines = renderLoopWidgetLines([job({ prompt: "check today's PR", nextFireAt: now + 252_000 })], theme, 80, now);
	assert.equal(lines.length, 3);
	assert.ok(lines[0]!.includes("Loop"));
	assert.ok(lines[0]!.includes("1 active"));
	assert.ok(lines[1]!.includes("lp-1"));
	assert.ok(lines[1]!.includes("every 5m"));
	assert.ok(lines[1]!.includes("4m12s"));
	assert.ok(lines[2]!.startsWith("└─") && lines[2]!.includes("check today's PR"));
});

test("renderLoopWidgetLines: multiple jobs append the prompt preview to each row", () => {
	const now = 100_000;
	const jobs = [job({ prompt: "alpha task", nextFireAt: now + 240_000 }), job({ id: "lp-2", prompt: "beta task", nextFireAt: now + 300_000 })];
	const lines = renderLoopWidgetLines(jobs, theme, 120, now);
	assert.equal(lines.length, 3);
	assert.ok(lines[1]!.includes("alpha task"));
	assert.ok(lines[2]!.includes("beta task"));
});

test("renderLoopWidgetLines: a paused job shows its pause reason", () => {
	const now = 100_000;
	const lines = renderLoopWidgetLines([job({ status: "paused", pauseReason: "interrupted by user" })], theme, 120, now);
	assert.ok(lines[1]!.includes("interrupted by user"));
});

test("renderLoopWidgetLines: >3 jobs collapse to 3 rows plus a +N hint", () => {
	const now = 100_000;
	const jobs = [1, 2, 3, 4, 5].map((i) => job({ id: `lp-${i}`, nextFireAt: now + i * 60_000 }));
	const lines = renderLoopWidgetLines(jobs, theme, 120, now);
	assert.equal(lines.length, 5, "heading + 3 job rows + 1 more row");
	assert.ok(lines.at(-1)!.includes("+2 more · run /loop to manage"));
});

test("renderLoopWidgetLines: all-paused heading uses the warning mark and shows runs", () => {
	const now = 100_000;
	const lines = renderLoopWidgetLines([job({ status: "paused", runCount: 3, maxRuns: 10 })], theme, 120, now);
	assert.ok(lines[0]!.includes("◐"));
	assert.ok(lines[0]!.includes("paused"));
	assert.ok(lines[1]!.includes("3/10"));
});

test("renderLoopWidgetLines: 40 columns never overflow", () => {
	const now = 100_000;
	const wide = "x".repeat(120);
	const jobs = [job({ prompt: wide, schedule: "every 5m", nextFireAt: now + 240_000 }), job({ id: "lp-2", prompt: wide, schedule: "0 9 * * 1-5", nextFireAt: now + 3_600_000 })];
	const lines = renderLoopWidgetLines(jobs, theme, 40, now);
	for (const line of lines) assert.ok(visibleWidth(line) <= 40, `line too wide: ${visibleWidth(line)}`);
});

test("renderLoopWidgetLines: empty input renders nothing", () => {
	assert.deepEqual(renderLoopWidgetLines([], theme, 80, 0), []);
});

test("createLoopUi: sync mounts widget + status; empty clears both; no UI is a no-op", () => {
	const calls: Array<{ fn: string; key: string; value: unknown }> = [];
	const makeCtx = (hasUI: boolean) => ({
		hasUI,
		ui: {
			setWidget: (key: string, value: unknown) => calls.push({ fn: "setWidget", key, value }),
			setStatus: (key: string, value: unknown) => calls.push({ fn: "setStatus", key, value }),
		},
	}) as never;
	const jobs: ReturnType<typeof job>[] = [];
	const ui = createLoopUi(() => jobs);
	ui.sync(makeCtx(true));
	assert.ok(calls.some((c) => c.fn === "setWidget" && c.key === "loop" && c.value === undefined), "empty jobs unmount the widget");
	assert.ok(calls.some((c) => c.fn === "setStatus" && c.key === "loop" && c.value === undefined), "empty jobs clear the status slot");

	calls.length = 0;
	jobs.push(job({ nextFireAt: Date.now() + 240_000 }));
	ui.sync(makeCtx(true));
	assert.ok(calls.some((c) => c.fn === "setWidget" && c.key === "loop" && typeof c.value === "function"), "widget factory mounted");
	assert.ok(calls.some((c) => c.fn === "setStatus" && c.key === "loop" && String(c.value).includes("⟳")), "status slot painted");

	calls.length = 0;
	ui.sync(makeCtx(false));
	assert.equal(calls.length, 0, "no-UI contexts never touch the ui surface");

	ui.stop();
	ui.dispose();
});
