import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const compileCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../extensions/rules/glob.ts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../extensions/rules/glob.ts")>();
	return {
		...actual,
		globToRegExp: (glob: string) => {
			compileCalls.count += 1;
			return actual.globToRegExp(glob);
		},
	};
});

import { createRulesExtension } from "../../extensions/rules/index.ts";
import { FakeHost, clearCoreGlobals, snapshotCoreGlobals } from "../contracts/fake-host.ts";

let globalsSnapshot: Record<string, unknown>;
let project: string;

beforeEach(() => {
	globalsSnapshot = snapshotCoreGlobals();
	clearCoreGlobals();
	compileCalls.count = 0;
	project = mkdtempSync(join(tmpdir(), "rules-precompile-"));
	mkdirSync(join(project, ".pi", "rules"), { recursive: true });
	writeFileSync(
		join(project, ".pi", "rules", "ts.md"),
		"---\nname: ts\ndescription: TypeScript style\nglobs:\n  - \"src/**/*.ts\"\n  - \"test/**/*.ts\"\n---\nUse strict TypeScript idioms.\n",
	);
	writeFileSync(
		join(project, ".pi", "rules", "docs.md"),
		"---\nname: docs\ndescription: Docs style\nglobs:\n  - \"docs/**/*.md\"\n---\nDocs style.\n",
	);
});
afterEach(() => {
	clearCoreGlobals();
	Object.assign(globalThis, globalsSnapshot);
	rmSync(project, { recursive: true, force: true });
});

describe("B5.3: rules globs are compiled once per render, not per tool call", () => {
	it("read/edit/write tool calls after the render never compile a glob", async () => {
		const host = new FakeHost();
		createRulesExtension()(host.asPi());
		const ctx = host.makeCtx({ cwd: project, ui: true });
		await host.fire("session_start", {}, ctx);
		await host.fire("before_agent_start", { systemPrompt: "base" }, ctx);
		const afterRender = compileCalls.count;
		expect(afterRender).toBeGreaterThan(0);
		for (let i = 0; i < 5; i++) {
			await host.fire("tool_call", { toolName: "read", input: { path: join(project, "src/a.ts") } }, ctx);
			await host.fire("tool_call", { toolName: "edit", input: { path: join(project, "docs/x.md") } }, ctx);
			await host.fire("tool_call", { toolName: "write", input: { path: join(project, "src/b.ts") } }, ctx);
			await host.fire("tool_call", { toolName: "read", input: { path: join(project, "elsewhere/z.ts") } }, ctx);
		}
		expect(compileCalls.count).toBe(afterRender);
	});
});
