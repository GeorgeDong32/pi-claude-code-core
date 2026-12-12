import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { coreBus, resetCoreBusForTests } from "../../../bus.ts";
import { setDiagSinkForTest } from "../../../../lib/diag.ts";
import createObservationPackExtension from "../index.ts";
import { createObservation, THRESHOLD_BYTES } from "../observation.ts";

const SESSION_ID = "sess-dedup";
const TEXT = "z".repeat(THRESHOLD_BYTES + 1024);

type Handler = (event: unknown, ctx: unknown) => Promise<unknown>;

function captureHandlers(): { fire: (event: string, payload: unknown, ctx: unknown) => Promise<unknown[]> } {
	const handlers = new Map<string, Handler[]>();
	const pi = {
		registerTool: () => {},
		on: (event: string, handler: Handler) => {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
		},
		registerCommand: () => {},
	} as unknown as ExtensionAPI;
	createObservationPackExtension({})(pi);
	return {
		fire: (event, payload, ctx) =>
			Promise.all((handlers.get(event) ?? []).map((handler) => handler(payload, ctx))),
	};
}

function largeToolResult(): Record<string, unknown> {
	return { role: "toolResult", toolCallId: "tc-dedup", toolName: "bash", isError: false, content: [{ type: "text", text: TEXT }] };
}

test("an observation file edited outside is reported once per session and keeps failing open on every LLM call", async () => {
	resetCoreBusForTests();
	const root = await mkdtemp(join(tmpdir(), "obs-dedup-"));
	const errors: string[] = [];
	const previousSink = setDiagSinkForTest((level, message) => {
		if (level === "error") errors.push(message);
	});
	try {
		const runtimeRoot = join(root, "observation-pack", SESSION_ID);
		const observation = createObservation(largeToolResult() as never, runtimeRoot);
		assert.ok(observation, "the tool result is large enough to pack");
		await mkdir(dirname(observation.filePath), { recursive: true });
		await writeFile(observation.filePath, "edited outside the projection");
		assert.notEqual((await readFile(observation.filePath)).length, observation.bytes);

		const { fire } = captureHandlers();
		const ctx = {
			cwd: root,
			hasUI: false,
			sessionManager: { getSessionId: () => SESSION_ID, getSessionDir: () => root, getSessionFile: () => "" },
		};
		const project = async () => {
			const [outcome] = await fire("context", { type: "context", messages: [largeToolResult()] }, ctx);
			return outcome as { messages: Array<{ content: Array<{ text: string }> }> };
		};

		for (let call = 1; call <= 5; call += 1) {
			const { messages } = await project();
			assert.equal(messages[0]!.content[0]!.text, TEXT, `LLM call ${call}: the full tool result still reaches the model`);
		}
		const failOpens = errors.filter((line) => line.startsWith("[observation-pack] fail-open for tool result: "));
		assert.equal(failOpens.length, 1, `one diagnostic per session, saw ${JSON.stringify(errors)}`);
		assert.match(failOpens[0]!, new RegExp(`size mismatch for ${observation.id}`));
		assert.equal(await readFile(observation.filePath, "utf8"), "edited outside the projection", "the edited file is never overwritten");
		assert.equal(coreBus().snapshot().observation, undefined, "no placeholder was counted");

		await fire("session_start", { reason: "new" }, ctx);
		assert.equal(errors.length, 1, "a session switch on its own logs nothing");
		await project();
		assert.equal(errors.filter((line) => line.includes("fail-open for tool result")).length, 2, "the next session reports it once more");
	} finally {
		setDiagSinkForTest(previousSink);
		resetCoreBusForTests();
		await rm(root, { recursive: true, force: true });
	}
});
