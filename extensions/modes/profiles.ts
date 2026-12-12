
import { existsSync, mkdirSync } from "node:fs"
import { readJson, writeJsonAtomic } from "../../lib/settings.ts"
import { parseModelId as parseModelIdShared } from "../../lib/model-id.ts"
import { join } from "node:path"
import { coreAgentDir } from "../../lib/agent-dir.ts";
import { diag, errorText } from "../../lib/diag.ts";

export interface ModeConfig {
	model?: string
	effort?: string
}

export interface ModelProfile {
	ask?: string | ModeConfig
	plan?: string | ModeConfig
	auto?: string | ModeConfig
	bypass?: string | ModeConfig
}

export interface ModelProfilesConfig {
	active?: string
	[key: string]: ModelProfile | string | undefined
}

let _modelsPath: string | undefined;

export function getModelsPath(): string {
	return (_modelsPath ??= join(coreAgentDir(), "model-profiles.json"))
}

export function setModelsPath(p: string): void {
	_modelsPath = p
}



export function parseModelId(
	raw: string,
): { provider: string; model: string; thinkingLevel?: string } | null {
	const parsed = parseModelIdShared(raw)
	if (!parsed) return null
	return parsed.effort === undefined
		? { provider: parsed.provider, model: parsed.modelId }
		: { provider: parsed.provider, model: parsed.modelId, thinkingLevel: parsed.effort }
}

function readConfigFromDisk(): ModelProfilesConfig {
	return readJson<ModelProfilesConfig>(getModelsPath(), {}, (reason) => {
		if (reason === "malformed" || reason === "non-object") {
			diag.warn(`[permission-modes] Failed to load ${getModelsPath()}: invalid JSON`)
		}
	})
}

export function loadModelProfiles(): ModelProfilesConfig {
	return readConfigFromDisk()
}

export function ensureModelProfilesConfig(): ModelProfilesConfig {
	if (existsSync(getModelsPath())) return readConfigFromDisk()

	let defaultModelId = ""
	const settings = readJson<Record<string, unknown>>(
		join(coreAgentDir(), "settings.json"),
		{},
	)
	const provider = settings.defaultProvider || ""
	const model = settings.defaultModel || ""
	if (provider && model) defaultModelId = `${provider}/${model}`

	const defaults: ModelProfilesConfig = {
		active: "default",
		default: {
			ask: defaultModelId,
			plan: defaultModelId,
			auto: defaultModelId,
		},
	}

	try {
		writeJsonAtomic(getModelsPath(), defaults, { mode: 0o600 })
		diag.warn(`[permission-modes] Created ${getModelsPath()} with defaults`)
	} catch (err) {
		diag.warn(`[permission-modes] Failed to create ${getModelsPath()}: ${errorText(err)}`)
	}

	return defaults
}

function modelFromProfileEntry(
	entry: string | ModeConfig | undefined,
): string | undefined {
	if (entry === undefined) return undefined
	if (typeof entry === "string") return entry
	return entry.model
}

export function resolveModelForMode(
	config: ModelProfilesConfig,
	mode: "ask" | "plan" | "auto" | "bypass",
): string | undefined {
	const profileName = config.active || "default"
	const profile = config[profileName] as ModelProfile | undefined
	const fromActive = modelFromProfileEntry(profile?.[mode])
	if (fromActive) return fromActive

	if (profileName !== "default") {
		const def = config["default"] as ModelProfile | undefined
		return modelFromProfileEntry(def?.[mode])
	}
	return undefined
}

export function resolveEffortForMode(
	config: ModelProfilesConfig,
	mode: "ask" | "plan" | "auto" | "bypass",
): string | undefined {
	const profileName = config.active || "default"
	const profile = config[profileName] as ModelProfile | undefined
	const fromActive = effortFromProfileEntry(profile?.[mode])
	if (fromActive) return fromActive

	if (profileName !== "default") {
		const def = config["default"] as ModelProfile | undefined
		const fromDefault = effortFromProfileEntry(def?.[mode])
		if (fromDefault) return fromDefault
	}
	return undefined
}

function effortFromProfileEntry(
	entry: string | ModeConfig | undefined,
): string | undefined {
	if (entry === undefined) return undefined
	if (typeof entry === "string") {
		return parseModelId(entry)?.thinkingLevel
	}
	const trimmed = entry.effort?.trim()
	if (trimmed) return trimmed
	if (entry.model) return parseModelId(entry.model)?.thinkingLevel
	return undefined
}

export function getActiveProfileName(config: ModelProfilesConfig): string {
	return config.active || "default"
}

export function listProfiles(config: ModelProfilesConfig): string[] {
	return Object.keys(config).filter(
		(k) => k !== "active" && typeof config[k] === "object",
	)
}

let warnedRetiredKeys = false

/** `skills` / `tools` used to filter the prompt per mode; both moved out of
 * profiles when the system prompt became session-static (the skill list no
 * longer changes with the mode, and plan gates tools at call time). */
function warnRetiredKeys(entry: ModeConfig): void {
	if (warnedRetiredKeys || !("skills" in entry || "tools" in entry)) return
	warnedRetiredKeys = true
	diag.warn(
		"[permission-modes] model-profiles.json: the per-mode `skills` and `tools` keys are retired and ignored " +
			"(skills stay listed in every mode; plan mode gates tools at call time).",
	)
}

function normalizeModeEntry(
	entry: string | ModeConfig | undefined,
): ModeConfig {
	if (entry === undefined) return {}
	if (typeof entry === "string") return { model: entry }
	warnRetiredKeys(entry)
	return { model: entry.model, effort: entry.effort }
}

export function resolveModeConfig(
	config: ModelProfilesConfig,
	mode: "ask" | "plan" | "auto" | "bypass",
): ModeConfig {
	const profileName = config.active || "default"

	const profile = config[profileName] as ModelProfile | undefined
	if (profile) {
		const entry = profile[mode]
		if (entry !== undefined) return normalizeModeEntry(entry)
	}

	if (profileName !== "default") {
		const def = config["default"] as ModelProfile | undefined
		if (def) {
			const entry = def[mode]
			if (entry !== undefined) return normalizeModeEntry(entry)
		}
	}

	return {}
}

export function profileExists(
	config: ModelProfilesConfig,
	name: string,
): boolean {
	return typeof config[name] === "object" && config[name] !== null
}
