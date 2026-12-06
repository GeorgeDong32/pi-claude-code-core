import { describe, expect, it } from "vitest"
import {
	buildClassifierSystemPrompt,
	getBaseClassifierPrompt,
	clearClassifierPromptCache,
	getDefaultAutoModeRules,
} from "./classifier-prompt.ts"

describe("buildClassifierSystemPrompt", () => {
	it("includes CC base categories and external permissions template", () => {
		const prompt = buildClassifierSystemPrompt()
		expect(prompt).toContain("BLOCK — Always require confirmation")
		expect(prompt).toContain("Allow Rules")
		expect(prompt).toContain("npm install")
		expect(prompt).toContain("shouldBlock")
		expect(prompt).not.toContain("classify_result tool")
	})

	it("stays within the byte budget and leaves pre-approved tiers to adjudication", () => {
		const base = getBaseClassifierPrompt()
		expect(Buffer.byteLength(base, "utf-8")).toBeLessThanOrEqual(2400)
		expect(base).toContain("pre-approved before reaching you")
		expect(base).toContain("force-reset/force-push need explicit user intent")
		expect(base).not.toContain(".bashrc")
		expect(base).not.toMatch(/git operations \(rebase, reset, branch delete\) are NOT irreversible/)
		expect(base.trimEnd().endsWith("Use the classify_result tool to report your classification.")).toBe(true)
		expect(base).toContain("<permissions_template>")
	})

	it("replaces default allow rules when user provides autoMode.allow", () => {
		const prompt = buildClassifierSystemPrompt({
			allow: ["Custom allow rule for tests"],
		})
		expect(prompt).toContain("Custom allow rule for tests")
		expect(prompt).not.toContain("Running read-only shell commands")
	})

	it("getDefaultAutoModeRules extracts bullets from template", () => {
		clearClassifierPromptCache()
		const defaults = getDefaultAutoModeRules()
		expect(defaults.allow?.length).toBeGreaterThan(5)
		expect(defaults.soft_deny?.length).toBeGreaterThan(5)
		expect(defaults.environment?.length).toBeGreaterThan(0)
	})
})
