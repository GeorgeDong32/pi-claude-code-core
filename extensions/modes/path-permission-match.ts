
import path from "node:path"
import { remember } from "../../lib/bounded-map.ts"
import { expandUserPath, realpathNearestExisting } from "./path-safety.ts"

type Platform = NodeJS.Platform

// win32 path arithmetic runs on any host, so the Windows rules are unit-testable on macOS and Linux.
const impl = (platform: Platform) => (platform === "win32" ? path.win32 : path)

function normalize(p: string, platform: Platform): string {
	const slashes = p.replace(/\\/g, "/")
	return platform === "win32" ? slashes.toLowerCase() : slashes
}

export function resolveRulePath(pattern: string, cwd: string, platform: Platform = process.platform): string {
	const P = impl(platform)
	const p = expandUserPath(pattern.trim(), platform)
	if (p.startsWith("//")) {
		return P.resolve(p.slice(1))
	}
	if (P.isAbsolute(p)) {
		return P.resolve(p)
	}
	return P.resolve(cwd, p)
}

function escapeRegex(s: string): string {
	return s.replace(/[.+*?^${}()|[\]\\]/g, "\\$&")
}

const GLOBSTAR_DIR = "\x00GLOBSTAR_DIR\x00"
const GLOBSTAR = "\x00GLOBSTAR\x00"
const compiledGlobs = new Map<string, RegExp>()
const COMPILED_GLOBS_LIMIT = 256

// `/**/` spans zero or more directories (CC gitignore semantics), a bare `**`
// spans anything including separators, `*` stays inside one segment, and
// runs of stars collapse. The `s` flag lets `**` cross newlines.
function compileGlob(globPattern: string, platform: Platform): RegExp {
	const key = `${platform}\0${globPattern}`
	const cached = compiledGlobs.get(key)
	if (cached) return cached
	let g = globPattern.replace(/\\/g, "/").replace(/\*{2,}/g, "**")
	g = g.replaceAll(`/**/`, `/${GLOBSTAR_DIR}`)
	g = g.replaceAll(`**`, GLOBSTAR)
	g = escapeRegex(g)
	g = g.replaceAll(GLOBSTAR_DIR, `(?:.*/)?`)
	g = g.replaceAll(GLOBSTAR, `.*`)
	g = g.replace(/\\\*/g, "[^/]*")
	const compiled = new RegExp(`^${g}$`, platform === "win32" ? "is" : "s")
	remember(compiledGlobs, key, compiled, COMPILED_GLOBS_LIMIT)
	return compiled
}

function globToRegex(globPattern: string, platform: Platform): RegExp {
	return compileGlob(globPattern, platform)
}

/** `realTargetPath`, when given, is the target resolved through symlinks
 * (`realpathNearestExisting`); a caller testing many rules computes it once
 * per tool call. Either spelling of the target may satisfy the rule. */
export function pathMatchesRulePattern(
	targetPath: string,
	rulePattern: string,
	cwd: string,
	targetCwd: string = cwd,
	platform: Platform = process.platform,
	realTargetPath?: string,
): boolean {
	if (!rulePattern || rulePattern === "*") return true

	const P = impl(platform)
	const expanded = expandUserPath(targetPath, platform)
	const resolvedTarget = P.resolve(P.isAbsolute(expanded) ? expanded : P.resolve(targetCwd, targetPath))
	const normalizedTarget = normalize(resolvedTarget, platform)

	const ruleResolved = resolveRulePath(rulePattern, cwd, platform)
	const normalizedRule = normalize(ruleResolved, platform)

	if (rulePattern.includes("*")) {
		const re = globToRegex(normalizedRule, platform)
		return re.test(normalizedTarget) || re.test(normalizedRealTarget())
	}

	const under = (p: string) =>
		normalizedRule.endsWith("/") ? p.startsWith(normalizedRule) : p.startsWith(normalizedRule + "/") || p === normalizedRule
	return under(normalizedTarget) || under(normalizedRealTarget())

	function normalizedRealTarget(): string {
		return normalize(realTargetPath ?? realpathNearestExisting(resolvedTarget, platform), platform)
	}
}

export function suggestPathAllowRule(
	toolName: "Read" | "Edit" | "Write",
	targetPath: string,
	cwd: string,
	platform: Platform = process.platform,
): string {
	const P = impl(platform)
	const expanded = expandUserPath(targetPath, platform)
	const resolved = P.isAbsolute(expanded) ? expanded : P.resolve(cwd, targetPath)

	const rel = P.relative(cwd, resolved)
	if (!rel.startsWith("..") && !P.isAbsolute(rel)) {
		const dir = rel.split(/[\\/]/)[0]
		return rel.includes("/") || rel.includes("\\") ? `${toolName}(./${dir}/**)` : `${toolName}(./${rel})`
	}

	return `${toolName}(${targetPath})`
}

export function pathToolMatchesRuleContent(
	toolName: "Read" | "Edit" | "Write",
	targetPath: string,
	ruleContent: string | undefined,
	cwd: string,
	targetCwd: string = cwd,
	platform: Platform = process.platform,
	realTargetPath?: string,
): boolean {
	if (ruleContent === undefined) {
		return true
	}
	return pathMatchesRulePattern(targetPath, ruleContent, cwd, targetCwd, platform, realTargetPath)
}
