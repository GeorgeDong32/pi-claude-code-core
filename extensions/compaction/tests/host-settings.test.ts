import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { clearHostSettingsCache, hostSettingsManager } from "../host-settings.ts";

function fixture() {
	const root = mkdtempSync(join(tmpdir(), "host-settings-"));
	const cwd = join(root, "proj");
	const agentDir = join(root, "agent");
	mkdirSync(join(cwd, ".pi"), { recursive: true });
	mkdirSync(agentDir, { recursive: true });
	writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ compaction: { enabled: true, keepRecentTokens: 20_000 } }), "utf8");
	return { cwd, agentDir };
}


test("W-PR1.2: the host SettingsManager is reused while the two settings files are unchanged and reloaded after an edit", () => {
	clearHostSettingsCache();
	const { cwd, agentDir } = fixture();
	try {
		const first = hostSettingsManager(cwd, agentDir);
		assert.equal(hostSettingsManager(cwd, agentDir), first);
		assert.equal(first.getCompactionSettings({ provider: "", id: "" }).keepRecentTokens, 20_000);

		const settingsPath = join(agentDir, "settings.json");
		writeFileSync(settingsPath, JSON.stringify({ compaction: { enabled: true, keepRecentTokens: 33_000 } }), "utf8");
		const future = new Date(Date.now() + 5000);
		utimesSync(settingsPath, future, future);
		const second = hostSettingsManager(cwd, agentDir);
		assert.notEqual(second, first);
		assert.equal(second.getCompactionSettings({ provider: "", id: "" }).keepRecentTokens, 33_000);

		mkdirSync(join(cwd, ".pi"), { recursive: true });
		writeFileSync(join(cwd, ".pi", "settings.json"), JSON.stringify({ compaction: { keepRecentTokens: 44_000 } }), "utf8");
		utimesSync(join(cwd, ".pi", "settings.json"), future, future);
		assert.equal(hostSettingsManager(cwd, agentDir).getCompactionSettings({ provider: "", id: "" }).keepRecentTokens, 44_000);
	} finally {
		clearHostSettingsCache();
		rmSync(join(cwd, ".."), { recursive: true, force: true });
	}
});
