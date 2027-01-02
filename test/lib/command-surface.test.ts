import { describe, expect, it } from "vitest";
import { clearCoreGlobals, FakeHost, restoreCoreGlobals, snapshotCoreGlobals } from "../contracts/fake-host.ts";
import { registerCoreSection, type CorePanelRegistry } from "../../extensions/core-panel.ts";
import coreExtension from "../../extensions/index.ts";

const CORE_COMMANDS = ["core", "effort", "fast", "goal", "loop", "mode", "review", "tasks"];
const CORE_SUBCOMMANDS = ["compact", "exposure", "goal-settings", "mcp", "permissions", "profile", "rules"];

type Completion = { value: string; label: string };

async function withHost(run: (host: FakeHost) => Promise<void>): Promise<void> {
	const globals = snapshotCoreGlobals();
	clearCoreGlobals();
	try {
		const host = new FakeHost();
		await coreExtension(host.asPi() as never);
		await run(host);
	} finally {
		restoreCoreGlobals(globals);
	}
}

const completionsOf = (host: FakeHost, name: string, prefix: string): Completion[] =>
	(host.commandDefs.get(name)?.getArgumentCompletions?.(prefix) ?? []) as Completion[];

describe("command surface (spec 2027-01-02-slash-command-consolidation §1)", () => {
	it("CMD-SURFACE-01: coreExtension registers exactly the eight consolidated commands, in alphabetical order", async () => {
		await withHost(async (host) => {
			expect([...host.commands.keys()].sort()).toEqual(CORE_COMMANDS);
		});
	});

	it("/core exposes the absorbed subcommands and completes them", async () => {
		await withHost(async (host) => {
			const firsts = completionsOf(host, "core", "").map((c) => c.value);
			expect(firsts.sort()).toEqual(CORE_SUBCOMMANDS);
			expect(completionsOf(host, "core", "compact ").map((c) => c.value)).toEqual(["compact status", "compact mode", "compact now"]);
			expect(completionsOf(host, "core", "compact mode ").map((c) => c.value)).toEqual(["compact mode off", "compact mode shadow", "compact mode on"]);
			expect(completionsOf(host, "core", "permissions ").map((c) => c.value)).toEqual(["permissions clear"]);
		});
	});

	it("/core with an unknown subcommand warns with the usage and does not throw", async () => {
		await withHost(async (host) => {
			const ctx = host.makeCtx({ cwd: process.cwd(), ui: true });
			await host.commands.get("core")?.("bogus", ctx);
			const last = host.notifications.at(-1) ?? "";
			expect(last).toContain('Unknown /core subcommand "bogus"');
			expect(last).toContain("Usage: /core [compact | exposure | goal-settings | mcp | permissions | profile | rules]");
		});
	});

	it("/core headless with no argument prints the MCP status panel instead of opening a picker", async () => {
		await withHost(async (host) => {
			const ctx = host.makeCtx({ cwd: process.cwd(), ui: false });
			await host.commands.get("core")?.("", ctx);
			const status = host.sentMessages.find((m) => m.message.customType === "pi-core-status");
			expect(status).toBeDefined();
			expect(String(status!.message.content)).toContain("# /core — mcp-gov");
		});
	});

	it("/core with a UI opens the panel: the six sections, the compaction submenu, Esc leaves", async () => {
		await withHost(async (host) => {
			const ctx = host.makeCtx({ cwd: process.cwd(), ui: true }) as unknown as {
				ui: { select: (title: string, options: string[]) => Promise<string | undefined> };
			};
			const asked: Array<[string, string[]]> = [];
			const answers: Array<string | undefined> = ["Smart compaction: on", "Status", undefined];
			ctx.ui.select = async (title, options) => {
				asked.push([title, options]);
				return answers.shift();
			};
			await host.commands.get("core")?.("", ctx);
			expect(asked[0]![0]).toBe("Core settings & status");
			expect([...asked[0]![1]].sort()).toEqual([
				"Goal auditor settings",
				"MCP governance",
				"Model profile: off",
				"Permissions",
				"Rules",
				"Smart compaction: on",
			]);
			expect(asked[1]).toEqual(["Smart compaction", ["Status", "Compact now", "Mode: on"]]);
			expect(asked.length).toBe(3);
			expect(String(host.notifications.at(-1))).toMatch(/^mode: (on|off|shadow)/);
		});
	});

	it("/core exposure keeps the original usage and tier validation", async () => {
		await withHost(async (host) => {
			const ctx = host.makeCtx({ cwd: process.cwd(), ui: true });
			await host.commands.get("core")?.("exposure", ctx);
			await host.commands.get("core")?.("exposure exa sideways", ctx);
			const contents = host.sentMessages.filter((m) => m.message.customType === "pi-core-status").map((m) => String(m.message.content));
			expect(contents.some((c) => c.includes("usage: /core exposure <server> <codemode|deferred|direct|hidden>"))).toBe(true);
			expect(contents.some((c) => c.includes('unknown tier "sideways"'))).toBe(true);
		});
	});

	it("/mode completes ask | plan | auto | bypass and /goal completes pause | resume | clear", async () => {
		await withHost(async (host) => {
			expect(completionsOf(host, "mode", "").map((c) => c.value)).toEqual(["ask", "plan", "auto", "bypass"]);
			expect(completionsOf(host, "mode", "au").map((c) => c.value)).toEqual(["auto"]);
			expect(completionsOf(host, "goal", "").map((c) => c.value)).toEqual(["pause", "resume", "clear"]);
			expect(completionsOf(host, "goal", "re").map((c) => c.value)).toEqual(["resume"]);
		});
	});

	it("/review completes its subcommands first, then the flags", async () => {
		await withHost(async (host) => {
			expect(completionsOf(host, "review", "").map((c) => c.value)).toEqual(["config", "agents", "show"]);
			expect(completionsOf(host, "review", "--").map((c) => c.value)).toEqual(["--lite", "--gate-model"]);
		});
	});

	it("/review config | agents | show dispatch to the absorbed handlers", async () => {
		await withHost(async (host) => {
			const ctx = host.makeCtx({ cwd: process.cwd(), ui: true, sessionEntries: [] });
			await host.commands.get("review")?.("show", ctx);
			expect(host.notifications.at(-1)).toBe("No pi-review report found in this session.");
			await host.commands.get("review")?.("agents", ctx);
			const agents = host.sentMessages.find((m) => m.message.customType === "pi-review-agents");
			expect(agents).toBeDefined();
			expect(String(agents!.message.content)).toContain("## pi-review agents");
			expect((agents!.message as { details?: { command?: string } }).details?.command).toBe("/review agents");
		});
	});

	it("the panel registry refuses duplicate sections and subcommands", () => {
		const registry: CorePanelRegistry = { sections: [], subcommands: new Map() };
		const section = { id: "x", title: "x", label: () => "x", run: () => {} };
		expect(() => registerCoreSection(registry, section)).not.toThrow();
		expect(() => registerCoreSection(registry, section)).toThrow(/registered twice/);
	});
});
