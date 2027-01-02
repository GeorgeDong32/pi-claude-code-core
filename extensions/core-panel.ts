import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

export interface CoreCompletion {
	value: string;
	label: string;
	description?: string;
}

export interface CorePanelItem {
	label: string | ((ctx: ExtensionContext) => string);
	run: (args: string, ctx: ExtensionContext) => void | Promise<void>;
}

export interface CorePanelSection {
	id: string;
	title: string;
	label: (ctx: ExtensionContext) => string;
	items?: CorePanelItem[] | ((ctx: ExtensionContext) => CorePanelItem[]);
	run?: (ctx: ExtensionContext) => void | Promise<void>;
}

export interface CoreSubcommand {
	description: string;
	handler: (args: string, ctx: ExtensionContext) => void | Promise<void>;
	completions?: (prefix: string) => CoreCompletion[] | null;
}

export interface CorePanelRegistry {
	sections: CorePanelSection[];
	subcommands: Map<string, CoreSubcommand>;
}

export const CORE_PANEL_TITLE = "Core settings & status";

export function createCorePanelRegistry(): CorePanelRegistry {
	return { sections: [], subcommands: new Map() };
}

export function registerCoreSection(registry: CorePanelRegistry, section: CorePanelSection): void {
	if (registry.sections.some((s) => s.id === section.id)) {
		throw new Error(`core panel section "${section.id}" registered twice`);
	}
	registry.sections.push(section);
}

export function registerCoreSubcommand(registry: CorePanelRegistry, name: string, sub: CoreSubcommand): void {
	if (registry.subcommands.has(name)) {
		throw new Error(`core panel subcommand "${name}" registered twice`);
	}
	registry.subcommands.set(name, sub);
}

export async function runCoreSubcommand(registry: CorePanelRegistry, name: string, args: string, ctx: ExtensionContext): Promise<boolean> {
	const sub = registry.subcommands.get(name);
	if (!sub) return false;
	await sub.handler(args, ctx);
	return true;
}

const labelOf = (label: string | ((ctx: ExtensionContext) => string), ctx: ExtensionContext): string =>
	typeof label === "function" ? label(ctx) : label;

const subcommandUsage = (registry: CorePanelRegistry): string =>
	`Usage: /core [${[...registry.subcommands.keys()].sort().join(" | ")}]`;

async function openCorePanel(registry: CorePanelRegistry, ctx: ExtensionContext): Promise<void> {
	if (!ctx.hasUI || typeof ctx.ui.select !== "function") {
		await runCoreSubcommand(registry, "mcp", "", ctx);
		return;
	}
	while (true) {
		const labels = registry.sections.map((s) => s.label(ctx));
		const picked = await ctx.ui.select(CORE_PANEL_TITLE, labels);
		const section = picked === undefined ? undefined : registry.sections[labels.indexOf(picked)];
		if (!section) return;
		const items = typeof section.items === "function" ? section.items(ctx) : section.items;
		if (!items) {
			await section.run?.(ctx);
			continue;
		}
		const itemLabels = items.map((item) => labelOf(item.label, ctx));
		const choice = await ctx.ui.select(section.title, itemLabels);
		const item = choice === undefined ? undefined : items[itemLabels.indexOf(choice)];
		if (item) await item.run("", ctx);
	}
}

export function registerCorePanelCommand(pi: ExtensionAPI, registry: CorePanelRegistry): void {
	const names = () => [...registry.subcommands.keys()].sort();
	pi.registerCommand("core", {
		description: `Core settings & status panel (no argument opens it); direct: ${names().join(" | ")}`,
		getArgumentCompletions: (prefix: string) => {
			const value = prefix.trimStart();
			const tokens = value.split(/\s+/).filter(Boolean);
			const trailing = /\s$/.test(value);
			if (tokens.length === 0 || (tokens.length === 1 && !trailing)) {
				const first = tokens[0] ?? "";
				return names()
					.filter((n) => n.startsWith(first))
					.map((n) => ({ value: n, label: n }));
			}
			const name = tokens[0] ?? "";
			const sub = registry.subcommands.get(name);
			if (!sub?.completions) return null;
			const rest = value.slice(value.indexOf(name) + name.length);
			return sub.completions(rest)?.map((c) => ({ ...c, value: `${name} ${c.value}`.trim() })) ?? null;
		},
		handler: async (args, ctx) => {
			const commandCtx = ctx as ExtensionContext;
			const trimmed = (args ?? "").trim();
			if (!trimmed) {
				await openCorePanel(registry, commandCtx);
				return;
			}
			const name = trimmed.split(/\s+/)[0] ?? "";
			if (!(await runCoreSubcommand(registry, name, trimmed.slice(name.length).trim(), commandCtx))) {
				commandCtx.ui.notify(`Unknown /core subcommand "${name}". ${subcommandUsage(registry)}`, "warning");
			}
		},
	});
}
