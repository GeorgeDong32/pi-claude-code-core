import { describe, expect, it, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FakeHost, clearCoreGlobals, snapshotCoreGlobals } from "../contracts/fake-host.ts";
import { resetCoreBusForTests } from "../../extensions/bus.ts";
import { targets } from "../contracts/targets.ts";
import { normalizeGoalRecord } from "../../extensions/goal/goal-record.ts";

let _globalsSnapshot: Record<string, unknown>;

beforeEach(() => {
	_globalsSnapshot = snapshotCoreGlobals();
	clearCoreGlobals();
	resetCoreBusForTests();
});

describe("P2-GO-05 context projection is append-only (goal drops only view-only audit entries)", () => {
	it("keeps every model-visible message verbatim and drops only view-only audit entries", async () => {
		const host = new FakeHost();
		targets.modes.factory(host.asPi());
		targets.goal.factory(host.asPi());

		const goalRecord = normalizeGoalRecord({ objective: "coexist check", status: "active" });
		const cwd = mkdtempSync(join(tmpdir(), "coexist-"));
		const { ensureDirectory, atomicWriteGoalFile, serializeGoalFile, makeActiveGoalPath, GOALS_DIR } =
			await import("../../extensions/goal/storage/goal-files.js");
		ensureDirectory({ cwd }, GOALS_DIR);
		atomicWriteGoalFile({ cwd }, GOALS_DIR, makeActiveGoalPath(goalRecord!), serializeGoalFile(goalRecord!));
		const startCtx = host.makeCtx({
			cwd,
			ui: true,
			sessionEntries: [
				{ type: "custom", customType: "pi-goal-state", data: { version: 3, goal: goalRecord } },
				{ type: "custom", customType: "pi-goal-focus", data: { version: 1, focusedGoalId: goalRecord!.id, reason: "selected" } },
			],
		});
		await host.fire("session_start", {}, startCtx);

		const contextHandlers = host.handlers.get("context") ?? [];
		expect(contextHandlers.length).toBeGreaterThanOrEqual(1);

		const userMessage = { role: "user", content: [{ type: "text", text: "plain prompt" }] };
		const modesBlock = { role: "user", content: [{ type: "text", text: "mode block" }], customType: "modes-context" };
		const goalEvent = {
			role: "user",
			content: [{ type: "text", text: "[PI GOAL ACTIVE goalId=g1]" }],
			customType: "pi-goal-event",
			details: { kind: "active", goalId: goalRecord!.id },
		};
		const viewOnlyAudit = {
			role: "user",
			content: [{ type: "text", text: "Auditor: approved" }],
			customType: "pi-goal-audit-event",
			details: { phase: "passed", goalId: goalRecord!.id, viewOnly: true },
		};
		const event = { messages: [userMessage, modesBlock, goalEvent, viewOnlyAudit] };

		// pi chains context handlers: each receives the (shared) event; a
		// handler returning {messages} supersedes the array for the next one.
		for (const handler of contextHandlers) {
			const result = await handler(event, startCtx);
			if (result && typeof result === "object" && "messages" in (result as object)) {
				(event as { messages: unknown[] }).messages = (result as { messages: unknown[] }).messages;
			}
		}

		// History is append-only: the only projection edit is dropping the
		// transcript-only audit entries; modes no longer rewrites anything.
		const finalMessages = (event as { messages: Array<Record<string, unknown>> }).messages;
		const byType = (t: string | undefined) => finalMessages.find((m) => m.customType === t);
		expect(finalMessages.some((m) => m.role === "user" && m.customType === undefined)).toBe(true);
		expect(byType("modes-context")).toBeDefined();
		expect(byType("pi-goal-event")).toBe(goalEvent);
		expect(byType("pi-goal-audit-event")).toBeUndefined();
	});
});
