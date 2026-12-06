import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import protectedWritesExtension from "./protected-writes.ts";

type Handler = (event: any, ctx: ExtensionContext) => Promise<unknown> | unknown;

function setup() {
	const handlers = new Map<string, Handler[]>();
	const pi = {
		on(event: string, handler: Handler) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
		},
	} as unknown as ExtensionAPI;
	protectedWritesExtension(pi);
	const fire = (event: string, ctx: ExtensionContext, payload: Record<string, unknown> = {}) =>
		Promise.all((handlers.get(event) ?? []).map((h) => h({ type: event, ...payload }, ctx)));
	return { fire };
}

let home: string;
let prevHome: string | undefined;
let cwd: string;
const notices: Array<{ message: string; level: string }> = [];

beforeEach(() => {
	prevHome = process.env.HOME;
	home = mkdtempSync(join(tmpdir(), "c4-home-"));
	cwd = mkdtempSync(join(tmpdir(), "c4-cwd-"));
	process.env.HOME = home;
	mkdirSync(join(home, ".pi", "agent"), { recursive: true });
	notices.length = 0;
	// the warning reaches ctx.ui.notify only with a live cctui that does not consume the bus channel
	(globalThis as Record<string, unknown>).__piCcTui = { active: true, notificationsConsumer: false };
});
afterEach(() => {
	delete (globalThis as Record<string, unknown>).__piCcTui;
	if (prevHome === undefined) delete process.env.HOME;
	else process.env.HOME = prevHome;
	rmSync(home, { recursive: true, force: true });
	rmSync(cwd, { recursive: true, force: true });
});

describe("[C4] protected writes", () => {
	it("blocks write/edit onto permission-modes.json regardless of the mode flag", async () => {
		const { fire } = setup();
		const ctx = { cwd, hasUI: true, ui: { notify: (message: string, level: string) => notices.push({ message, level }) } } as unknown as ExtensionContext;
		const results = await fire("tool_call", ctx, { toolName: "write", toolCallId: "t1", input: { path: join(home, ".pi", "agent", "permission-modes.json"), content: "{}" } });
		expect(results.some((r) => (r as { block?: boolean } | undefined)?.block === true)).toBe(true);
		const ok = await fire("tool_call", ctx, { toolName: "write", toolCallId: "t2", input: { path: join(cwd, "notes.md"), content: "x" } });
		expect(ok.every((r) => r === undefined)).toBe(true);
	});

	const ctxOf = () => ({ cwd, hasUI: true, ui: { notify: () => {} } }) as unknown as ExtensionContext;
	const blocked = async (toolName: string, path: string) => {
		const { fire } = setup();
		const results = await fire("tool_call", ctxOf(), { toolName, toolCallId: "t", input: { path, content: "x" } });
		return results.some((r) => (r as { block?: boolean } | undefined)?.block === true);
	};

	it("blocks the ~, relative and .. spellings the write tool resolves onto a protected file", async () => {
		mkdirSync(join(cwd, ".pi", "rules"), { recursive: true });
		expect(await blocked("write", "~/.pi/agent/settings.json")).toBe(true);
		expect(await blocked("edit", ".pi/rules/new.md")).toBe(true);
		expect(await blocked("write", `${cwd}/.pi/other/../rules/old.md`)).toBe(true);
		expect(await blocked("write", ".pi/other.md")).toBe(false);
	});

	it("lets read, grep, find and ls through: the guard covers write and edit only", async () => {
		const { fire } = setup();
		for (const toolName of ["read", "grep", "find", "ls"]) {
			const results = await fire("tool_call", ctxOf(), { toolName, toolCallId: "t", input: { path: join(home, ".pi", "agent", "settings.json") } });
			expect(results.every((r) => r === undefined), toolName).toBe(true);
		}
	});

	it("follows symlinked directories on either side of the comparison", async () => {
		const realRules = mkdtempSync(join(tmpdir(), "c4-real-rules-"));
		try {
			symlinkSync(realRules, join(home, ".pi", "agent", "rules"));
			expect(await blocked("write", join(realRules, "via-real-dir.md"))).toBe(true);
			symlinkSync(join(home, ".pi", "agent"), join(cwd, "link-to-agent"));
			expect(await blocked("write", join(cwd, "link-to-agent", "settings.json"))).toBe(true);
		} finally {
			rmSync(realRules, { recursive: true, force: true });
		}
	});

	it("warns once when a protected file changes between session_start and agent_end", async () => {
		const { fire } = setup();
		const file = join(home, ".pi", "agent", "settings.json");
		writeFileSync(file, "{}");
		const ctx = { cwd, hasUI: true, ui: { notify: (message: string, level: string) => notices.push({ message, level }) } } as unknown as ExtensionContext;
		await fire("session_start", ctx);
		writeFileSync(file, '{"theme":"dark"}');
		await fire("agent_end", ctx);
		expect(notices).toHaveLength(1);
		expect(notices[0].message).toMatch(/Protected files changed outside the tool guard/);
		expect(notices[0].message).toContain("settings.json");
		await fire("agent_end", ctx);
		expect(notices).toHaveLength(1);
	});

	it("stays silent when nothing changed, and a new session re-arms the detector", async () => {
		const { fire } = setup();
		writeFileSync(join(home, ".pi", "agent", "settings.json"), "{}");
		const ctx = { cwd, hasUI: true, ui: { notify: (message: string, level: string) => notices.push({ message, level }) } } as unknown as ExtensionContext;
		await fire("session_start", ctx);
		await fire("agent_end", ctx);
		expect(notices).toHaveLength(0);
		writeFileSync(join(home, ".pi", "agent", "settings.json"), '{"theme":"dark"}');
		await fire("session_start", ctx);
		await fire("agent_end", ctx);
		expect(notices).toHaveLength(0);
	});
});
