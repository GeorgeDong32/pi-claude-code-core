import assert from "node:assert/strict";
import test from "node:test";

import { parseBlockers } from "../goal-auditor.ts";

test("parseBlockers reads a CRLF report the same as an LF one (spec 2026-12-20 X3.2)", () => {
	const lf = "verdict\n\nBLOCKERS:\n- [B1] the gate is red\n- [B2] docs stale\n\nnext section\n";
	assert.deepEqual(parseBlockers(lf), ["the gate is red", "docs stale"]);
	assert.deepEqual(parseBlockers(lf.replace(/\n/g, "\r\n")), ["the gate is red", "docs stale"]);
	assert.deepEqual(parseBlockers("BLOCKERS:\r\n- (none)\r\n"), []);
});
