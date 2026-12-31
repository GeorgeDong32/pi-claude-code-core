#!/usr/bin/env node
import { spawnSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

// Package CLIs run through node and their JS entry: the node_modules/.bin shims
// cannot be exec'd on Windows (EINVAL / ENOENT) and are not what pnpm ships
// everywhere.
function packageCli(packageName, entry) {
	const cli = join(repoRoot, "node_modules", packageName, ...entry.split("/"));
	if (!existsSync(cli)) {
		console.error(`check: ${packageName} is not installed (${cli}); run pnpm install`);
		process.exit(1);
	}
	return cli;
}

for (const script of ["lint-comments.mjs", "lint-console.mjs"]) {
	const { status } = spawnSync(process.execPath, [join(repoRoot, "scripts", script)], { stdio: "inherit" });
	if (status !== 0) process.exit(status ?? 1);
}

const oxlint = spawn(process.execPath, [packageCli("oxlint", "dist/cli.js"), "--deny-warnings"], { stdio: "inherit" });

function runTsc(args) {
	const result = spawnSync(process.execPath, [packageCli("typescript", "bin/tsc"), ...args], { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
	return { ok: result.status === 0, output: (result.stdout ?? "") + (result.stderr ?? "") };
}

const fast = process.argv.includes("--fast");

// Both projects share a tsconfig, so their buildinfo files live apart and the
// two type checks run concurrently.
const main = fast ? { ok: true, output: "" } : runTsc(["-p", "tsconfig.json", "--incremental", "--tsBuildInfoFile", join(repoRoot, "main.tsbuildinfo")]);
const contracts = fast ? { ok: true, output: "" } : runTsc(["-p", "tsconfig.contracts.json", "--incremental", "--tsBuildInfoFile", join(repoRoot, "contracts.tsbuildinfo")]);

const oxlintOk = (await new Promise((resolve) => oxlint.on("close", resolve))) === 0;

if (!main.ok) {
	process.stdout.write(main.output);
	console.error("check: MAIN project has type errors");
}
if (!contracts.ok) {
	process.stdout.write(contracts.output);
	console.error("check: CONTRACT project has type errors");
}
if (!main.ok || !contracts.ok || !oxlintOk) process.exit(1);
console.log(fast ? "check(fast): lint OK; oxlint OK" : "check: lint OK; oxlint OK; main OK; contracts OK");
