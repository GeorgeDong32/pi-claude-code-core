
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs"
import { remember } from "../../lib/bounded-map.ts"
import { diag, errorText } from "../../lib/diag.ts"
import { spawnSync } from "node:child_process"
import { readJson, readJsonCached, writeJsonAtomic } from "../../lib/settings.ts"
import path from "node:path"
import {
	getConfigPath,
	setConfigPath,
	loadPermissionModesConfig,
	type PermissionModesConfig,
} from "./config.ts"
import { getProjectId } from "./path-safety.ts"
import {
	type PermissionBehavior,
	type PermissionRule,
	type PermissionsConfig,
	mergePermissionRules,
	rulesFromPermissionsConfig,
} from "./permissions.ts"
import {
	permissionRuleValueFromString,
	permissionRuleValueToString,
} from "./permission-rule-parser.ts"

export type PermissionRuleDestination = "global" | "project" | "local"

export function setGlobalConfigPathForTests(p: string): void {
	setConfigPath(p)
}

export function getProjectPermissionsDir(cwd: string): string {
	const id = getProjectId(cwd)
	return path.join(cwd, ".pi", "projects", id)
}

export function getProjectPermissionsPath(
	cwd: string,
	local = false,
): string {
	const dir = getProjectPermissionsDir(cwd)
	return path.join(
		dir,
		local ? "permissions.local.json" : "permissions.json",
	)
}

function readJsonFile(filePath: string): PermissionsConfig | null {
	const parsed = readJsonCached<{ permissions?: PermissionsConfig } & PermissionsConfig>(
		filePath,
		{} as { permissions?: PermissionsConfig } & PermissionsConfig,
		(reason) => {
			if (reason === "malformed" || reason === "non-object") {
				diag.warn(`[permission-modes] Failed to read ${filePath}: invalid JSON`)
			}
		},
	)
	if (parsed.permissions) return parsed.permissions
	if (parsed.allow || parsed.deny || parsed.ask) return parsed
	return null
}

function loadGlobalPermissions(): PermissionRule[] {
	const config = loadPermissionModesConfig()
	const perms = config.permissions
	if (!perms) return []
	return rulesFromPermissionsConfig(perms, "global")
}

function loadProjectPermissions(
	cwd: string,
	local: boolean,
): PermissionRule[] {
	const filePath = getProjectPermissionsPath(cwd, local)
	const perms = readJsonFile(filePath)
	if (!perms) return []
	return rulesFromPermissionsConfig(
		perms,
		local ? "local" : "project",
	)
}

const mergedRulesCache = new Map<string, { fingerprint: string; rules: PermissionRule[] }>()

function fileStamp(path: string): string {
	try {
		const stats = statSync(path)
		return `${stats.mtimeMs}:${stats.size}`
	} catch {
		return "-"
	}
}

// Every tool call reads the merged rules (modes adjudication, mcp-gov). The
// three files' stamps are the fingerprint; writers invalidate explicitly so a
// same-millisecond rewrite of equal length is never served stale.
export function loadMergedPermissionRules(cwd: string): PermissionRule[] {
	const globalPath = getConfigPath()
	const fingerprint = [globalPath, getProjectPermissionsPath(cwd, false), getProjectPermissionsPath(cwd, true)]
		.map(fileStamp)
		.join("|")
	const key = `${cwd}\0${globalPath}`
	const cached = mergedRulesCache.get(key)
	if (cached && cached.fingerprint === fingerprint) return cached.rules
	const rules = mergePermissionRules(
		loadGlobalPermissions(),
		loadProjectPermissions(cwd, false),
		loadProjectPermissions(cwd, true),
	)
	remember(mergedRulesCache, key, { fingerprint, rules }, 32)
	return rules
}

export function invalidatePermissionRulesCache(): void {
	mergedRulesCache.clear()
}

function normalizeRuleString(rule: string): string {
	return permissionRuleValueToString(permissionRuleValueFromString(rule))
}

function writePermissionsToFile(
	filePath: string,
	behavior: PermissionBehavior,
	newRules: string[],
	isGlobalConfig: boolean,
): boolean {
	try {
		mkdirSync(path.dirname(filePath), { recursive: true })

		let corrupted = false
		let data = readJson<Record<string, unknown>>(filePath, {}, (reason) => {
			if (reason === "malformed" || reason === "non-object") corrupted = true
		})
		if (corrupted) {
			diag.warn(`[permission-modes] Failed to write ${filePath}: invalid JSON`)
			return false
		}

		const existing =
			(isGlobalConfig
				? ((data.permissions as PermissionsConfig | undefined) ??
					(data as PermissionsConfig))
				: ((data.permissions as PermissionsConfig | undefined) ??
					(data as PermissionsConfig))) ?? {}

		const behaviorList = [...(existing[behavior] ?? [])]
		const normalizedSet = new Set(
			behaviorList.map((r) => normalizeRuleString(String(r))),
		)

		for (const rule of newRules) {
			const norm = normalizeRuleString(rule)
			if (!normalizedSet.has(norm)) {
				behaviorList.push(norm)
				normalizedSet.add(norm)
			}
		}

		const updatedPerms: PermissionsConfig = {
			...existing,
			[behavior]: behaviorList,
		}

		if (isGlobalConfig) {
			data.permissions = updatedPerms
		} else {
			data = { permissions: updatedPerms }
		}

		writeJsonAtomic(filePath, data)
		invalidatePermissionRulesCache()
		return true
	} catch (err) {
		diag.warn(`[permission-modes] Failed to write ${filePath}: ${errorText(err)}`)
		return false
	}
}

export function addPermissionRule(opts: {
	rule: string
	behavior: PermissionBehavior
	destination: PermissionRuleDestination
	cwd: string
}): boolean {
	const norm = normalizeRuleString(opts.rule)

	if (opts.destination === "global") {
		return writePermissionsToFile(
			getConfigPath(),
			opts.behavior,
			[norm],
			true,
		)
	}

	const filePath = getProjectPermissionsPath(
		opts.cwd,
		opts.destination === "local",
	)

	return writePermissionsToFile(filePath, opts.behavior, [norm], false)
}

function isLocalPermissionsGitignored(cwd: string, entry: string): boolean {
	const check = spawnSync("git", ["check-ignore", "-q", entry], {
		cwd,
		stdio: "ignore",
	})
	if (!check.error && (check.status === 0 || check.status === 1)) {
		return check.status === 0
	}
	const gitignorePath = path.join(cwd, ".gitignore")
	if (!existsSync(gitignorePath)) return false
	try {
		return readFileSync(gitignorePath, "utf-8")
			.split("\n")
			.some((line) => line.trim() === entry)
	} catch {
		return false
	}
}

export function warnIfLocalPermissionsNotGitignored(
	cwd: string,
	notify?: (msg: string) => void,
): void {
	const localPath = getProjectPermissionsPath(cwd, true)
	if (!existsSync(localPath)) return
	const entry = path.relative(cwd, localPath)
	if (!isLocalPermissionsGitignored(cwd, entry)) {
		notify?.(
			`Tip: add ${entry} to .gitignore to keep personal permission rules private`,
		)
	}
}

export function writeProjectPermissionsFile(
	cwd: string,
	perms: PermissionsConfig,
	local = false,
): void {
	const filePath = getProjectPermissionsPath(cwd, local)
	writeJsonAtomic(filePath, { permissions: perms })
	invalidatePermissionRulesCache()
}

export function writeGlobalPermissionsConfig(
	perms: PermissionsConfig,
	configPath?: string,
): void {
	const filePath = configPath ?? getConfigPath()
	const data = readJson<PermissionModesConfig>(filePath, {})
	data.permissions = perms
	writeJsonAtomic(filePath, data)
	invalidatePermissionRulesCache()
}
