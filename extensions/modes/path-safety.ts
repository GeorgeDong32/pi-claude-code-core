import { existsSync, readdirSync, realpathSync } from "node:fs"
import { remember } from "../../lib/bounded-map.ts"
import { createHash } from "node:crypto"
import path from "node:path"
import { userHome } from "../../lib/agent-dir.ts"
import { isInsideDir, samePath } from "../../lib/path-compare.ts"

type Platform = NodeJS.Platform

// win32 path arithmetic runs on any host, so the Windows rules are unit-testable on macOS and Linux.
const impl = (platform: Platform) => (platform === "win32" ? path.win32 : path)

export function expandUserPath(p: string, platform: Platform = process.platform): string {
	const home = userHome()
	if (p === "~") return home
	if (p.startsWith("~/")) return impl(platform).join(home, p.slice(2))
	if (platform === "win32" && p.startsWith("~\\")) return path.win32.join(home, p.slice(2))
	return p
}

/** The path with every symlink resolved as far as it exists: a file that does
 * not exist yet resolves through its nearest existing ancestor, so a symlinked
 * directory cannot hide where a new file will land. */
export function realpathNearestExisting(p: string, platform: Platform = process.platform): string {
	const P = impl(platform)
	let probe = p
	const tail: string[] = []
	while (!existsSync(probe)) {
		const parent = P.dirname(probe)
		if (parent === probe) return p
		tail.unshift(P.basename(probe))
		probe = parent
	}
	try {
		const real = realpathSync(probe)
		return tail.length === 0 ? real : P.join(real, ...tail)
	} catch {
		return p
	}
}

export function isOutsideCwd(targetPath: string, cwd: string, platform: Platform = process.platform): boolean {
	if (!targetPath) return false
	const P = impl(platform)
	const p = expandUserPath(targetPath, platform)
	const resolved = P.isAbsolute(p)
		? P.resolve(p)
		: P.resolve(cwd, p)
	const cwdAbs = P.resolve(cwd)

	if (samePath(resolved, cwdAbs, platform)) return false
	if (!isInsideDir(resolved, cwdAbs, platform)) return true

	return pathEscapesCwdViaSymlink(resolved, cwdAbs, platform)
}

// The nearest existing ancestor decides: if it resolves inside the real cwd,
// every ancestor above it does too, and the missing tail cannot redirect.
function pathEscapesCwdViaSymlink(target: string, cwdAbs: string, platform: Platform): boolean {
	try {
		const realCwd = realpathNearestExisting(cwdAbs, platform)
		const real = realpathNearestExisting(target, platform)
		if (samePath(real, realCwd, platform)) return false
		return !isInsideDir(real, realCwd, platform)
	} catch {
		return false
	}
}

export function commandTargetsOutsideCwd(command: string, cwd: string, platform: Platform = process.platform): boolean {
	if (!command || !command.trim()) return false;

	if (/(^|[\s;&|('])(\/[A-Za-z0-9_\-])/.test(command)) return true;

	if (/(^|[\s;&|()])(~|\$HOME|\$TMPDIR|\$TMP|\$PWD\b)/.test(command)) return true;

	if (/(^|[\s;&|(])\.\.($|[\s/&|)])/.test(command)) return true;

	if (platform === "win32") {
		// A drive-letter path at a word boundary (`C:\x`); never `https://` or a clock time.
		if (/(^|[\s;&|('"=])[A-Za-z]:[\\/]/.test(command)) return true;
		if (/%(USERPROFILE|TEMP|TMP|APPDATA|LOCALAPPDATA)%/i.test(command)) return true;
		if (/\$env:(USERPROFILE|TEMP|TMP|APPDATA|LOCALAPPDATA)\b/i.test(command)) return true;
		if (/\$(USERPROFILE|LOCALAPPDATA|APPDATA)\b/.test(command)) return true;
	}

	return false;
}

const SENSITIVE_DIR_NAMES = new Set([".git"])
const SENSITIVE_FILE_PATTERN =
	/^\.env(?:\.|$)|^id_rsa$|^id_ed25519$|^credentials$/

function pathHasSensitiveSegment(resolvedPath: string, platform: Platform): boolean {
	const parts = platform === "win32" ? resolvedPath.split(/[\\/]/) : resolvedPath.split(path.sep)
	for (const raw of parts) {
		const part = platform === "win32" ? raw.toLowerCase() : raw
		if (SENSITIVE_DIR_NAMES.has(part)) return true
		if (SENSITIVE_FILE_PATTERN.test(part)) return true
	}
	return false
}

export function isSensitivePath(targetPath: string, cwd: string, platform: Platform = process.platform): boolean {
	if (!targetPath) return false
	const P = impl(platform)
	const p = expandUserPath(targetPath, platform)
	const resolved = P.isAbsolute(p)
		? P.resolve(p)
		: P.resolve(cwd, p)
	return pathHasSensitiveSegment(resolved, platform)
}


export const CC_DANGEROUS_FILES: readonly string[] = [
	".gitconfig",
	".gitmodules",
	".bashrc",
	".bash_profile",
	".zshrc",
	".zprofile",
	".profile",
	".ripgreprc",
	".mcp.json",
	".claude.json",
]

export const CC_EXTRA_FILES_EXACT: readonly string[] = [
	"id_rsa",
	"id_ed25519",
	"credentials",
]

export const CC_DANGEROUS_DIRECTORIES: readonly string[] = [
	".git",
	".vscode",
	".idea",
	".claude",
	".ssh",
	".gnupg",
]

export function isCcSafetyPath(targetPath: string, cwd: string, platform: Platform = process.platform): boolean {
	if (!targetPath) return false
	const P = impl(platform)
	const p = expandUserPath(targetPath, platform)
	const resolved = P.isAbsolute(p)
		? P.resolve(p)
		: P.resolve(cwd, p)
	if (ccPathHasSensitiveSegment(resolved, platform)) return true
	const real = realpathNearestExisting(resolved, platform)
	return !samePath(real, resolved, platform) && ccPathHasSensitiveSegment(real, platform)
}

function ccPathHasSensitiveSegment(resolvedPath: string, platform: Platform): boolean {
	const segments = platform === "win32" ? resolvedPath.split(/[\\/]/) : resolvedPath.split(path.sep)
	const fileName = segments.at(-1) ?? ""
	const lowerFile = fileName.toLowerCase()
	for (let i = 0; i < segments.length; i++) {
		const lower = segments[i]!.toLowerCase()
		if (!CC_DANGEROUS_DIRECTORIES.some((d) => d === lower)) continue
		if (lower === ".claude") {
			const next = segments[i + 1]
			if (next !== undefined && next.toLowerCase() === "worktrees") continue
		}
		return true
	}
	if (CC_DANGEROUS_FILES.some((d) => d === lowerFile)) return true
	if (CC_EXTRA_FILES_EXACT.some((d) => d === lowerFile)) return true
	if (/^\.env(?:\.|$)/.test(lowerFile)) return true
	return false
}

export function commandReferencesSensitivePath(command: string, platform: Platform = process.platform): boolean {
	if (!command.trim()) return false
	if (/(?:^|[\s;&|('"[(])\.git(?:\/|\s|$|['")\]])/.test(command)) return true
	if (/(?:^|[\s;&|('"[(])\.env(?:\.|\s|$|['")\]])/.test(command)) return true
	if (/\bid_rsa\b/.test(command)) return true
	if (/\bid_ed25519\b/.test(command)) return true
	if (/(?:^|[\s;&|()])~\/\.ssh\b/.test(command)) return true
	if (/(?:^|[\s;&|()])\$HOME\/\.ssh\b/.test(command)) return true
	if (platform === "win32") {
		if (/(?:^|[\s;&|('"[(])\.git(?:\\|\s|$|['")\]])/.test(command)) return true
		if (/(?:^|[\s;&|('"[(])\.env(?:\\|\s|$|['")\]])/.test(command)) return true
		if (/(?:^|[\s;&|()])~[\\/]\.ssh\b/.test(command)) return true
		if (/\$env:(?:USERPROFILE|TEMP|TMP|APPDATA|LOCALAPPDATA)[\\/]\.ssh\b/i.test(command)) return true
		if (/%(?:USERPROFILE|TEMP|TMP|APPDATA|LOCALAPPDATA)%[\\/]\.ssh\b/i.test(command)) return true
	}
	return false
}

export function findProjectRoot(cwd: string): string | null {
	let dir = path.resolve(cwd);
	for (let i = 0; i < 20; i++) {
		if (dir === path.dirname(dir)) return null;
		if (
			existsSync(path.join(dir, ".git")) ||
			existsSync(path.join(dir, "package.json"))
		) {
			return dir;
		}
		dir = path.dirname(dir);
	}
	return null;
}

const projectIdCache = new Map<string, string>()

export function projectIdCacheSize(): number {
	return projectIdCache.size
}

export function getProjectId(cwd: string): string {
	const cached = projectIdCache.get(cwd)
	if (cached) return cached
	try {
		const piDir = path.join(cwd, ".pi")
		if (existsSync(piDir)) {
			const entries = readdirSync(piDir)
			const match = entries.find((e) =>
				/^permission-modes-[a-f0-9]+\.md$/.test(e),
			)
			if (match) {
				const id = match.replace(/^permission-modes-/, "").replace(/\.md$/, "")
				remember(projectIdCache, cwd, id, 64)
				return id
			}
		}
	} catch {
	}
	return hashPath(cwd)
}

export function hashPath(p: string): string {
	return createHash("sha256").update(p).digest("hex").slice(0, 8)
}


export function isInsideProject(
	targetPath: string,
	cwd: string,
	projectRoot?: string | null,
	platform: Platform = process.platform,
): boolean {
	const root = projectRoot ?? findProjectRoot(cwd);
	if (!root) return false;
	const P = impl(platform)
	const resolved = P.isAbsolute(targetPath)
		? P.resolve(targetPath)
		: P.resolve(cwd, targetPath);
	return isInsideDir(resolved, P.resolve(root), platform);
}
