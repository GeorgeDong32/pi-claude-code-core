import { statSync } from "node:fs";
import { join } from "node:path";
import { SettingsManager } from "@earendil-works/pi-coding-agent";

import { remember } from "../../lib/bounded-map.ts";

type HostSettingsManager = ReturnType<typeof SettingsManager.create>;

const cache = new Map<string, { fingerprint: string; manager: HostSettingsManager }>();

function fileStamp(path: string): string {
	try {
		const stats = statSync(path);
		return `${stats.mtimeMs}:${stats.size}`;
	} catch {
		return "-";
	}
}

// SettingsManager.create reads the global and project settings.json on every
// call; the controller asks several times per cycle. The two files' stamps
// are the fingerprint, so an edit is picked up on the next call.
export function hostSettingsManager(cwd: string, agentDir: string): HostSettingsManager {
	const fingerprint = [join(agentDir, "settings.json"), join(cwd, ".pi", "settings.json")]
		.map(fileStamp)
		.join("|");
	const key = `${cwd}\0${agentDir}`;
	const cached = cache.get(key);
	if (cached && cached.fingerprint === fingerprint) return cached.manager;
	const manager = SettingsManager.create(cwd, agentDir);
	remember(cache, key, { fingerprint, manager }, 16);
	return manager;
}

export function clearHostSettingsCache(): void {
	cache.clear();
}
