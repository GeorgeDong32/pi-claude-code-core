#!/usr/bin/env node
// Runtime console lint: pi gives extensions no logger and never redirects
// stderr, so a console call in extension or lib code lands on the tty inside
// the fullscreen editor. Zero dependencies; part of `pnpm run check`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const SCANDIRS = ["extensions", "lib"];
const SKIP_PATH = [/\/node_modules\//, /\/archive\//, /\.test\.ts$/, /\/tests\//];
const CONSOLE_CALL = /\bconsole\.(log|warn|error|info|debug|trace)\(/;

function* walk(dir) {
	for (const entry of readdirSync(dir)) {
		const abs = join(dir, entry);
		if (statSync(abs).isDirectory()) yield* walk(abs);
		else if (/\.(ts|mts|js|mjs)$/.test(entry)) yield abs;
	}
}

const violations = [];
let scanned = 0;
for (const dir of SCANDIRS) {
	for (const abs of walk(join(ROOT, dir))) {
		const rel = relative(ROOT, abs);
		if (SKIP_PATH.some((re) => re.test(rel))) continue;
		scanned += 1;
		readFileSync(abs, "utf8").split("\n").forEach((line, index) => {
			if (CONSOLE_CALL.test(line)) {
				violations.push(`${rel}:${index + 1} [no-console-in-runtime] ${line.trim().slice(0, 100)}`);
			}
		});
	}
}

if (violations.length > 0) {
	console.error(`lint-console: ${violations.length} violation(s) — never call console.* in runtime extensions (writes to stderr/tty and corrupts fullscreen editor): use diag.warn() / diag.error() from lib/diag.ts`);
	for (const v of violations) console.error(`  ${v}`);
	process.exit(1);
}
console.log(`lint-console: OK (${scanned} runtime files scanned)`);
