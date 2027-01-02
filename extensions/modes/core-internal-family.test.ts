import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakeHost, clearCoreGlobals, restoreCoreGlobals, snapshotCoreGlobals } from "../../test/contracts/fake-host.ts";
import { setConfigPath } from "./config.ts";
import { clearRuleFamilies } from "./rule-families.ts";
import permissionModesExtension from "./index.ts";
import { createCorePanelRegistry } from "../core-panel.ts";
import coreToolsExtension from "./families/core-tools.ts";

const CORE_ONLY = 'await tools.update_goal({ status: "complete", completionSummary: "done" })';
const OTHER_TOOL = 'await tools.bash({ command: "rm -rf /tmp/x" })';

describe("core-internal rule family in the tool_call gate", () => {
	let host: FakeHost;
	let globals: Record<string, unknown>;
	let configTmp: string;
	let cwd: string;

	beforeEach(() => {
		globals = snapshotCoreGlobals();
		clearCoreGlobals();
		clearRuleFamilies();
		host = new FakeHost();
		configTmp = mkdtempSync(join(tmpdir(), "pm-core-"));
		cwd = mkdtempSync(join(tmpdir(), "pm-core-cwd-"));
		setConfigPath(join(configTmp, "permission-modes.json"));
		const classifierDown = {
			classifier: { enabled: true, model: "test/missing-model", timeoutMs: 1000, failClosed: true },
		};
		writeFileSync(join(configTmp, "permission-modes.json"), JSON.stringify(classifierDown));
		const pi = host.asPi();
		permissionModesExtension(pi, createCorePanelRegistry());
		coreToolsExtension();
	});

	afterEach(() => {
		setConfigPath("");
		clearRuleFamilies();
		restoreCoreGlobals(globals);
		rmSync(configTmp, { recursive: true, force: true });
		rmSync(cwd, { recursive: true, force: true });
	});

	async function switchMode(mode: string): Promise<void> {
		host.flags["permission-mode"] = mode;
		await host.fire("session_start", {}, host.makeCtx({ cwd, ui: true }));
	}

	async function call(toolName: string, input: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
		const result = await host.fire("tool_call", { type: "tool_call", toolName, toolCallId: `tc-${toolName}`, input }, host.makeCtx({ cwd, ui: true }));
		return result === undefined ? undefined : (result as Record<string, unknown>);
	}

	describe("auto mode with the classifier unavailable", () => {
		beforeEach(async () => {
			await switchMode("auto");
		});

		it("lets a core-only codemode script through without the classifier", async () => {
			expect(await call("codemode", { code: CORE_ONLY })).toBeUndefined();
		});

		it("still fail-closes codemode scripts that reach other tools", async () => {
			const result = await call("codemode", { code: OTHER_TOOL });
			expect(result).toMatchObject({ block: true });
			expect(String(result?.reason)).toContain("temporarily unavailable");
		});

		it("lets the direct lifecycle tools through", async () => {
			expect(await call("update_goal", { status: "complete" })).toBeUndefined();
			expect(await call("get_goal", {})).toBeUndefined();
		});

		it("keeps the classifier path for everything else", async () => {
			const result = await call("bash", { command: "npm install lodash" });
			expect(result).toMatchObject({ block: true });
			expect(String(result?.reason)).toContain("temporarily unavailable");
		});

		it("an explicit user deny rule wins over the family default", async () => {
			writeFileSync(join(configTmp, "permission-modes.json"), JSON.stringify({
				classifier: { enabled: true, model: "test/missing-model", timeoutMs: 1000, failClosed: true },
				permissions: { deny: ["Core(update_goal)"] },
			}));
			await switchMode("auto");
			const result = await call("update_goal", { status: "complete" });
			expect(result).toMatchObject({ block: true });
			expect(await call("pause_goal", { reason: "x" })).toBeUndefined();
		});
	});

	describe("other modes", () => {
		it("plan mode still rejects codemode before the family is consulted", async () => {
			await switchMode("plan");
			const result = await call("codemode", { code: CORE_ONLY });
			expect(result).toMatchObject({ block: true });
			expect(String(result?.reason)).toContain("Plan mode");
		});

		it("plan mode lets a codemode script that only calls plan_ready through (spec 2026-12-10 T1.1)", async () => {
			await switchMode("plan");
			expect(await call("codemode", { code: 'return await tools.plan_ready({ summary: "Ship it" })' })).toBeUndefined();
			expect(await call("codemode", { code: 'await tools.plan_ready({}); await tools.update_goal({ status: "complete" })' })).toMatchObject({ block: true });
		});

		it("ask mode allows the lifecycle tools without a prompt and still prompts for risky bash", async () => {
			await switchMode("ask");
			expect(await call("update_goal", { status: "complete" })).toBeUndefined();
			expect(await call("codemode", { code: CORE_ONLY })).toBeUndefined();
			expect(await call("bash", { command: "npm install lodash" })).toMatchObject({ block: true });
		});
	});
});
