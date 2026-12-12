import { join } from "node:path";

import { readJson } from "./settings.ts";
import { diag } from "./diag.ts";
import { coreAgentDir } from "./agent-dir.ts";

export interface NotesIndexConfig {
	readonly enabled: boolean;
	// The agent-notes vault; each project reads `<vault>/<LocalHostName>-<project>`.
	readonly vaultDir: string | undefined;
	// Explicit notes directory; when set it wins over the vault resolution.
	readonly dir: string | undefined;
}

export interface CoreEconomyConfig {
	readonly actionFusion: boolean;
	readonly observationPack: boolean;
	readonly notesIndex: NotesIndexConfig;
}

export const DEFAULT_CORE_ECONOMY: CoreEconomyConfig = Object.freeze({
	actionFusion: true,
	observationPack: true,
	notesIndex: Object.freeze({ enabled: true, vaultDir: undefined, dir: undefined }),
});

function pathField(value: unknown): string | undefined {
	if (typeof value !== "string" || value.trim() === "") return undefined;
	const trimmed = value.trim();
	if (trimmed === "~") return process.env.HOME;
	if (trimmed.startsWith("~/")) return join(process.env.HOME ?? "", trimmed.slice(2));
	return trimmed;
}

let configPath: string | undefined;

export function setCoreEconomyPath(path: string | undefined): void {
	configPath = path;
}

export function loadCoreEconomy(): CoreEconomyConfig {
	const path = configPath ?? join(coreAgentDir(), "core-economy.json");
	const parsed = readJson<Partial<CoreEconomyConfig>>(path, {}, (reason) => {
		if (reason === "missing") return;
		diag.warn(`[core-economy] ${reason} config ignored; defaults apply`);
	});
	const raw = parsed.notesIndex as Partial<NotesIndexConfig> | undefined;
	const notesIndex = raw && typeof raw === "object" ? raw : {};
	return {
		actionFusion: typeof parsed.actionFusion === "boolean" ? parsed.actionFusion : true,
		observationPack: typeof parsed.observationPack === "boolean" ? parsed.observationPack : true,
		notesIndex: {
			enabled: typeof notesIndex.enabled === "boolean" ? notesIndex.enabled : true,
			vaultDir: pathField(notesIndex.vaultDir),
			dir: pathField(notesIndex.dir),
		},
	};
}
