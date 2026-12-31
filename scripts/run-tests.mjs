#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

for (const key of ["PI_SUBAGENT_CHILD", "PI_SUBAGENT_PARENT_SESSION", "PERMISSION_MODES_INHERITED_MODE"]) {
	delete process.env[key];
}

// Package CLIs run through node and their JS entry: the node_modules/.bin shims
// cannot be exec'd on Windows (EINVAL / ENOENT) and are not what pnpm ships
// everywhere.
const cli = (packageName, entry) => {
	const file = join(root, "node_modules", packageName, ...entry.split("/"));
	if (!existsSync(file)) {
		console.error(`[run-tests] ${packageName} is not installed (${file}); run pnpm install`);
		process.exit(1);
	}
	return file;
};
const testFiles = (dir) => readdirSync(dir).filter((f) => f.endsWith(".test.ts")).sort().map((f) => join(dir, f));
const run = (args) => new Promise((resolve) => {
	const child = spawn(process.execPath, args, { stdio: "inherit", cwd: root });
	child.on("close", resolve);
});

let failed = false;

const vitestTargets = [join(root, "test", "lib"), join(root, "extensions", "modes")].filter(existsSync);
if (vitestTargets.length > 0) {
	console.log(`[run-tests] vitest → ${vitestTargets.join(", ")}`);
	const code = await run([cli("vitest", "vitest.mjs"), "run", ...vitestTargets]);
	if (code !== 0) failed = true;
} else {
	console.log("[run-tests] no vitest targets yet");
}

// One `tsx --test` process for every node:test directory: the runner forks a
// child per file with the same default concurrency it uses for plain `node
// --test`, so per-directory tsx cold starts and their serial spawn cost go
// away. File-level isolation keeps suites from sharing globals.
const nodeTestDirs = [
	join(root, "extensions", "effort", "tests"),
	join(root, "extensions", "goal", "tests"),
	join(root, "extensions", "review", "tests"),
	join(root, "extensions", "economy", "action-fusion", "tests"),
	join(root, "extensions", "economy", "observation-pack", "tests"),
	join(root, "extensions", "bg-shell", "tests"),
	join(root, "extensions", "compaction", "tests"),
	join(root, "extensions", "loop", "tests"),
].filter(existsSync);

const nodeFiles = nodeTestDirs.flatMap(testFiles);
if (nodeFiles.length > 0) {
	console.log(`[run-tests] node:test → ${nodeTestDirs.join(", ")}`);
	// The preload keeps node:test runs off the real agent dir's diag log, as test/support/diag-sink.ts does for vitest.
	// A file URL keeps the preload importable on Windows, where a bare C:\… path reads as a URL scheme.
	const preload = pathToFileURL(join(root, "test", "support", "diag-sink.ts")).href;
	const code = await run([cli("tsx", "dist/cli.mjs"), "--test", "--import", preload, ...nodeFiles]);
	if (code !== 0) failed = true;
} else {
	console.log("[run-tests] node:test → no *.test.ts files, skipped");
}

process.exit(failed ? 1 : 0);
