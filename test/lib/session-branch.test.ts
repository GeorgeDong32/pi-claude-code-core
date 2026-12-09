import { describe, expect, it } from "vitest"

import {
	readBranchEntries,
	readCustomEntryData,
	readGitBranch,
	readSessionId,
	type BranchEntry,
} from "../../lib/session-branch.ts"
import {
	assistantToolCallMsg,
	customMsg,
	msg,
} from "../../extensions/modes/test-fixtures.ts"

// Real SessionEntry shapes from pi: messages are
// wrapped as {type:"message", message:{role:"user"|"assistant"|"toolResult"}}.
const branch: BranchEntry[] = [
	msg("user", "list the files"),
	assistantToolCallMsg("bash", { command: "ls" }),
	msg("toolResult", [{ type: "text", text: "file_a file_b" }], {
		toolName: "bash",
		toolCallId: "c1",
	}),
	customMsg("modes", { currentMode: "auto" }),
	{ type: "thinkingLevelChange", thinkingLevel: "high" } as BranchEntry,
]

const sessionManager = {
	getBranch: () => branch,
	getEntries: () => [
		{ type: "custom", customType: "modes", data: { currentMode: "ask" } },
		{ type: "custom", customType: "modes", data: { currentMode: "auto" } },
		{ type: "custom", customType: "other", data: { x: 1 } },
	],
	getGitBranch: () => "main",
	getSessionId: () => "sess-42",
}

describe("readBranchEntries", () => {
	it("returns the raw wrapped entries as-is", () => {
		expect(readBranchEntries(sessionManager)).toHaveLength(5)
		expect(readBranchEntries(sessionManager)[3]).toMatchObject({
			type: "custom",
			customType: "modes",
		})
	})

	it("returns [] for missing sessionManager, missing getBranch, or throws", () => {
		expect(readBranchEntries(undefined)).toEqual([])
		expect(readBranchEntries({})).toEqual([])
		expect(readBranchEntries({ getBranch: () => { throw new Error("stale") } })).toEqual([])
		expect(readBranchEntries({ getBranch: () => null })).toEqual([])
	})
})

describe("readCustomEntryData", () => {
	it("returns payloads for the customType, oldest first", () => {
		const data = readCustomEntryData(sessionManager, "modes")
		expect(data).toEqual([{ currentMode: "ask" }, { currentMode: "auto" }])
		expect(readCustomEntryData(sessionManager, "missing")).toEqual([])
	})

	it("returns [] when getEntries is unavailable or throws", () => {
		expect(readCustomEntryData({}, "modes")).toEqual([])
		expect(
			readCustomEntryData({ getEntries: () => { throw new Error("x") } }, "modes"),
		).toEqual([])
	})
})

describe("readGitBranch / readSessionId", () => {
	it("returns string values or undefined fallbacks", () => {
		expect(readGitBranch(sessionManager)).toBe("main")
		expect(readGitBranch({ getGitBranch: () => 7 })).toBeUndefined()
		expect(readSessionId(sessionManager)).toBe("sess-42")
		expect(readSessionId({})).toBeUndefined()
	})
})
