
import path from "node:path"
import { expandUserPath } from "./path-safety.ts"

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

function globToRegex(globPattern: string, platform: Platform): RegExp {
	let g = globPattern.replace(/\\/g, "/")
	g = g.replace(/\*\*/g, "\x00GLOBSTAR\x00")
	g = escapeRegex(g)
	g = g.replace(/\x00GLOBSTAR\x00/g, ".*")
	g = g.replace(/\\\*/g, "[^/]*")
	return new RegExp(`^${g}$`, platform === "win32" ? "i" : "")
}

export function pathMatchesRulePattern(
	targetPath: string,
	rulePattern: string,
	cwd: string,
	targetCwd: string = cwd,
	platform: Platform = process.platform,
): boolean {
	if (!rulePattern || rulePattern === "*") return true

	const P = impl(platform)
	const expanded = expandUserPath(targetPath, platform)
	const resolvedTarget = P.resolve(P.isAbsolute(expanded) ? expanded : P.resolve(targetCwd, targetPath))
	const normalizedTarget = normalize(resolvedTarget, platform)

	const ruleResolved = resolveRulePath(rulePattern, cwd, platform)
	const normalizedRule = normalize(ruleResolved, platform)

	if (rulePattern.includes("*")) {
		return globToRegex(normalizedRule, platform).test(normalizedTarget)
	}

	if (normalizedTarget === normalizedRule) return true
	if (normalizedRule.endsWith("/")) {
		return normalizedTarget.startsWith(normalizedRule)
	}
	return (
		normalizedTarget.startsWith(normalizedRule + "/") ||
		normalizedTarget === normalizedRule
	)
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
): boolean {
	if (ruleContent === undefined) {
		return true
	}
	return pathMatchesRulePattern(targetPath, ruleContent, cwd, targetCwd, platform)
}
