/**
 * SC §5.1 on a real AgentSession: pi's tool-result messages (`toolCallId` / `isError`
 * on the message, output in text blocks) drive `commitPositionOf` and the proposal's
 * `commitReason` through the controller's own path (SC-SIG-REAL).
 */
import { describe, expect, it } from "vitest";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { commitPositionOf } from "../../extensions/compaction/signals/commit-position.ts";
import { createCompactionHost, type CompactionHost } from "./support/compaction-host.ts";

const WINDOW = { contextWindow: 60_000, maxTokens: 8_000 };
const PI = { compaction: { enabled: true, reserveTokens: 2_000, keepRecentTokens: 200 } };
const SETTINGS = {
	targetPostRatio: 0.5,
	precomputeRatio: 0.9,
	applyRatio: 0.95,
	summaryTokenEstimate: 200,
	keepSlackTokens: 1500,
	fallbackDeadlineMs: 2_000,
	refusedCooldownTurns: 0,
	minPrecomputeGapTurns: 0,
};

const bashTurn = (command: string) => fauxAssistantMessage([fauxToolCall("bash", { command })], { stopReason: "toolUse" });
const entriesOf = (host: CompactionHost) => host.sessionManager.buildSessionProjection().entries as Parameters<typeof commitPositionOf>[0];
/** The position right after the `nth` tool result of the session (0-based), judged on the real projection. */
const positionAfterToolResult = (host: CompactionHost, nth: number) => {
	const entries = entriesOf(host);
	const hits = entries.flatMap((entry, index) => (entry.messages.some((message) => message.role === "toolResult") ? [index] : []));
	const index = hits[nth];
	if (index === undefined) throw new Error(`tool result ${nth} not found (${hits.length} results)`);
	return commitPositionOf(entries.slice(0, index + 1));
};

async function waitFor<T>(host: CompactionHost, read: () => T, done: (value: T) => boolean, ms = 3_000): Promise<T> {
	const until = Date.now() + ms;
	let value = read();
	while (!done(value) && Date.now() < until) {
		await new Promise((resolve) => setTimeout(resolve, 20));
		value = read();
	}
	return value;
}

describe("SC §5.1: commit / test signals on real tool results (SC-SIG-REAL)", () => {
	it("a committed and a passing bash call end in git-commit / verified; an errored one stays forced", async () => {
		const host = await createCompactionHost({
			model: WINDOW,
			settingsOverrides: PI,
			probe: {
				fakeBash: (command) => ({
					text: command.startsWith("git") ? "[main abc123] fix: failed login error\n 1 file changed" : command.includes("check") ? "check: lint OK; types OK\n Test Files  3 passed (3)\n      Tests  12 passed (12)" : "Tests  1 failed | 3 passed (4)",
					isError: false,
				}),
			},
		});
		try {
			host.faux.setResponses([
				bashTurn("git commit -m 'fix: failed login error'"), fauxAssistantMessage("committed"),
				bashTurn("pnpm run test"), fauxAssistantMessage("tested"),
				bashTurn("pnpm run check"), fauxAssistantMessage("checked"),
				bashTurn("git commit -m y"), fauxAssistantMessage("done"),
			]);
			await host.session.prompt("commit it");
			expect(positionAfterToolResult(host, 0)).toBe("git-commit");
			await host.session.prompt("test it");
			expect(positionAfterToolResult(host, 1), "a masked test failure (isError false, 1 failed) is not a pass").toBe("forced");
			expect(host.sessionManager.buildSessionProjection().messages.filter((message) => message.role === "toolResult").at(-1)?.content, "the masked failure really reached the model").toEqual([{ type: "text", text: "Tests  1 failed | 3 passed (4)" }]);
			host.faux.setResponses([bashTurn("pnpm run check")]);
			await host.session.prompt("check it");
			expect(positionAfterToolResult(host, 2)).toBe("verified");
		} finally {
			host.cleanup();
		}
	});

	it("an errored bash result is never a commit even when its text looks like one", async () => {
		const host = await createCompactionHost({
			model: WINDOW,
			settingsOverrides: PI,
			probe: { fakeBash: () => ({ text: "[main abc123] x", isError: true }) },
		});
		try {
			host.faux.setResponses([bashTurn("git commit -m x"), fauxAssistantMessage("done")]);
			await host.session.prompt("commit it");
			const entries = entriesOf(host);
			const result = entries.flatMap((entry) => entry.messages).filter((message) => message.role === "toolResult").at(-1) as { role: string; toolCallId?: string; isError?: boolean; content?: Array<{ type: string; text?: string }> };
			expect(result.role).toBe("toolResult");
			expect(result.toolCallId).toMatch(/^(call_|tool:)/);
			expect(result.isError).toBe(true);
			expect(result.content?.[0]?.type).toBe("text");
			expect(positionAfterToolResult(host, 0)).toBe("forced");
		} finally {
			host.cleanup();
		}
	});

	it("the controller records commitReason git-commit on the proposal made right after a real commit result", async () => {
		const grow = (mass: number) => [fauxAssistantMessage([fauxToolCall("bash", { command: `echo ${"r".repeat(mass)}` })], { stopReason: "toolUse" }), fauxAssistantMessage(`closing notes ${"n".repeat(560)}`)];
		const host = await createCompactionHost({
			model: WINDOW,
			settingsOverrides: PI,
			controllerSettings: SETTINGS,
			probe: { fakeBash: (command) => ({ text: command.startsWith("git") ? "[main abc123] x\n 1 file changed" : "(no output)" }) },
		});
		try {
			host.faux.setResponses([...grow(600), ...grow(600), fauxAssistantMessage(`## History\n- ${"did the first two tasks; ".repeat(20)}\n\n## State\n- stable`), bashTurn("git commit -m x"), fauxAssistantMessage("done")]);
			await host.session.prompt("one");
			await host.session.prompt("two");
			await host.session.prompt("/smart-compact now");
			const rows = () => host.sessionManager.getBranch().filter((e) => (e as { customType?: string }).customType === "cc-core-compaction-metrics").map((e) => (e as { data?: { event?: string; commitReason?: string } }).data!);
			await waitFor(host, rows, (value) => value.some((row) => row.event === "compute-ready"));
			await host.session.prompt("three");
			const proposal = await waitFor(host, rows, (value) => value.some((row) => row.event === "proposal" && row.commitReason === "git-commit"));
			expect(proposal.find((row) => row.event === "proposal")?.commitReason).toBe("git-commit");
		} finally {
			host.cleanup();
		}
	});
});
