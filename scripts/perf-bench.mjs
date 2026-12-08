// Hot-path micro-benchmarks for the perf hardening work. Runs the same
// workloads against a tree (default: this repo) so before/after can be compared:
//   pnpm exec tsx scripts/perf-bench.mjs [--tree <path>] [--json]
// Each number is the median of REPEATS rounds of ITERATIONS calls, in µs per call.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const treeArg = args.indexOf("--tree");
const TREE = treeArg >= 0 ? args[treeArg + 1] : process.cwd();
const JSON_OUT = args.includes("--json");
const mod = (rel) => import(join(TREE, rel));

const REPEATS = 15;
const median = (xs) => {
	const s = [...xs].sort((a, b) => a - b);
	return s[Math.floor(s.length / 2)];
};
async function bench(iterations, fn) {
	const samples = [];
	for (let r = 0; r < REPEATS; r += 1) {
		const t0 = process.hrtime.bigint();
		for (let i = 0; i < iterations; i += 1) await fn(i);
		samples.push(Number(process.hrtime.bigint() - t0) / 1e3 / iterations);
	}
	return Math.round(median(samples) * 100) / 100;
}

const results = { tree: TREE.replace(process.env.HOME, "~") };

// 1. modes: message_update fan-out (working stats → capability publish → bus)
{
	const { FakeHost, clearCoreGlobals, snapshotCoreGlobals } = await mod("test/contracts/fake-host.ts");
	const modes = (await mod("extensions/modes/index.ts")).default;
	const globals = snapshotCoreGlobals();
	clearCoreGlobals();
	const host = new FakeHost();
	modes(host.asPi());
	const ctx = host.makeCtx({ cwd: process.cwd(), ui: {}, sessionManager: { getBranch: () => [], getLeafId: () => "leaf", getSessionDir: () => tmpdir(), getSessionId: () => "bench" }, getContextUsage: () => ({ tokens: 10, contextWindow: 100_000, percent: 0.01 }) });
	await host.fire("session_start", {}, ctx);
	await host.fire("turn_start", {}, ctx);
	const handlers = host.handlers.get("message_update") ?? [];
	results.messageUpdateUs = await bench(200, async () => {
		for (const h of handlers) await h({}, ctx);
	});
	results.messageUpdateBusRevisions = (await mod("extensions/bus.ts")).coreBus().snapshot().revision;
	(await mod("test/contracts/fake-host.ts")).restoreCoreGlobals(globals);
}

// 2. compaction: host compaction settings lookup (SettingsManager.create vs cached)
{
	const root = mkdtempSync(join(tmpdir(), "bench-settings-"));
	const cwd = join(root, "proj");
	const agentDir = join(root, "agent");
	mkdirSync(join(cwd, ".pi"), { recursive: true });
	mkdirSync(agentDir, { recursive: true });
	writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ compaction: { enabled: true, keepRecentTokens: 20_000 } }), "utf8");
	const { SettingsManager } = await import("@earendil-works/pi-coding-agent");
	results.settingsManagerCreateUs = await bench(500, async () => {
		SettingsManager.create(cwd, agentDir).getCompactionSettings({ provider: "", id: "" });
	});
	try {
		const { hostSettingsManager } = await mod("extensions/compaction/host-settings.ts");
		hostSettingsManager(cwd, agentDir);
		results.hostSettingsCachedUs = await bench(500, async () => {
			hostSettingsManager(cwd, agentDir).getCompactionSettings({ provider: "", id: "" });
		});
	} catch {
		results.hostSettingsCachedUs = null;
	}
	rmSync(root, { recursive: true, force: true });
}

// 3. permissions: merged rules load (global + project + local)
{
	const cwd = mkdtempSync(join(tmpdir(), "bench-perm-"));
	const loader = await mod("extensions/modes/permissions-loader.ts");
	const { setConfigPath } = await mod("extensions/modes/config.ts");
	setConfigPath(join(cwd, "permission-modes.json"));
	loader.writeGlobalPermissionsConfig({ allow: ["Bash(npm run:*)", "Read(**)", "Edit(src/**)"], deny: ["Bash(rm -rf *)"] });
	loader.writeProjectPermissionsFile(cwd, { ask: ["Read(./.env)"], allow: ["Bash(pnpm test:*)"] });
	loader.loadMergedPermissionRules(cwd);
	results.loadMergedPermissionRulesUs = await bench(500, async () => {
		loader.loadMergedPermissionRules(cwd);
	});
	rmSync(cwd, { recursive: true, force: true });
}

// 4. path-safety: isOutsideCwd on a deep not-yet-existing path and on an existing one
{
	const cwd = mkdtempSync(join(tmpdir(), "bench-path-"));
	const { isOutsideCwd } = await mod("extensions/modes/path-safety.ts");
	const deep = join(cwd, ...Array.from({ length: 12 }, (_, i) => `seg${i}`), "file.ts");
	const existing = join(cwd, "exists.txt");
	writeFileSync(existing, "x");
	results.isOutsideCwdDeepMissingUs = await bench(5000, async () => {
		isOutsideCwd(deep, cwd);
	});
	results.isOutsideCwdExistingUs = await bench(5000, async () => {
		isOutsideCwd(existing, cwd);
	});
	rmSync(cwd, { recursive: true, force: true });
}

if (JSON_OUT) console.log(JSON.stringify(results));
else {
	const width = Math.max(...Object.keys(results).map((k) => k.length));
	for (const [k, v] of Object.entries(results)) {
		const unit = typeof v === "number" && k.endsWith("Us") ? " µs" : "";
		console.log(`${k.padEnd(width)}  ${v === null ? "n/a" : typeof v === "number" ? `${v}${unit}` : v}`);
	}
}
