import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { coreAgentDir } from "./agent-dir.ts";

export function sanitizePath(p: string): string {
	return p.replace(/[/\\]/g, "-");
}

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
		const resolved = out === ".git" ? cwd : (out.match(/^(.*)\/\.git$/) ?? [])[1];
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

/** Project layer directory, keyed by the git root (falls back to cwd). */
export function projectsDirFor(cwd: string, home?: string): string {
	const root = gitCanonicalRoot(cwd) ?? cwd;
	return join(agentDir(home), "projects", sanitizePath(root));
}

/** Default notes directory: `<projects dir>/memory`. */
export function defaultNotesDir(cwd: string, home?: string): string {
	return join(projectsDirFor(cwd, home), "memory");
}

/** Sessions dir for a cwd, named exactly like pi's SessionManager:
 * `--` + cwd without its leading slash and with `/`, `\`, `:` replaced by `-`
 * + `--` (the projects layer uses the bare-sanitized path instead). */
export function sessionsDirFor(cwd: string, home?: string): string {
	const safe = `--${resolve(cwd).replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
	const sessions = process.env.PI_CODING_AGENT_SESSION_DIR ?? join(base(home), "sessions");
	return join(sessions, safe);
}
