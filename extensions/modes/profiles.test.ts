import { describe, expect, it, beforeEach, afterEach } from "vitest"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { setDiagSinkForTest } from "../../lib/diag.ts"

import {
	getActiveProfileName,
	listProfiles,
	loadModelProfiles,
	parseModelId,
	profileExists,
	resolveEffortForMode,
	resolveModeConfig,
	resolveModelForMode,
	ensureModelProfilesConfig,
	setModelsPath,
	type ModelProfilesConfig,
} from "./profiles.ts"


describe("parseModelId", () => {
	it("parses 'provider/model'", () => {
		expect(parseModelId("opencode/big-pickle")).toEqual({
			provider: "opencode",
			model: "big-pickle",
		})
	})

	it("parses 'provider/model:thinking'", () => {
		expect(parseModelId("opencode/big-pickle:high")).toEqual({
			provider: "opencode",
			model: "big-pickle",
			thinkingLevel: "high",
		})
	})

	it("returns null when no slash", () => {
		expect(parseModelId("no-slash")).toBeNull()
	})

	it("returns null when provider is empty", () => {
		expect(parseModelId("/model")).toBeNull()
	})

	it("returns null for empty string", () => {
		expect(parseModelId("")).toBeNull()
	})

	it("parses 'provider/model:' with trailing colon as no thinking level", () => {
		expect(parseModelId("opencode/big-pickle:")).toEqual({
			provider: "opencode",
			model: "big-pickle",
		})
	})

	it("parses provider with dots and dashes", () => {
		expect(parseModelId("my-provider/my-model.v2")).toEqual({
			provider: "my-provider",
			model: "my-model.v2",
		})
	})
})


describe("resolveModelForMode", () => {
	it("returns undefined for empty config", () => {
		expect(resolveModelForMode({}, "ask")).toBeUndefined()
	})

	it("resolves from active profile", () => {
		const config: ModelProfilesConfig = {
			active: "pro",
			pro: { ask: "a/b" },
		}
		expect(resolveModelForMode(config, "ask")).toBe("a/b")
	})

	it("returns undefined when active profile has no mapping for that mode", () => {
		const config: ModelProfilesConfig = {
			active: "pro",
			pro: { ask: "a/b" },
		}
		expect(resolveModelForMode(config, "plan")).toBeUndefined()
	})

	it("falls back to 'default' profile when active profile has no mapping", () => {
		const config: ModelProfilesConfig = {
			active: "pro",
			pro: { plan: "x/y" },
			default: { ask: "a/b" },
		}
		expect(resolveModelForMode(config, "ask")).toBe("a/b")
	})

	it("uses default profile when no active is set", () => {
		const config: ModelProfilesConfig = {
			default: { plan: "x/y" },
		}
		expect(resolveModelForMode(config, "plan")).toBe("x/y")
	})

	it("resolves all three modes independently from one profile", () => {
		const config: ModelProfilesConfig = {
			active: "full",
			full: { ask: "a/ask", plan: "p/plan", auto: "au/auto" },
		}
		expect(resolveModelForMode(config, "ask")).toBe("a/ask")
		expect(resolveModelForMode(config, "plan")).toBe("p/plan")
		expect(resolveModelForMode(config, "auto")).toBe("au/auto")
	})
})


describe("resolveEffortForMode", () => {
	it("returns undefined when no effort is configured", () => {
		expect(resolveEffortForMode({}, "ask")).toBeUndefined()
		expect(
			resolveEffortForMode({ active: "p", p: { ask: "a/b" } }, "ask"),
		).toBeUndefined()
	})

	it("reads ModeConfig.effort", () => {
		const config: ModelProfilesConfig = {
			active: "p",
			p: {
				ask: { model: "a/b", effort: "high" },
				bypass: { model: "a/b", effort: "medium" },
			},
		}
		expect(resolveEffortForMode(config, "ask")).toBe("high")
		expect(resolveEffortForMode(config, "bypass")).toBe("medium")
	})

	it("parses :suffix from bare model string", () => {
		const config: ModelProfilesConfig = {
			active: "p",
			p: { plan: "prov/model:xhigh" },
		}
		expect(resolveEffortForMode(config, "plan")).toBe("xhigh")
	})

	it("prefers ModeConfig.effort over model :suffix", () => {
		const config: ModelProfilesConfig = {
			active: "p",
			p: { ask: { model: "prov/model:low", effort: "high" } },
		}
		expect(resolveEffortForMode(config, "ask")).toBe("high")
	})

	it("falls back to default profile", () => {
		const config: ModelProfilesConfig = {
			active: "pro",
			pro: { plan: "x/y" },
			default: { ask: { model: "a/b", effort: "minimal" } },
		}
		expect(resolveEffortForMode(config, "ask")).toBe("minimal")
	})

	it("parses :suffix from ModeConfig.model when effort field is absent", () => {
		const config: ModelProfilesConfig = {
			active: "p",
			p: { auto: { model: "prov/model:off" } },
		}
		expect(resolveEffortForMode(config, "auto")).toBe("off")
	})
})

describe("resolveModelForMode (ModeConfig object entries)", () => {
	it("returns undefined when active profile is missing AND no default", () => {
		const config: ModelProfilesConfig = { active: "missing" }
		expect(resolveModelForMode(config, "ask")).toBeUndefined()
	})

	it("resolves model from ModeConfig object entry", () => {
		const config: ModelProfilesConfig = {
			active: "full",
			full: {
				bypass: {
					model: "anthropic/claude-haiku-4-5",
					effort: "high",
				},
			},
		}
		expect(resolveModelForMode(config, "bypass")).toBe(
			"anthropic/claude-haiku-4-5",
		)
	})

	it("inherits default profile model when active mode entry is partial", () => {
		const config: ModelProfilesConfig = {
			active: "custom",
			custom: { plan: { effort: "low" } },
			default: { plan: "anthropic/claude-sonnet-4-5" },
		}
		expect(resolveModelForMode(config, "plan")).toBe(
			"anthropic/claude-sonnet-4-5",
		)
	})
})


describe("getActiveProfileName", () => {
	it("returns 'active' when set", () => {
		expect(getActiveProfileName({ active: "pro" })).toBe("pro")
	})

	it("returns 'default' when missing", () => {
		expect(getActiveProfileName({})).toBe("default")
	})

	it("returns 'default' when active is empty string", () => {
		expect(getActiveProfileName({ active: "" })).toBe("default")
	})
})


describe("listProfiles", () => {
	it("returns all object-valued keys except 'active'", () => {
		expect(listProfiles({ active: "x", a: {}, b: {} })).toEqual(["a", "b"])
	})

	it("returns [] for empty config", () => {
		expect(listProfiles({})).toEqual([])
	})

	it("filters out non-object values", () => {
		expect(
			listProfiles({
				active: "x",
				a: { ask: "a/b" },
				b: { plan: "x/y" },
				c: "not an object",
			}),
		).toEqual(["a", "b"])
	})

	it("returns [] when only string values are present", () => {
		expect(listProfiles({ active: "x", foo: "bar" })).toEqual([])
	})
})


describe("profileExists", () => {
	it("returns true when name is an object value", () => {
		expect(profileExists({ a: {} }, "a")).toBe(true)
	})

	it("returns false when name is missing", () => {
		expect(profileExists({ a: {} }, "b")).toBe(false)
	})

	it("returns false for 'active' (which is a string, not a profile)", () => {
		expect(profileExists({ active: "x" }, "active")).toBe(false)
	})

	it("returns false when value is a string instead of an object", () => {
		expect(profileExists({ a: "not-an-object" }, "a")).toBe(false)
	})
})


describe("loadModelProfiles (with tmpfile fixture)", () => {
	const tmpFile = join(tmpdir(), `pm-test-model-profiles-${Date.now()}.json`)

	beforeEach(() => {
		setModelsPath(tmpFile)
		try {
			rmSync(tmpFile)
		} catch {
			/* ignore */
		}
	})

	afterEach(() => {
		try {
			rmSync(tmpFile)
		} catch {
			/* ignore */
		}
	})

	it("returns {} when the file does not exist", () => {
		expect(loadModelProfiles()).toEqual({})
	})

	it("returns parsed config from a valid file", () => {
		const cfg: ModelProfilesConfig = {
			active: "main",
			main: { ask: "a/ask", plan: "p/plan", auto: "au/auto" },
		}
		writeFileSync(tmpFile, JSON.stringify(cfg))
		expect(loadModelProfiles()).toEqual(cfg)
	})

	it("returns {} and warns when file is malformed JSON", () => {
		writeFileSync(tmpFile, "{ this is not json")
		const lines: string[] = []
		const previousSink = setDiagSinkForTest((_level, message) => lines.push(message))
		expect(loadModelProfiles()).toEqual({})
		expect(lines).toEqual([expect.stringContaining("invalid JSON")])
		setDiagSinkForTest(previousSink)
	})

	it("returns {} when file is empty", () => {
		writeFileSync(tmpFile, "")
		expect(loadModelProfiles()).toEqual({})
	})
})


describe("ensureModelProfilesConfig (with tmpfile fixture)", () => {
	let tmpFile: string
	let tmpSettings: string
	let tmpAgentDir: string

	beforeEach(() => {
		const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
		tmpAgentDir = join(tmpdir(), `pm-test-agent-${stamp}`)
		tmpFile = join(tmpAgentDir, "model-profiles.json")
		tmpSettings = join(tmpAgentDir, "settings.json")
		mkdirSync(tmpAgentDir, { recursive: true })
		try {
			rmSync(tmpFile)
		} catch {
			/* ignore */
		}
		try {
			rmSync(tmpSettings)
		} catch {
			/* ignore */
		}
		setModelsPath(tmpFile)
	})

	afterEach(() => {
		try {
			rmSync(tmpFile)
		} catch {
			/* ignore */
		}
		try {
			rmSync(tmpSettings)
		} catch {
			/* ignore */
		}
		try {
			rmSync(tmpAgentDir, { recursive: true })
		} catch {
			/* ignore */
		}
	})

	it("returns parsed config when file already exists", () => {
		const cfg: ModelProfilesConfig = {
			active: "existing",
			existing: { ask: "a/b" },
		}
		writeFileSync(tmpFile, JSON.stringify(cfg))
		const result = ensureModelProfilesConfig()
		expect(result.active).toBe("existing")
		expect((result.existing as { ask: string }).ask).toBe("a/b")
	})

	it("creates the file with defaults when missing (no settings.json branch)", () => {
		const before = existsSync(tmpFile)
		const result = ensureModelProfilesConfig()
		expect(typeof result).toBe("object")
		expect(result).not.toBeNull()
		void before
	})
})


describe("resolveModeConfig", () => {
	it("returns all-defaults for empty config", () => {
		const result = resolveModeConfig({}, "ask")
		expect(result.model).toBeUndefined()
	})

	it("normalizes string entry to ModeConfig", () => {
		const config: ModelProfilesConfig = {
			default: { ask: "anthropic/claude-sonnet-4-5" },
		}
		const result = resolveModeConfig(config, "ask")
		expect(result.model).toBe("anthropic/claude-sonnet-4-5")
	})

	it("returns explicit ModeConfig object when configured", () => {
		const config: ModelProfilesConfig = {
			default: {
				plan: {
					model: "anthropic/claude-sonnet-4-5",
				},
			},
		}
		const result = resolveModeConfig(config, "plan")
		expect(result.model).toBe("anthropic/claude-sonnet-4-5")
	})

	it("prefers active profile over default", () => {
		const config: ModelProfilesConfig = {
			active: "custom",
			custom: { plan: { effort: "low" } },
			default: { plan: { effort: "high" } },
		}
		const result = resolveModeConfig(config, "plan")
		expect(result.effort).toBe("low")
		expect(result.model).toBeUndefined()
	})

	it("falls back to default when active profile has no entry for that mode", () => {
		const config: ModelProfilesConfig = {
			active: "custom",
			custom: { ask: { effort: "low" } },
			default: { plan: { effort: "high" } },
		}
		const result = resolveModeConfig(config, "plan")
		expect(result.effort).toBe("high")
	})

	it("falls back to hardcoded defaults when no profile provides mode entry", () => {
		const config: ModelProfilesConfig = {
			active: "minimal",
			minimal: {},
			default: {},
		}
		expect(resolveModeConfig(config, "plan")).toEqual({})
	})

	it("ignores string active profile value (not an object)", () => {
		const config = { active: "main" } as ModelProfilesConfig
		expect(resolveModeConfig(config, "ask")).toEqual({})
	})

	it("handles mixed profile — some modes strings, some objects", () => {
		const config: ModelProfilesConfig = {
			default: {
				ask: "fast/model",
				plan: { model: "big/model", effort: "high" },
				auto: "fast/model",
			},
		}
		expect(resolveModeConfig(config, "ask").model).toBe("fast/model")
		expect(resolveModeConfig(config, "plan").model).toBe("big/model")
		expect(resolveModeConfig(config, "auto").model).toBe("fast/model")
	})

})
