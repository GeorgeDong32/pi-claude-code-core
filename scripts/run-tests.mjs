#!/usr/bin/env node
import { execFileSync } from "node:child_process";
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

let failed = false;

const vitestTargets = [join(root, "test", "lib"), join(root, "extensions", "modes")].filter(existsSync);
if (vitestTargets.length > 0) {
	console.log(`[run-tests] vitest → ${vitestTargets.join(", ")}`);
	try {
		execFileSync(process.execPath, [cli("vitest", "vitest.mjs"), "run", ...vitestTargets], { stdio: "inherit", cwd: root });
	} catch {
		failed = true;
	}
} else {
	console.log("[run-tests] no vitest targets yet");
}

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

for (const dir of nodeTestDirs) {
	const files = testFiles(dir);
	if (files.length === 0) {
		console.log(`\n[run-tests] node:test → ${dir}: no *.test.ts files, skipped`);
		continue;
	}
	console.log(`\n[run-tests] node:test → ${dir}`);
	try {
		// The preload keeps node:test runs off the real agent dir's diag log, as test/support/diag-sink.ts does for vitest.
		// A file URL keeps the preload importable on Windows, where a bare C:\… path reads as a URL scheme.
		const preload = pathToFileURL(join(root, "test", "support", "diag-sink.ts")).href;
		execFileSync(process.execPath, [cli("tsx", "dist/cli.mjs"), "--test", "--import", preload, ...files], { stdio: "inherit", cwd: root });
	} catch {
		failed = true;
	}
}

process.exit(failed ? 1 : 0);
