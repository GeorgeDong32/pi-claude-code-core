
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import path from "node:path";
import { isInsideDir, samePath } from "../../lib/path-compare.ts";
import { expandUserPath, realpathNearestExisting } from "./path-safety.ts";

export interface ProtectedPathsInput {
	home: string;
	cwd: string;
	/** Defaults to `<home>/.pi/agent`; the host's agent dir when the caller knows it. */
	agentDir?: string;
	/** Path semantics of the platform the paths belong to; defaults to this process. */
	platform?: NodeJS.Platform;
}

export interface ProtectedPathMatch {
	kind: string;
	path: string;
}

interface ProtectedEntry {
	kind: string;
	path: string;
	dir: boolean;
}

function protectedEntries(opts: ProtectedPathsInput): ProtectedEntry[] {
	const agent = opts.agentDir ?? join(opts.home, ".pi", "agent");
	return [
		{ kind: "modes-permissions-file", path: join(agent, "permission-modes.json"), dir: false },
		{ kind: "global-rules-dir", path: join(agent, "rules"), dir: true },
		{ kind: "project-rules-dir", path: join(opts.cwd, ".pi", "rules"), dir: true },
		{ kind: "compat-rules-dir", path: join(opts.cwd, ".claude", "rules"), dir: true },
		{ kind: "host-settings-file", path: join(agent, "settings.json"), dir: false },
	];
}

export function protectedPathFiles(opts: ProtectedPathsInput): string[] {
	const files: string[] = [];
	for (const entry of protectedEntries(opts)) {
		if (!entry.dir) {
			if (existsSync(entry.path)) files.push(entry.path);
			continue;
		}
		try {
			for (const name of readdirSync(entry.path)) {
				const full = join(entry.path, name);
				if (statSync(full).isFile()) files.push(full);
			}
		} catch {
		}
	}
	return files;
}

export function matchProtectedPath(target: string, opts: ProtectedPathsInput): ProtectedPathMatch | null {
	const platform = opts.platform ?? process.platform;
	const P = platform === "win32" ? path.win32 : path;
	const resolvedTarget = realpathNearestExisting(P.resolve(opts.cwd, expandUserPath(target, platform)), platform);
	for (const entry of protectedEntries(opts)) {
		const entryPath = realpathNearestExisting(entry.path, platform);
		const hit = entry.dir ? isInsideDir(resolvedTarget, entryPath, platform) : samePath(resolvedTarget, entryPath, platform);
		if (hit) return { kind: entry.kind, path: entry.path };
	}
	return null;
}

export function protectedPathBlockReason(match: { kind: string; path: string }): string {
	return (
		`blocked: ${match.path} is a protected ${match.kind} — an agent self-modification boundary file ` +
		`(entropy control [C4]). If this change is intentional, edit the file manually with your editor ` +
		`instead of using write/edit tools. bypassPermissions mode does not exempt this guard.`
	);
}

