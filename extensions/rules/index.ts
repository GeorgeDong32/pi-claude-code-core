import { homedir } from "node:os";
import { join } from "node:path";
import { statSync, readFileSync, readdirSync } from "node:fs";

import { registerCoreSection, registerCoreSubcommand, type CorePanelRegistry } from "../core-panel.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { CONTEXT_BUDGET } from "../../lib/context-budget.js";
import { createRuleActivation } from "./activation.ts";
import { coreBus } from "../bus.js";
import { globToRegExp, renderRules, setRulesHome, type RenderedRule, type RuleDir, type RuleFs } from "./render.ts";

import { extractToolPaths } from "./paths.ts";
import { coreAgentDir } from "../../lib/agent-dir.ts";

export interface RulesExtensionOptions {
	extraDirs?: string[];
	budgetChars?: number;
	inlineThresholdChars?: number;
	corePanel?: CorePanelRegistry;
}

interface CtxLike {
	cwd?: string;
	hasUI?: boolean;
	isProjectTrusted?: () => boolean;
}

export function createRulesExtension(options?: RulesExtensionOptions) {
	return function rulesExtension(pi: ExtensionAPI): void {
		setRulesHome(homedir());
		const agentDir = coreAgentDir();

		const dirsOf = (cwd: string): RuleDir[] => [
			{ scope: "global", path: join(agentDir, "rules") },
			{ scope: "compat", path: join(cwd, ".claude", "rules") },
			{ scope: "project", path: join(cwd, ".pi", "rules") },
			...(options?.extraDirs ?? []).map((extra) => ({ scope: "project" as const, path: extra })),
		];

		const realFs: RuleFs = {
			listMarkdownFiles(dir: string): string[] {
				try {
					return readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
				} catch {
					return [];
				}
			},
			readFile(path: string): string {
				return readFileSync(path, "utf-8");
			},
		};

		// The glob-conditional subset with its matchers compiled once per render:
		// a read/edit/write tool call then only runs `test`, never a compile.
		type CompiledRule = { rule: RenderedRule; matchers: RegExp[] };
		let fingerprint: string | null = null;
		let cachedOutput: string | null = null;
		let cachedRules: CompiledRule[] | null = null;
		let budgetPublished = false;

		function fingerprintOf(dirs: RuleDir[]): string {
			return dirs
				.map((d) => {
					try {
						const files = readdirSync(d.path)
							.filter((f) => f.endsWith(".md"))
							.sort();
						const sig = files
							.map((f) => {
								try {
									const st = statSync(join(d.path, f));
									return `${f}:${st.mtimeMs}:${st.size}`;
								} catch {
									return `${f}:gone`;
								}
							})
							.join(",");
						return `${d.path}[${sig}]`;
					} catch {
						return `${d.path}:missing`;
					}
				})
				.join("|");
		}

		function trusted(ctx: CtxLike | undefined): boolean {
			return ctx?.isProjectTrusted ? ctx.isProjectTrusted() === true : true;
		}

		function renderFor(cwd: string, ctx: CtxLike | undefined): string {
			const dirs = dirsOf(cwd);
			const fp = fingerprintOf(dirs);
			if (fp !== fingerprint || cachedOutput === null) {
				fingerprint = fp;
				const rendered = renderRules({
					dirs,
					cwd,
					projectTrusted: trusted(ctx),
					touchedPaths: [],
					budgetChars: options?.budgetChars,
					inlineThresholdChars: options?.inlineThresholdChars,
					fs: realFs,
				});
				cachedOutput = rendered.output;
				cachedRules = rendered.rules
					.filter((rule) => rule.globs !== undefined)
					.map((rule) => ({ rule, matchers: rule.globs!.map((g) => globToRegExp(g)) }));
			}
			return cachedOutput;
		}

	const activation = createRuleActivation({
		send: (content) => {
			pi.sendMessage(
				{ customType: "pi-rules-activate", content, display: true },
				{ deliverAs: "steer" },
			);
		},
	});

		pi.on("session_start", () => {
			activation.onSessionStart();
			fingerprint = null;
			cachedOutput = null;
			cachedRules = null;
			if (!budgetPublished) {
				budgetPublished = true;
				coreBus().publish({ contextBudget: { ...CONTEXT_BUDGET } });
			}
		});

		pi.on("session_shutdown", () => {
			fingerprint = null;
			cachedOutput = null;
			cachedRules = null;
		});

		pi.on("turn_start", () => {
			activation.onTurnStart();
		});

		pi.on("before_agent_start", (event, ctx: ExtensionContext) => {
			const block = renderFor(ctx.cwd, ctx);
			return { systemPrompt: `${event.systemPrompt ?? ""}\n\n${block}` };
		});

		pi.on("tool_call", async (event, ctx: ExtensionContext) => {
			const name = typeof event.toolName === "string" ? event.toolName : "";
			if (!/^(read|edit|write)$/.test(name)) return undefined;
			const paths = extractToolPaths(event.input);
			if (paths.length === 0) return undefined;

			if (cachedRules !== null) {
				const fresh = cachedRules.filter((entry) => paths.some((p) => entry.matchers.some((re) => re.test(p))));
				if (fresh.length === 0) return undefined;
				activation.activate(fresh.map((entry) => entry.rule));
				return undefined;
			}
			const dirs = dirsOf(ctx.cwd);
			const rendered = renderRules({
				dirs,
				cwd: ctx.cwd,
				projectTrusted: trusted(ctx),
				touchedPaths: paths,
				budgetChars: options?.budgetChars,
				inlineThresholdChars: options?.inlineThresholdChars,
				fs: realFs,
			});
			if (rendered.activated.length === 0) return undefined;
			activation.activate(rendered.rules.filter((rule) => rendered.activated.includes(rule.name)));
			return undefined;
		});

		const listRules = async (_args: string, ctx: ExtensionContext) => {
			const commandCtx = ctx;
			const cwd = commandCtx.cwd ?? process.cwd();
			const result = renderRules({
				dirs: dirsOf(cwd),
				cwd,
				projectTrusted: trusted(commandCtx),
				touchedPaths: [],
				budgetChars: options?.budgetChars,
				inlineThresholdChars: options?.inlineThresholdChars,
				fs: realFs,
			});
			const inlineCount = (result.output.match(/^### /gm) ?? []).length;
			const rowCount = (result.output.match(/^- .+ read .+ on demand$/gm) ?? []).length;
			const budget = options?.budgetChars ?? CONTEXT_BUDGET.rulesMax;
			const summary = `rules: ${inlineCount} inline, ${rowCount} indexed, ${result.output.length}/${budget} chars, ${activation.sessionActivatedCount()} activated this session`;
			pi.sendMessage({
				customType: "pi-rules-list",
				content: `${summary}\n\n${result.output}`,
				details: { command: "/core rules" },
				display: true,
			});
		};
		if (options?.corePanel) {
			registerCoreSubcommand(options.corePanel, "rules", {
				description: "List rules (read-only): name, scope, always/globs, budget usage",
				handler: listRules,
			});
			registerCoreSection(options.corePanel, {
				id: "rules",
				title: "Rules",
				label: () => "Rules",
				run: (ctx) => listRules("", ctx),
			});
		}
	};
}
