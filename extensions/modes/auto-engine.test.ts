import { describe, expect, it, vi } from "vitest"
import type { ExtensionContext } from "@earendil-works/pi-coding-agent"

vi.mock("./classifier-client.ts", () => ({
	classifyToolCall: vi.fn(async () => {
		throw new Error("classifier down")
	}),
	readAgentsMdForClassifier: vi.fn(() => null),
}))

import { classifyToolCall } from "./classifier-client.ts"
import { createAutoEngine } from "./auto-engine.ts"

function makeEngine() {
	return createAutoEngine({
		getClassifierConfig: () => ({
			enabled: true,
			model: "test/model",
			timeoutMs: 10,
			includeAgentsMd: false,
		}),
		getAutoModeConfig: () => undefined,
		getMode: () => "auto",
		getFusionSchemaHint: () => "",
		promptWithPermissionOptions: vi.fn(async () => undefined),
		uiNotify: vi.fn(),
		trackOutsideWrite: vi.fn(),
	})
}

const ctx = {
	cwd: "/w",
	hasUI: false,
} as unknown as ExtensionContext

describe("auto-engine classifier-unavailable block (E3)", () => {
	it("returns the plain unavailable message without the denial framing", async () => {
		const engine = makeEngine()
		const block = await engine.approveTier3(
			ctx,
			"bash",
			{ command: "curl https://example.com" },
			{ tool: "bash", command: "curl https://example.com" },
		)
		expect(block?.block).toBe(true)
		const reason = block?.reason ?? ""
		expect(reason).toContain("temporarily unavailable")
		expect(reason).not.toContain("Permission for this action has been denied")
		expect(reason).not.toContain("add a permission rule")
	})
})

describe("classifier usage recording", () => {
	it("hands the engine a registry whose complete() responses are appended to the session as kind classifier", async () => {
		const engine = makeEngine()
		const appendUsage = vi.fn()
		const response = { provider: "p", model: "m", usage: { input: 7, output: 3, cost: { total: 0.0002 } } }
		const ctxWithRegistry = {
			...ctx,
			sessionManager: { appendUsage },
			modelRegistry: { complete: vi.fn(async () => response) },
		} as unknown as ExtensionContext
		await engine.approveTier3(ctxWithRegistry, "bash", { command: "curl https://example.com" }, { tool: "bash", command: "curl https://example.com" })
		const call = vi.mocked(classifyToolCall).mock.calls.at(-1)
		expect(call).toBeDefined()
		const registry = call![0].registry as { complete: (...a: unknown[]) => Promise<unknown> }
		expect(await registry.complete("a", {}, {})).toBe(response)
		expect(appendUsage).toHaveBeenCalledWith("classifier", "p", "m", response.usage, "bash")
	})
})

