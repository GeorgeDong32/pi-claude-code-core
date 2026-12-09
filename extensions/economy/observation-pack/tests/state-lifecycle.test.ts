import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { resetCoreBusForTests } from "../../../bus.ts";
import { createObservationPackExtension, observationRootsFor, type ObservationRoots } from "../index.ts";

type Handler = (event: unknown, ctx: unknown) => Promise<unknown> | void;

function capture(root: string, observationPack = createObservationPackExtension({})) {
	const handlers = new Map<string, Handler[]>();
	const pi = {
		registerTool: () => {},
		on: (event: string, handler: Handler) => {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
		},
		registerCommand: () => {},
	} as unknown as ExtensionAPI;
	observationPack(pi as ExtensionAPI);
	const ctx = {
		cwd: root,
		hasUI: false,
		sessionManager: { getSessionId: () => "sess-lc", getSessionDir: () => root, getSessionFile: () => "" },
	};
	const emit = async (event: string, payload: unknown = {}): Promise<unknown> => {
		let result: unknown;
		for (const handler of handlers.get(event) ?? []) result = await handler(payload, ctx);
		return result;
	};
	return { handlers, emit, ctx };
}

function largeResult(text: string, toolCallId: string): unknown {
	return { role: "toolResult", toolCallId, toolName: "bash", isError: false, content: [{ type: "text", text }] };
}

async function runRounds(emit: (event: string, payload?: unknown) => Promise<unknown>, message: unknown, rounds: number) {
	let last: unknown;
	for (let i = 0; i < rounds; i += 1) last = await emit("context", { messages: [{ role: "assistant", content: [] }, message] });
	return last;
}

test("MEM-03: session lifecycle events empty the projection state and the ledger cache", async () => {
	const root = await mkdtemp(join(tmpdir(), "obp-lifecycle-"));
	const { emit, handlers } = capture(root);
	for (const event of ["session_start", "session_shutdown", "session_compact"]) {
		assert.ok(handlers.get(event)?.length === 1, `${event} handler registered`);
	}
	assert.equal(handlers.get("session_tree"), undefined, "tree navigation keeps the send counts — only a new/shut-down session resets");
	const message = largeResult("q".repeat(11 * 1024), "tc-lc");
	await runRounds(emit, message, 3);
	const replaced = await runRounds(emit, message, 1);
	assert.ok(JSON.stringify(replaced).includes("large tool result replaced"), "the result is projected away after FULL_SENDS");
	await emit("session_tree", { newLeafId: "x", oldLeafId: "y" });
	const afterTree = await runRounds(emit, message, 1);
	assert.ok(JSON.stringify(afterTree).includes("large tool result replaced"), "tree navigation does not reset the counts");
	await emit("session_shutdown", { reason: "new" });
	const afterReset = await runRounds(emit, message, 1);
	assert.ok(!JSON.stringify(afterReset).includes("large tool result replaced"), "a shut-down session sends the full result again, like a reload would");
	await emit("session_shutdown", { reason: "quit" });
	resetCoreBusForTests();
});

test("MEM-03: after a compaction only entries outside the new window are pruned", async () => {
	const root = await mkdtemp(join(tmpdir(), "obp-prune-"));
	const { emit } = capture(root);
	const kept = largeResult("k".repeat(11 * 1024), "tc-kept");
	const gone = largeResult("g".repeat(11 * 1024), "tc-gone");
	for (let i = 0; i < 3; i += 1) await emit("context", { messages: [{ role: "assistant", content: [] }, gone, { role: "assistant", content: [] }, kept] });
	await emit("session_compact", { reason: "threshold" });
	await emit("context", { messages: [{ role: "assistant", content: [] }, kept] });
	const again = await emit("context", { messages: [{ role: "assistant", content: [] }, kept] });
	const text = JSON.stringify(again);
	assert.ok(text.includes("large tool result replaced"), "the kept entry is still replaced — its send count survived the prune");
	assert.ok(text.includes("tc-kept"));
	resetCoreBusForTests();
});

test("observation roots stay per session (unchanged)", () => {
	const { ctx } = capture("/t");
	assert.deepEqual(observationRootsFor(ctx as never), { root: "/t/observation-pack/sess-lc" } as ObservationRoots);
});
