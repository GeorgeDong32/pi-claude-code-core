import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { coreBus, resetCoreBusForTests } from "../../../bus.ts";
import createActionFusion from "../index.ts";

function fakeCtx(cwd: string): never {
	const sessionManager = new Proxy(
		{ getSessionId: () => "fus-count-session", getSessionDir: () => "", getSessionFile: () => "" },
		{
			get(target, prop) {
				if (typeof prop === "string" && prop in target) return (target as Record<string, unknown>)[prop];
				return () => undefined;
			},
		},
	);
	return { cwd, hasUI: false, sessionManager } as never;
}

test("a fused edit with a succeeding then_run publishes fusedCount on the bus", async () => {
	resetCoreBusForTests();
	const dir = await mkdtemp(join(tmpdir(), "fus-count-"));
	const file = join(dir, "counter.txt");
	await writeFile(file, "old\n", "utf8");

	const definitions: Array<Record<string, unknown>> = [];
	const pi = {
		registerTool: (definition: Record<string, unknown>) => {
			definitions.push(definition);
		},
		getAllTools: () => [] as never[],
		on: () => {},
		registerCommand: () => {},
	} as unknown as ExtensionAPI;

	createActionFusion({ bashOptions: {} as never })(pi);
	assert.deepEqual(definitions.map((d) => d.name), ["edit"], "action-fusion overrides edit only; write stays the pi builtin");
	const edit = definitions.find((d) => d.name === "edit") as unknown as {
		parameters: { properties: Record<string, unknown> };
		execute: (id: string, input: Record<string, unknown>, signal: undefined, onUpdate: undefined, ctx: never) => Promise<{ content: Array<{ type: string; text?: string }>; details?: unknown }>;
	};
	assert.ok("then_run" in edit.parameters.properties, "schema carries then_run");

	const result = await edit.execute(
		"tc-count",
		{ path: file, edits: [{ oldText: "old", newText: "new content" }], then_run: { command: `cat ${file}` } },
		undefined,
		undefined,
		fakeCtx(dir),
	);
	assert.ok(result.content.some((b) => b.type === "text" && (b.text ?? "").includes("[then_run:succeeded]")));
	assert.equal((result.details as { thenRun?: string } | undefined)?.thenRun, "succeeded");
	assert.equal(coreBus()?.snapshot().fusion?.fusedCount, 1);
	resetCoreBusForTests();
});

test("a plain edit without then_run does not count", async () => {
	resetCoreBusForTests();
	const dir = await mkdtemp(join(tmpdir(), "fus-plain-"));
	const file = join(dir, "plain.txt");
	await writeFile(file, "plain\n", "utf8");

	const definitions: Array<Record<string, unknown>> = [];
	const pi = {
		registerTool: (definition: Record<string, unknown>) => {
			definitions.push(definition);
		},
		getAllTools: () => [] as never[],
		on: () => {},
		registerCommand: () => {},
	} as unknown as ExtensionAPI;

	createActionFusion({ bashOptions: {} as never })(pi);
	const edit = definitions.find((d) => d.name === "edit") as unknown as {
		execute: (id: string, input: Record<string, unknown>, signal: undefined, onUpdate: undefined, ctx: never) => Promise<{ content: Array<{ type: string; text?: string }> }>;
	};
	assert.ok(edit, "fused edit tool registered");
	await edit.execute("tc-plain", { path: file, edits: [{ oldText: "plain", newText: "plain, edited" }] }, undefined, undefined, fakeCtx(dir));
	assert.equal(coreBus()?.snapshot().fusion, undefined, "no fusion patch published");
	resetCoreBusForTests();
});
