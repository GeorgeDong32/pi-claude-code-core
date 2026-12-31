import { describe, expect, it, beforeEach, vi } from "vitest";

const readCalls: string[] = [];
vi.mock("node:fs", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:fs")>();
	const wrapped = ((...args: Parameters<typeof actual.readFileSync>) => {
		readCalls.push(String(args[0]));
		return actual.readFileSync(...args);
	}) as typeof actual.readFileSync;
	return { ...actual, readFileSync: wrapped };
});
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRulesExtension } from "../../extensions/rules/index.ts";
import { FakeHost, clearCoreGlobals, snapshotCoreGlobals } from "../contracts/fake-host.ts";

let _globalsSnapshot: Record<string, unknown>;
let project: string;

beforeEach(() => {
	_globalsSnapshot = snapshotCoreGlobals();
	clearCoreGlobals();
	project = mkdtempSync(join(tmpdir(), "rules-read-"));
	readCalls.length = 0;
	return () => rmSync(project, { recursive: true, force: true });
});

const GLOB_RULE = `---
name: ts-conventions
description: TypeScript style
globs:
  - "src/**/*.ts"
---
Use strict TypeScript idioms.`;
const ALWAYS_RULE = `---
name: always-on
---
Always inline.`;

function ruleReads(): number {
	return readCalls.filter((p) => p.startsWith(project) && p.endsWith(".md")).length;
}

describe("W-M3: rules read each rule file once per render", () => {
	it("before_agent_start renders with one read per rule file; tool_call activation reuses the glob subset without re-reading", async () => {
		mkdirSync(join(project, ".pi", "rules"), { recursive: true });
		writeFileSync(join(project, ".pi", "rules", "ts.md"), GLOB_RULE);
		writeFileSync(join(project, ".pi", "rules", "always.md"), ALWAYS_RULE);
		const host = new FakeHost();
		createRulesExtension()(host.asPi());
		const ctx = host.makeCtx({ cwd: project, ui: true });
		await host.fire("session_start", {}, ctx);
		await host.fire("before_agent_start", { systemPrompt: "base" }, ctx);
		expect(ruleReads()).toBe(2);
		await host.fire("tool_call", { toolName: "edit", input: { path: join(project, "src/a.ts") } }, ctx);
		expect(ruleReads()).toBe(2);
		const activations = host.sentMessages.filter((m) => m.message.customType === "pi-rules-activate");
		expect(activations).toHaveLength(1);
		expect((activations[0]!.message as { content?: string }).content).toContain("Use strict TypeScript idioms.");
		await host.fire("tool_call", { toolName: "read", input: { path: join(project, "docs/x.md") } }, ctx);
		expect(ruleReads()).toBe(2);
	});

	it("a tool_call before any render still activates from a single render pass", async () => {
		mkdirSync(join(project, ".pi", "rules"), { recursive: true });
		writeFileSync(join(project, ".pi", "rules", "ts.md"), GLOB_RULE);
		const host = new FakeHost();
		createRulesExtension()(host.asPi());
		const ctx = host.makeCtx({ cwd: project, ui: true });
		await host.fire("session_start", {}, ctx);
		await host.fire("tool_call", { toolName: "edit", input: { path: join(project, "src/a.ts") } }, ctx);
		expect(ruleReads()).toBe(1);
		expect(host.sentMessages.filter((m) => m.message.customType === "pi-rules-activate")).toHaveLength(1);
	});
});
