import { execSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { basename, join, resolve } from "node:path";
import { coreAgentDir, userHome } from "./agent-dir.ts";
import { samePath } from "./path-compare.ts";

const gitRootCache = new Map<string, string | null>();

export function gitCanonicalRoot(cwd: string): string | null {
	const cached = gitRootCache.get(cwd);
	if (cached !== undefined) return cached;
	const root = gitCanonicalRootUncached(cwd);
	gitRootCache.set(cwd, root);
	return root;
}

function gitCanonicalRootUncached(cwd: string): string | null {
	// This machine's git (2.56) echoes `--git-common-directory` back instead
	// of a path; `--show-toplevel` is the universally supported form and
	// returns the worktree root directly.
	try {
		const toplevel = execSync("git rev-parse --show-toplevel", {
			cwd,
			encoding: "utf-8",
			stdio: ["ignore", "pipe", "pipe"],
		}).trim();
		if (toplevel && !toplevel.startsWith("--") && existsSync(toplevel)) return toplevel;
	} catch {
	}
	try {
		const out = execSync("git rev-parse --git-common-directory", {
			cwd,
			encoding: "utf-8",
			stdio: ["ignore", "pipe", "pipe"],
		}).trim();
		if (!out || out.startsWith("--")) return null;
		const resolved = out === ".git" ? cwd : (out.match(/^(.*)[/\\]\.git$/) ?? [])[1];
		return resolved && existsSync(resolved) ? resolved : null;
	} catch {
		return null;
	}
}

/** Agent dir base: an explicit `home` keeps the `<home>/.pi/agent` layout
 * (tests sandbox HOME); without one the host decides — `--agent-dir` and
 * PI_CODING_AGENT_DIR move everything core reads. */
function base(home?: string): string {
	return home === undefined ? coreAgentDir() : join(home, ".pi", "agent");
}

export function agentDir(home?: string): string {
	return base(home);
}

export function localHostName(): string {
	return hostname().replace(/\.local$/, "");
}

/** This machine's notes directory for a project inside the agent-notes vault:
 * `<vault>/<LocalHostName>-<project>`, keyed by the git root (falls back to
 * cwd); the home directory itself is the `global-agent-config` project. */
export function vaultNotesDir(cwd: string, vaultDir: string, host = localHostName()): string {
	const root = gitCanonicalRoot(cwd) ?? resolve(cwd);
	const home = userHome();
	const project = samePath(root, resolve(home)) ? "global-agent-config" : basename(root);
	return join(vaultDir, `${host}-${project}`);
}

/** The same project on every machine: this machine's directory first, then
 * the other machines' directories that exist in the vault, by name. */
export function vaultNotesDirs(cwd: string, vaultDir: string, host = localHostName()): string[] {
	const local = vaultNotesDir(cwd, vaultDir, host);
	const suffix = local.slice(vaultDir.length + 1 + host.length);
	let entries: string[] = [];
	try {
		entries = readdirSync(vaultDir).filter((name) => name !== basename(local) && name.endsWith(suffix) && isDirectory(join(vaultDir, name)));
	} catch {
		return [local];
	}
	return [local, ...entries.sort().map((name) => join(vaultDir, name))];
}

function isDirectory(path: string): boolean {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}

/** Sessions dir for a cwd, named exactly like pi's SessionManager:
 * `--` + cwd without its leading slash and with `/`, `\`, `:` replaced by `-`
 * + `--` (the projects layer uses the bare-sanitized path instead). */
export function sessionsDirFor(cwd: string, home?: string): string {
	const safe = `--${resolve(cwd).replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
	const sessions = process.env.PI_CODING_AGENT_SESSION_DIR ?? join(base(home), "sessions");
	return join(sessions, safe);
}
