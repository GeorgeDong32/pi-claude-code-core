import { describe, expect, it } from "vitest";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createCompactionHost, type CompactionHost } from "./support/compaction-host.ts";
import { codemodeShim } from "./support/codemode-shim.ts";
import { clearCoreGlobals, restoreCoreGlobals, snapshotCoreGlobals } from "./fake-host.ts";
import { resetCoreBusForTests } from "../../extensions/bus.ts";
import coreExtension from "../../extensions/index.ts";
import { readActiveGoalFiles, writeActiveGoalFile } from "../../extensions/goal/storage/goal-files.ts";
import { GOAL_CODEMODE_ACTIONS_LINE, GOAL_MODE_SKELETON } from "../../extensions/goal/prompts/goal-prompts.ts";

const DRAFT_OBJECTIVE = "=== Goal ===\nObjective: write three short notes.\nSuccess criteria: three files exist.";

interface Capture {
	systemPrompt: string;
	tools: string[];
	run: number;
	kind: string;
	/** pi-goal-event kinds in request order, as the model sees them. */
	events: string[];
	checkpoints: string[];
}

const GOAL_BLOCK = "[PI GOAL ACTIVE goalId=";

function count(haystack: string, needle: string): number {
	return haystack.split(needle).length - 1;
}

describe("goal flow on a real host: /goals → Confirm → go → pause → resume → abort", () => {
	it("GOAL-STAB-01: the system prompt never moves; goal state reaches the model as append-only pi-goal-event messages", async () => {
		const globals = snapshotCoreGlobals();
		clearCoreGlobals();
		resetCoreBusForTests();
		let host: CompactionHost | undefined;
		try {
			const captures: Capture[] = [];
			const customPrompts: Array<{ run: number; text: string }> = [];
			const runKinds: string[] = [];
			let runs = 0;
			let goalEvents: { events: string[]; checkpoints: string[] } = { events: [], checkpoints: [] };
			host = await createCompactionHost({
				extraFactories: [coreExtension],
				postFactories: [
					codemodeShim(),
					(pi: ExtensionAPI) => {
						pi.on("before_agent_start", (event) => {
							runs++;
							runKinds.push(event.messageType);
							if (event.messageType === "custom") {
								customPrompts.push({ run: runs, text: JSON.stringify(event.message ?? null) });
							}
						});
						pi.on("context", (event) => {
							const events: string[] = [];
							const checkpoints: string[] = [];
							for (const message of event.messages as Array<{ role?: string; customType?: string; content?: unknown; details?: { kind?: string } }>) {
								if (message.role !== "custom" || message.customType !== "pi-goal-event") continue;
								events.push(message.details?.kind ?? "?");
								if (message.details?.kind === "checkpoint") checkpoints.push(String(message.content));
							}
							goalEvents = { events, checkpoints };
						});
						pi.on("context_with_system", (_event, ctx) => {
							const session = host!.session;
							captures.push({
								systemPrompt: ctx.getSystemPrompt(),
								tools: [...session.getActiveToolNames()].sort(),
								run: runs,
								kind: runKinds[runs - 1]!,
								events: goalEvents.events,
								checkpoints: goalEvents.checkpoints,
							});
						});
					},
				],
			});
			const waitSettled = async (n: number) => {
				let seen = 0;
				const unsubscribe = host!.session.subscribe((event) => {
					if (event.type === "agent_settled") seen++;
				});
				const deadline = Date.now() + 20_000;
				while (seen < n && Date.now() < deadline) {
					await new Promise((r) => setTimeout(r, 25));
				}
				unsubscribe();
			};
			const pauseAutoContinue = async () => {
				const current = readActiveGoalFiles({ cwd: host!.cwd })[0];
				if (current) writeActiveGoalFile({ cwd: host!.cwd }, { ...current, autoContinue: false });
			};

			// Phase A: /goals starts the drafting discussion; one clarifying answer.
			host.faux.setResponses([fauxAssistantMessage("What counts as done?"), fauxAssistantMessage("proposing…")]);
			await host.session.prompt("/goals write three short notes");
			await new Promise((r) => setTimeout(r, 200));
			// Phase B: the agent proposes through codemode (propose_goal_draft is codemode-only);
			// the headless host auto-confirms, the goal is active and
			// the loop runs: checkpoint (full) → checkpoint (sparse) → stop.
			host.faux.setResponses([
				fauxAssistantMessage(
					fauxToolCall("codemode", { code: `return await tools.propose_goal_draft({ objective: ${JSON.stringify(DRAFT_OBJECTIVE)} })` }),
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Goal confirmed. Say go when ready."),
				fauxAssistantMessage("working on the notes"),
				fauxAssistantMessage("continuing"),
			]);
			await host.session.prompt("three files in notes/");
			await waitSettled(3);
			await pauseAutoContinue();
			await new Promise((r) => setTimeout(r, 200));
			const goal = readActiveGoalFiles({ cwd: host.cwd })[0];
			expect(goal?.status).toBe("active");
			const runsBeforeGo = runs;

			// Phases C–E: lifecycle commands while the loop is off; each is followed by a
			// user-triggered run so the request shows the model what the commands announced.
			const probe = async (text: string) => {
				host!.faux.setResponses([fauxAssistantMessage("ok")]);
				await host!.session.prompt(text);
				await new Promise((r) => setTimeout(r, 150));
			};
			await host.session.prompt("/goal-pause waiting for the API key");
			await new Promise((r) => setTimeout(r, 100));
			expect(readActiveGoalFiles({ cwd: host.cwd })[0]?.status).toBe("paused");
			await probe("status?");
			// Resume re-arms the loop: one checkpoint run, then the loop is stopped again.
			host.faux.setResponses([fauxAssistantMessage("resumed work"), fauxAssistantMessage("more"), fauxAssistantMessage("more")]);
			await host.session.prompt("/goal-resume");
			await waitSettled(1);
			await pauseAutoContinue();
			await new Promise((r) => setTimeout(r, 200));
			expect(readActiveGoalFiles({ cwd: host.cwd })[0]?.status).toBe("active");
			await probe("status?");
			await host.session.prompt("/goal-abort not needed any more");
			await new Promise((r) => setTimeout(r, 100));
			expect(readActiveGoalFiles({ cwd: host.cwd })).toHaveLength(0);
			await probe("status?");

			const drafting = customPrompts.find((p) => p.text.includes("[GOAL CONFIRMATION"));
			expect(drafting, "the /goals drafting prompt reaches the model").toBeDefined();
			for (const line of [
				"Do NOT start substantive work yet",
				"tools.goal_question or tools.goal_questionnaire from a codemode script",
				"propose it from a codemode script: `await tools.propose_goal_draft({ objective, autoContinue })`",
				"tools.propose_goal_draft opens the user's Confirm / Continue Chatting dialog",
			]) {
				expect(drafting!.text).toContain(line);
			}
			expect(drafting!.text).not.toContain("create_goal");

			// The system prompt is the same bytes in every request of every phase, with
			// no exception: goal contributes only its constant skeleton, modes only its
			// constant skeleton (Lane 2), and neither ever writes state into it.
			expect(captures.length).toBeGreaterThanOrEqual(7);
			const prompts = new Set(captures.map((c) => c.systemPrompt));
			expect([...prompts]).toHaveLength(1);
			const prompt = [...prompts][0]!;
			expect(count(prompt, "## Goal mode")).toBe(1);
			expect(prompt).toContain(GOAL_MODE_SKELETON);
			// Only the skeleton's `goalId=…` placeholder may appear, never a real goal's state.
			expect(prompt).not.toMatch(/\[PI GOAL (ACTIVE|PAUSED|COMPLETE|ABORTED) goalId=(?!…)/);
			expect(prompt).not.toMatch(/\[GOAL CHECKPOINT goalId=/);
			expect(prompt).not.toContain("<untrusted_objective>");
			expect(prompt.indexOf(GOAL_MODE_SKELETON)).toBeLessThan(prompt.indexOf("## Rules"));

			// Goal state is append-only: each request sees a prefix of what the next
			// request sees, and the lifecycle kinds appear in order.
			const seen = captures.filter((c) => c.run > runsBeforeGo || c.events.length > 0).map((c) => c.events.join(","));
			for (let i = 1; i < seen.length; i += 1) {
				expect(seen[i]!.startsWith(seen[i - 1]!), `${seen[i - 1]} → ${seen[i]}`).toBe(true);
			}
			const last = captures.at(-1)!.events;
			const order = ["active", "checkpoint", "paused", "active", "checkpoint", "aborted"];
			let cursor = -1;
			for (const kind of order) {
				cursor = last.indexOf(kind, cursor + 1);
				expect(cursor, `${kind} after index ${cursor}`).toBeGreaterThanOrEqual(0);
			}
			expect(last.filter((k) => k === "active")).toHaveLength(2);
			expect(last).not.toContain("stale");
			// The first checkpoint after activation is the full one, the next is sparse;
			// every checkpoint carries the codemode call forms.
			const checkpoints = captures.at(-1)!.checkpoints;
			expect(checkpoints.length).toBeGreaterThanOrEqual(2);
			expect(checkpoints[0]).toContain("completion audit against the actual current state");
			expect(checkpoints[1]).not.toContain("completion audit against the actual current state");
			// The codemode call form rides the constant skeleton once (GOAL_MODE_SKELETON is in
			// every system prompt above); checkpoints that name lifecycle tools use the tools.
			// form and never restate the primer.
			expect(prompt).toContain(GOAL_CODEMODE_ACTIONS_LINE);
			for (const checkpoint of checkpoints) {
				expect(checkpoint).not.toContain(GOAL_CODEMODE_ACTIONS_LINE);
				expect(checkpoint).not.toMatch(/(?<![\w.])(update_goal|pause_goal|abort_goal|apply_goal_tweak)\(/);
			}

			// Declared tools are the same set before, during and after the goal, and no goal tool is
			// in them (all eight goal tools are codemode-only).
			expect(new Set(captures.map((c) => c.tools.join(","))).size).toBe(1);
			const tools = captures[0]!.tools;
			expect(tools).toContain("codemode");
			for (const hidden of ["get_goal", "propose_goal_draft", "update_goal", "pause_goal", "abort_goal", "apply_goal_tweak", "goal_question", "goal_questionnaire", "create_goal"]) {
				expect(tools).not.toContain(hidden);
			}
			// The bare `get_goal` prompt guideline is gone; the codemode call form rides the skeleton only.
			expect(prompt).not.toContain("Call get_goal");
			expect(prompt).not.toContain("Read the active pi goal state");
		} finally {
			host?.cleanup();
			restoreCoreGlobals(globals);
		}
	}, 60_000);
});
