import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { loadMergedPermissionRules } from "../../permissions-loader.ts";
import { ruleValueText } from "../../../../lib/rule-text.js";
import { getAdjudication, hasSessionGrant, isBypassActive } from "../../rule-families.ts";
import { createBrokerMirror, probeMcpAdapterPort, type McpEventPort } from "./broker.ts";
import { createMcpRuleFamily, directKnownServersFromEnv, mcpRuleMentionsId } from "./family.ts";
import { renderMcpPanel } from "./panel.ts";
// NOTE (DEVIATIONS #133): inline copy of pi-ai's estimateTextTokens
// (ceil(len / 3.5), pi-ai 1.4.0 dist/utils/estimate.js). The public
// "@earendil-works/pi-ai/utils/estimate" subpath import cannot be used
// here twice over: pi's extension loader (jiti aliases) rewrites bare
// "@earendil-works/pi-ai*" to the compat entrypoint FILE (killing any
// subpath), and a relative entity-path import would bind the package to
// the dev node_modules layout (absent on machines that install via
// `pi update` without devDeps). Keep in sync with pi-ai if the constant
// changes; re-export from the public subpath once pi's alias table grows
// per-subpath entries.
const PI_AI_CHARS_PER_TOKEN = 3.5;
const estimateTextTokens = (text: string): number => Math.ceil(text.length / PI_AI_CHARS_PER_TOKEN);
import { createDeclarationMeter } from "./declaration-meter.ts";
import { readJson, writeJsonAtomic } from "../../../../lib/settings.ts";
import { coreAgentDir } from "../../../../lib/agent-dir.ts";
import { registerCoreSection, registerCoreSubcommand, type CorePanelRegistry } from "../../../core-panel.ts";

const EXPOSURE_TIERS = ["codemode", "deferred", "direct", "hidden"] as const;

export default function mcpGovExtension(pi: ExtensionAPI, corePanel: CorePanelRegistry): void {
	createMcpRuleFamily({ knownServers: directKnownServersFromEnv() });

	let mirror = createBrokerMirror({ present: false } as McpEventPort, {
		getAdjudication: () => undefined,
		bypassActive: () => false,
		hasAllowRule: () => false,
		hasSessionGrant,
	});

	pi.on("session_start", async (_event, ctx: ExtensionContext) => {
		mirror.stop();
		try {
			const port = await probeMcpAdapterPort();
			mirror = createBrokerMirror(port, {
				hasAllowRule: (canonicalId) =>
					resolveHasAllow(loadMergedPermissionRules(ctx.cwd), canonicalId),
				bypassActive: isBypassActive,
				getAdjudication: (id) => getAdjudicationFor(id),
				hasSessionGrant,
			});
			mirror.start();
		} catch {
		}
	});

	pi.on("session_shutdown", async () => {
		mirror.stop();
	});

	const declarationMeter = createDeclarationMeter();
	pi.on("before_provider_request", async (event) => {
		declarationMeter.observe((event as { payload?: unknown }).payload);
	});

	const showExposure = async (args: string, ctx: ExtensionContext) => {
		const tokens = ["exposure", ...args.trim().split(/\s+/).filter(Boolean)];
		const result = switchExposure(tokens, ctx);
		pi.sendMessage({
			customType: "pi-core-status",
			content: `# /core — mcp-gov\n\n- ${result}`,
			details: { command: `/core ${tokens.join(" ")}`.trim() },
			display: true,
		});
	};
	const showMcpStatus = async (_args: string, ctx: ExtensionContext) => {
		const port = await probeMcpAdapterPort();
		const rules = loadMergedPermissionRules(ctx.cwd ?? process.cwd());
		const ruleSummary = (["allow", "deny", "ask"] as const).map((behavior) => {
			const rows = rules
				.filter((r) => r.behavior === behavior)
				.map((r) => ruleValueText(r));
			return rows.length > 0 ? `${behavior}: ${rows.join(", ")}` : `${behavior}: (none)`;
		});
		const meterSnap = declarationMeter.last();
		const declLine = meterSnap
			? `declarations: ${meterSnap.toolCount} tools, ${Object.entries(meterSnap.perServer).map(([srv, b]) => `${srv} ${formatTok(b)}`).join(", ") || "no mcp"} (peak ${formatTok(meterSnap.maxBytes)}) — \`/core exposure <server> codemode\` to drop a server's declarations`
			: null;
		const section = renderMcpPanel({ port, ruleSummary, denyCount: mirror.denyCount(), extraLines: declLine ? [declLine] : [] });
		pi.sendMessage({
			customType: "pi-core-status",
			content: `# /core — mcp-gov [${section.status}]\n\n${section.lines.map((l) => `- ${l}`).join("\n")}`,
			details: { command: "/core mcp" },
			display: true,
		});
	};
	registerCoreSubcommand(corePanel, "exposure", {
		description: "`/core exposure <server> <tier>` switches a server's declaration tier (codemode | deferred | direct | hidden) in the global mcp.json",
		completions: (prefix: string) => {
			const tokens = prefix.trimStart().split(/\s+/).filter(Boolean);
			const trailing = /\s$/.test(prefix);
			if (tokens.length === 0 || (tokens.length === 1 && !trailing)) {
				const first = tokens[0] ?? "";
				return Object.keys(globalMcpServers())
					.filter((s) => s.startsWith(first))
					.map((s) => ({ value: s, label: s }));
			}
			if (tokens.length <= 2 && (tokens.length === 1 || !trailing)) {
				const second = trailing ? "" : tokens[1] ?? "";
				return EXPOSURE_TIERS.filter((t) => t.startsWith(second)).map((t) => ({ value: `${tokens[0]} ${t}`, label: t }));
			}
			return null;
		},
		handler: showExposure,
	});
	registerCoreSubcommand(corePanel, "mcp", {
		description: "MCP governance status panel",
		handler: showMcpStatus,
	});
	registerCoreSection(corePanel, {
		id: "mcp",
		title: "MCP governance",
		label: () => "MCP governance",
		items: [
			{ label: "Show MCP status", run: (_args, ctx) => showMcpStatus(_args, ctx) },
			{
				label: "Switch server exposure…",
				run: async (_args, ctx) => {
					if (!ctx.hasUI || typeof ctx.ui.select !== "function") return;
					const servers = Object.keys(globalMcpServers());
					if (servers.length === 0) {
						ctx.ui.notify("No servers in the global mcp.json", "warning");
						return;
					}
					const server = await ctx.ui.select("Switch exposure for server", servers);
					if (!server) return;
					const tier = await ctx.ui.select(`Exposure tier for ${server}`, [...EXPOSURE_TIERS]);
					if (!tier) return;
					await showExposure(`${server} ${tier}`, ctx);
				},
			},
		],
	});
}

function globalMcpServers(): Record<string, unknown> {
	const testHome = process.env.PI_B4_TEST_HOME as string | undefined;
	const agentDir = testHome ? join(testHome, ".pi", "agent") : coreAgentDir();
	return readJson<{ mcpServers?: Record<string, unknown> }>(join(agentDir, "mcp.json"), {}).mcpServers ?? {};
}

function resolveHasAllow(rules: ReturnType<typeof loadMergedPermissionRules>, canonicalId: string): boolean {
	return rules.some(
		(r) => r.behavior === "allow" && mcpRuleMentionsId(ruleValueText(r), canonicalId),
	);
}

function getAdjudicationFor(id: string): { outcome: string } | undefined {
	return getAdjudication(id);
}

export function switchExposure(tokens: string[], ctx: ExtensionContext): string {
	const [, serverArg, tierArg] = tokens;
	const TIERS = new Set<string>(EXPOSURE_TIERS);
	const ALIAS: Record<string, string> = { "codemode-deferred": "codemode" };
	if (!serverArg || !tierArg) return "usage: /core exposure <server> <codemode|deferred|direct|hidden>";
	const tier = ALIAS[tierArg] ?? tierArg;
	if (!TIERS.has(tier)) return `unknown tier "${tierArg}" (tiers: ${[...TIERS].join("|")}; codemode-deferred aliases to codemode)`;
	const testHome = process.env.PI_B4_TEST_HOME as string | undefined;
	const agentDir = testHome ? join(testHome, ".pi", "agent") : coreAgentDir();
	const globalPath = join(agentDir, "mcp.json");
	const cfg = readJson<{ mcpServers?: Record<string, { exposure?: string }> }>(globalPath, {});
	if (!cfg.mcpServers || !(serverArg in cfg.mcpServers)) {
		return `server "${serverArg}" not found in the global mcp.json (or the file is unreadable)`;
	}
	const projectOverride = join(ctx.cwd ?? process.cwd(), ".pi", "mcp.json");
	const proj = readJson<{ mcpServers?: Record<string, { exposure?: string }> }>(projectOverride, {});
	if (proj.mcpServers && serverArg in proj.mcpServers && proj.mcpServers[serverArg]?.exposure !== undefined) {
		return `"${serverArg}" has a project-level exposure override (${projectOverride}) — edit it there (this command writes the global file only)`;
	}
	const next = JSON.parse(JSON.stringify(cfg)) as typeof cfg;
	next.mcpServers![serverArg]!.exposure = tier;
	writeJsonAtomic(globalPath, next);
	return `exposure of "${serverArg}" → ${tier} (takes effect after /reload or a restart)`;
}

function formatTok(bytes: number): string {
	return `≈${estimateTextTokens("a".repeat(bytes))} tok`;
}
