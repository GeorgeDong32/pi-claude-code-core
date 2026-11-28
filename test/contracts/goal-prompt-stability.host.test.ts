import { describe, expect, it } from "vitest";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createCompactionHost, type CompactionHost } from "./support/compaction-host.ts";
import { clearCoreGlobals, restoreCoreGlobals, snapshotCoreGlobals } from "./fake-host.ts";
import { resetCoreBusForTests } from "../../extensions/bus.ts";
import coreExtension from "../../extensions/index.ts";
import { createGoal } from "../../extensions/goal/goal-record.ts";
import { readActiveGoalFiles, writeActiveGoalFile } from "../../extensions/goal/storage/goal-files.ts";
import { GOAL_CODEMODE_ACTIONS_LINE } from "../../extensions/goal/prompts/goal-prompts.ts";

const OBJECTIVE = "=== Goal ===\nObjective: write three short notes, one per turn, then stop.";

interface Capture {
	systemPrompt: string;
	tools: string[];
	run: number;
}

const GOAL_BLOCK = "[PI GOAL ACTIVE goalId=";

function count(haystack: string, needle: string): number {
	return haystack.split(needle).length - 1;
}

describe("goal flow on a real host: the prefix is stable after 'go' and the tools are prompted", () => {
	it("system prompt identical from the second provider request on, one goal block, declared set constant, codemode call forms named", async () => {
		const globals = snapshotCoreGlobals();
		clearCoreGlobals();
		resetCoreBusForTests();
		let host: CompactionHost | undefined;
		try {
			const captures: Capture[] = [];
			const continuations: string[] = [];
			const runKinds: string[] = [];
			let runs = 0;
			let settled = 0;
			let stopContinuing = false;
			host = await createCompactionHost({
				extraFactories: [
					(pi: ExtensionAPI) => {
						pi.on("session_start", (_event, ctx) => {
							// Seeded paused-on-auto-continue: the goal becomes auto-continuing only when
						// the user says "go", like a goal confirmed earlier in the session.
						writeActiveGoalFile(ctx, createGoal({ objective: OBJECTIVE, autoContinue: false, sisyphus: false }, Date.now()));
						});
					},
					coreExtension,
				],
				postFactories: [
					(pi: ExtensionAPI) => {
						pi.on("before_agent_start", (event) => {
							runs++;
							runKinds.push(event.messageType);
							if (event.messageType === "custom") {
								const text = JSON.stringify(event.message ?? null);
								if (text.includes("[GOAL CHECKPOINT")) continuations.push(text);
							}
						});
						pi.on("context_with_system", (_event, ctx) => {
							const session = host!.session;
							captures.push({
								systemPrompt: ctx.getSystemPrompt(),
								tools: [...session.getActiveToolNames()].sort(),
								run: runs,
							});
							// End the loop once the second continuation run is under way: the
							// goal stops auto-continuing, so no further run is scheduled.
							if (runKinds[runs - 1] === "custom" && runs >= runsBeforeGo + 3 && !stopContinuing) {
								stopContinuing = true;
								const goal = readActiveGoalFiles({ cwd: host!.cwd })[0];
								if (goal) writeActiveGoalFile({ cwd: host!.cwd }, { ...goal, autoContinue: false });
							}
						});
					},
				],
			});
			host.session.subscribe((event) => {
				if (event.type === "agent_settled") settled++;
			});

			// Run 1 ("go"): a bash tool call, then a text answer. Runs 2 and 3
			// are goal continuations (custom-message runs) that answer at once.
			// A goal that is active at session start makes the goal module dispatch one
			// checkpoint run that it then aborts as stale (no provider request); let
			// that settle before the user speaks.
			await new Promise((r) => setTimeout(r, 150));
			const seeded = readActiveGoalFiles({ cwd: host.cwd })[0];
			expect(seeded?.status).toBe("active");
			const runsBeforeGo = runs;

			host.faux.setResponses([
				fauxAssistantMessage(fauxToolCall("bash", { command: "echo note-1" }), { stopReason: "toolUse" }),
				fauxAssistantMessage("note 1 written"),
				fauxAssistantMessage("note 2 written"),
				fauxAssistantMessage("note 3 written"),
			]);
			writeActiveGoalFile({ cwd: host.cwd }, { ...seeded!, autoContinue: true });
			await host.session.prompt("go");
			const deadline = Date.now() + 20_000;
			while (settled < runsBeforeGo + 3 && Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 25));
			}
			// The "go" run (user) and two continuation runs (custom); no fourth run.
			expect(runKinds.slice(runsBeforeGo)).toEqual(["user", "custom", "custom"]);
			// 4 provider requests: "go" has two (tool call → tool result), each continuation one.
			expect(captures.map((c) => c.run)).toEqual([runsBeforeGo + 1, runsBeforeGo + 1, runsBeforeGo + 2, runsBeforeGo + 3]);
			expect(continuations.length).toBeGreaterThanOrEqual(2);
			for (const text of continuations.slice(-2)) expect(text).toContain("[GOAL CHECKPOINT");

			// One goal block per prompt, never growing across runs.
			for (const c of captures) {
				expect(count(c.systemPrompt, GOAL_BLOCK), `goal blocks in run ${c.run}`).toBe(1);
				expect(count(c.systemPrompt, "# Project notes")).toBeLessThanOrEqual(1);
			}

			// From the second run on (every continuation), the prefix is byte-identical.
			const later = captures.filter((c) => c.run >= runsBeforeGo + 2).map((c) => c.systemPrompt);
			expect(later.length).toBe(2);
			expect(new Set(later).size, `system prompt moved after the first request:\n${later.map((p) => JSON.stringify(p.slice(-300))).join("\n---\n")}`).toBe(1);

			// The "go" run may differ only by the modes first-run one-shot (its
			// reminder block); both of its requests carry the same prompt.
			const modesBlock = /\n?<!-- permission-modes:context -->\n[\s\S]*?<!-- \/permission-modes:context -->\n?/;
			const goRun = captures.filter((c) => c.run === runsBeforeGo + 1).map((c) => c.systemPrompt);
			expect(new Set(goRun).size).toBe(1);
			expect(modesBlock.test(goRun[0]!)).toBe(true);
			expect(goRun[0]!.replace(modesBlock, "\n")).toBe(later[0]);

			// The declared tool set never changes across the goal lifecycle.
			expect(new Set(captures.map((c) => c.tools.join(","))).size).toBe(1);
			const tools = captures[0]!.tools;
			// codemode itself comes from the user's defaultTools setting, not from core.
			expect(tools).toEqual(expect.arrayContaining(["bash", "read", "edit", "write", "get_goal", "propose_goal_draft"]));
			for (const hidden of ["update_goal", "pause_goal", "abort_goal", "apply_goal_tweak", "goal_question", "goal_questionnaire"]) {
				expect(tools).not.toContain(hidden);
			}

			// Tool prompting: every goal prompt names the codemode call forms.
			for (const c of captures) expect(c.systemPrompt).toContain(GOAL_CODEMODE_ACTIONS_LINE);
			for (const text of continuations) {
				expect(text).toContain(GOAL_CODEMODE_ACTIONS_LINE);
				expect(text).toContain("tools.pause_goal");
			}
			// The line names every lifecycle tool and shows the codemode call form.
			for (const name of ["update_goal", "pause_goal", "abort_goal", "apply_goal_tweak", "goal_question", "goal_questionnaire"]) {
				expect(GOAL_CODEMODE_ACTIONS_LINE).toContain(name);
			}
			expect(GOAL_CODEMODE_ACTIONS_LINE).toContain("await tools.pause_goal({ reason, suggestedAction })");
			// The goal block itself spells out the two calls the loop depends on.
			expect(captures[0]!.systemPrompt).toContain("tools.update_goal");
			expect(captures[0]!.systemPrompt).toContain("tools.pause_goal");
			// get_goal (the only direct goal tool) points at the codemode forms too.
			// get_goal (the only direct goal tool) carries the same pointer in its guidelines,
			// which pi renders into the system prompt.
			expect(captures[0]!.systemPrompt).toContain("goal actions run from codemode (tools.update_goal / tools.pause_goal / tools.abort_goal)");
		} finally {
			host?.cleanup();
			restoreCoreGlobals(globals);
		}
	}, 60_000);
});
