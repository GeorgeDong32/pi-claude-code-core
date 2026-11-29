import { describe, expect, it } from "vitest";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createCompactionHost, type CompactionHost } from "./support/compaction-host.ts";
import { clearCoreGlobals, restoreCoreGlobals, snapshotCoreGlobals } from "./fake-host.ts";
import { resetCoreBusForTests } from "../../extensions/bus.ts";
import coreExtension from "../../extensions/index.ts";
import { readActiveGoalFiles, writeActiveGoalFile } from "../../extensions/goal/storage/goal-files.ts";
import { GOAL_CODEMODE_ACTIONS_LINE } from "../../extensions/goal/prompts/goal-prompts.ts";

const DRAFT_OBJECTIVE = "=== Goal ===\nObjective: write three short notes.\nSuccess criteria: three files exist.";

interface Capture {
	systemPrompt: string;
	tools: string[];
	run: number;
	kind: string;
}

const GOAL_BLOCK = "[PI GOAL ACTIVE goalId=";
const MODES_ONE_SHOT = /\n?<!-- permission-modes:context -->\n[\s\S]*?<!-- \/permission-modes:context -->\n?/;

function count(haystack: string, needle: string): number {
	return haystack.split(needle).length - 1;
}

describe("goal flow on a real host: /goals → Confirm → go", () => {
	it("the agent is told which mode and tools apply at each step, and the system prompt only gains the goal block once", async () => {
		const globals = snapshotCoreGlobals();
		clearCoreGlobals();
		resetCoreBusForTests();
		let host: CompactionHost | undefined;
		try {
			const captures: Capture[] = [];
			const customPrompts: Array<{ run: number; text: string }> = [];
			const runKinds: string[] = [];
			let runs = 0;
			let settled = 0;
			host = await createCompactionHost({
				extraFactories: [coreExtension],
				postFactories: [
					(pi: ExtensionAPI) => {
						pi.on("before_agent_start", (event) => {
							runs++;
							runKinds.push(event.messageType);
							if (event.messageType === "custom") {
								const text = JSON.stringify(event.message ?? null);
								customPrompts.push({ run: runs, text });
							}
						});
						pi.on("context_with_system", (_event, ctx) => {
							const session = host!.session;
							captures.push({
								systemPrompt: ctx.getSystemPrompt(),
								tools: [...session.getActiveToolNames()].sort(),
								run: runs,
								kind: runKinds[runs - 1]!,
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
				settled = seen;
			};
			host.session.subscribe((event) => {
				if (event.type === "agent_settled") settled++;
			});

			// Phase A: /goals starts the drafting discussion; one clarifying answer.
			host.faux.setResponses([fauxAssistantMessage("What counts as done?"), fauxAssistantMessage("proposing…")]);
			await host.session.prompt("/goals write three short notes");
			await new Promise((r) => setTimeout(r, 200));
			// Phase B: the agent proposes; the headless host auto-confirms (no UI), the
			// goal is active. Stop the loop right after the "go" run's first request.
			host.faux.setResponses([
				fauxAssistantMessage(
					fauxToolCall("propose_goal_draft", { objective: DRAFT_OBJECTIVE, sisyphus: false }),
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Goal confirmed. Say go when ready."),
				fauxAssistantMessage("working on the notes"),
				fauxAssistantMessage("continuing"),
			]);
			await host.session.prompt("three files in notes/");
			await new Promise((r) => setTimeout(r, 200));
			const goal = readActiveGoalFiles({ cwd: host.cwd })[0];
			expect(goal?.status).toBe("active");
			// Stop auto-continuation so the loop ends after one continuation run.
			writeActiveGoalFile({ cwd: host.cwd }, { ...goal!, autoContinue: false });
			const runsBeforeGo = runs;
			host.faux.setResponses([fauxAssistantMessage("note 1 written"), fauxAssistantMessage("note 2 written")]);
			// Re-enable continuation for the "go" run, then disable after its continuation.
			writeActiveGoalFile({ cwd: host.cwd }, { ...goal!, autoContinue: true });
			await host.session.prompt("go");
			await new Promise((r) => setTimeout(r, 300));
			const afterGo = readActiveGoalFiles({ cwd: host.cwd })[0];
			if (afterGo) writeActiveGoalFile({ cwd: host.cwd }, { ...afterGo, autoContinue: false });
			await new Promise((r) => setTimeout(r, 300));

			const drafting = customPrompts.find((p) => p.text.includes("[GOAL CONFIRMATION"));
			expect(drafting, "the /goals drafting prompt reaches the model").toBeDefined();
			for (const line of [
				"Do NOT start substantive work yet",
				"tools.goal_question or tools.goal_questionnaire from a codemode script",
				"propose_goal_draft (a direct tool call) opens the user's Confirm / Continue Chatting dialog",
				"NOT inside a codemode script",
				"create_goal is not a shortcut",
			]) {
				expect(drafting!.text).toContain(line);
			}
			const continuation = customPrompts.filter((p) => p.text.includes("[GOAL CHECKPOINT")).at(-1);
			expect(continuation).toBeDefined();
			expect(continuation!.text).toContain(GOAL_CODEMODE_ACTIONS_LINE);
			expect(continuation!.text).toContain("tools.pause_goal");
			expect(GOAL_CODEMODE_ACTIONS_LINE).toContain("await tools.pause_goal({ reason, suggestedAction })");

			const phaseA = captures.filter((c) => c.run <= runsBeforeGo && count(c.systemPrompt, GOAL_BLOCK) === 0);
			const phaseB = captures.filter((c) => c.run > runsBeforeGo);
			// Drafting run + the proposal request; the goal takes over right after Confirm.
			expect(phaseA.length).toBeGreaterThanOrEqual(2);
			expect(phaseB.length).toBeGreaterThanOrEqual(3);
			const stripOneShot = (p: string) => p.replace(MODES_ONE_SHOT, "\n");
			// Phase A (drafting + proposal): byte-identical once the modes first-run
			// one-shot is removed.
			expect(new Set(phaseA.map((c) => stripOneShot(c.systemPrompt))).size).toBe(1);
			const base = stripOneShot(phaseA[0]!.systemPrompt);
			// Phase B (continuations right after Confirm, "go", and its continuation):
			// byte-identical, one goal block.
			const withGoal = stripOneShot(phaseB[0]!.systemPrompt);
			expect(new Set(phaseB.map((c) => stripOneShot(c.systemPrompt))).size).toBe(1);
			expect(count(withGoal, GOAL_BLOCK)).toBe(1);
			// The only move between the phases is the goal block, inserted once right
			// before the Rules section (the rules module appends after the goal module);
			// everything else is byte-identical.
			const goalBlock = /\n\n\[PI GOAL ACTIVE goalId=[\s\S]*?(?=\n\n## Rules\n)/;
			expect(goalBlock.test(withGoal)).toBe(true);
			expect(withGoal.replace(goalBlock, "")).toBe(base);
			expect(withGoal.length - base.length).toBeGreaterThan(1000);

			expect(new Set(captures.map((c) => c.tools.join(","))).size).toBe(1);
			const tools = captures[0]!.tools;
			expect(tools).toEqual(expect.arrayContaining(["get_goal", "propose_goal_draft"]));
			for (const hidden of ["update_goal", "pause_goal", "abort_goal", "apply_goal_tweak", "goal_question", "goal_questionnaire", "create_goal"]) {
				expect(tools).not.toContain(hidden);
			}
			// get_goal's guidelines (rendered by pi) point at the codemode forms.
			expect(base).toContain("goal actions run from codemode (tools.update_goal / tools.pause_goal / tools.abort_goal)");
			expect(phaseB[0]!.systemPrompt).toContain("tools.update_goal");
		} finally {
			host?.cleanup();
			restoreCoreGlobals(globals);
		}
	}, 60_000);
});
