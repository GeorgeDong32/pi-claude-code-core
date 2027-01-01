import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { mkdirSync } from "node:fs";
import { GoalLedgerContext, goalLedgerPath, readGoalLedger } from "../goal-ledger.ts";

const dir = mkdtempSync(join(tmpdir(), "ledger-live-"));
after(() => rmSync(dir, { recursive: true, force: true }));

function ctxFor(name: string): GoalLedgerContext {
	const cwd = join(dir, name);
	mkdirSync(join(cwd, ".pi", "goals"), { recursive: true });
	return { cwd };
}

const ev = (goalId: string) =>
	JSON.stringify({ type: "goal_created", at: new Date().toISOString(), goalId, objective: "o", autoContinue: true }) + "\n";

describe("goal-ledger live JSONL read (cherry-batch1 B2-9)", () => {
	it("a torn tail (another process mid-append) is dropped, not thrown; the prefix survives", () => {
		const ctx = ctxFor("case-b");
		writeFileSync(goalLedgerPath(ctx), ev("g1") + '{"type":"goal_created","at":"2026');
		const r = readGoalLedger(ctx);
		assert.equal(r.events.length, 1);
	});

	it("bad lines count as malformed alongside parse failures; valid lines survive", () => {
		const ctx = ctxFor("case-c");
		writeFileSync(goalLedgerPath(ctx), ev("g1") + "garbage line\n" + ev("g3"));
		const r = readGoalLedger(ctx);
		assert.ok(r.events.length >= 1);
		assert.ok(r.malformed >= 1);
	});

	it("a vanished ledger (first read, file not created) is an empty result, never a throw", () => {
		const r = readGoalLedger(ctxFor("case-d"));
		assert.equal(r.events.length, 0);
		assert.equal(r.malformed, 0);
	});

	it("a symlinked ledger fails closed (empty result + cache drop), never followed", () => {
		const ctx = ctxFor("case-e");
		const elsewhere = join(dir, "elsewhere.jsonl");
		writeFileSync(elsewhere, ev("g9"));
		symlinkSync(elsewhere, goalLedgerPath(ctx));
		const r = readGoalLedger(ctx);
		assert.equal(r.events.length, 0);
		assert.equal(r.malformed, 0);
	});
});
