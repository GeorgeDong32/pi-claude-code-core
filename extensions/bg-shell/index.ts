// Vendored from gvanderclay/pi-bg-bash v0.2.1 (MIT), Copyright (c) 2026 Gage
// Vander Clay.
import { createBashToolDefinition, defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { tasksCommand } from "./bg.ts";
import { debugError, rotateDebugLog } from "./debug.ts";
import { foregroundRuns, PROMOTE_MS, runForeground } from "./foreground.ts";
import { cleanupOldLogs } from "./logs.ts";
import { stateText, taskLine } from "./notify.ts";
import { readOutput } from "./output.ts";
import { attach, awaitTaskEnd, claimCompletion, endSession, flushPending, getRegistry, killTask, seedNextIdFromBranch, setAgentBusy, setContext, startTask } from "./registry.ts";

const BLOCK_DEFAULT_SECONDS = 30;
const BLOCK_MAX_SECONDS = 600;

const BACKGROUND_DESCRIPTION =
	"Set background: true for long-running commands; returns a task id immediately and notifies on exit (do not poll/sleep). " +
	`Foreground commands running over ${PROMOTE_MS / 1000}s auto-promote to background; an explicit timeout becomes the task deadline. ` +
	"Read output with TaskOutput; stop with TaskStop.";

export default function (pi: ExtensionAPI): void {
	attach(pi);
	const userInputWaits = new Set<AbortController>();
	pi.on("input", (event) => {
		if (event.source === "extension" || !event.streamingBehavior) return;
		for (const controller of userInputWaits) controller.abort();
	});
	pi.registerShortcut("ctrl+shift+b", {
		description: "Move the running foreground command to the background",
		handler: (ctx) => {
			setContext(ctx);
			for (const run of foregroundRuns()) run.promote("shortcut");
		},
	});
	const builtin = createBashToolDefinition(process.cwd());
	pi.registerTool({
		...builtin,
		description: `${builtin.description} ${BACKGROUND_DESCRIPTION}`,
		parameters: Type.Object({
			...builtin.parameters.properties,
			timeout: Type.Optional(
				Type.Number({
					description: "Seconds (not ms). Deadline for foreground or promoted background task.",
				}),
			),
			background: Type.Optional(
				Type.Boolean({ description: "Run detached in background and return task id." }),
			),
			description: Type.Optional(
				Type.String({
					description: "Short 3-6 word task label.",
				}),
			),
		}),
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			setContext(ctx);
			if (!params.background) return runForeground(toolCallId, params, signal, onUpdate, ctx);
			const task = await startTask(params.command, ctx, {
				timeout: params.timeout,
				description: params.description,
			});
			return {
				content: [
					{
						type: "text",
						text: `Started background task ${task.id}. Its completion is reported automatically.`,
					},
				],
				details: undefined,
			};
		},
	});
	pi.registerTool({
		name: "TaskOutput",
		label: "TaskOutput",
		description: "Read unread output and status of a background bash task.",
		parameters: Type.Object({
			id: Type.String({ description: "Task id from background bash." }),
			latest: Type.Optional(Type.Boolean({ description: "Jump to newest unread output." })),
			block: Type.Optional(
				Type.Boolean({
					description: "Wait for task exit before returning (default false).",
				}),
			),
			timeout: Type.Optional(
				Type.Number({ description: "Max wait seconds when block: true (default 30, max 600)." }),
			),
		}),
		async execute(_toolCallId, params, signal) {
			const task = getRegistry().tasks.get(params.id);
			if (task === undefined) throw new Error(`Unknown task id: ${params.id}. Call tools.TaskList({}) from a codemode script to list this session's tasks.`);
			if (params.timeout !== undefined && (!Number.isFinite(params.timeout) || params.timeout <= 0))
				throw new Error("timeout is in seconds (not ms); must be a finite number above 0");
			if (params.timeout !== undefined && params.timeout > BLOCK_MAX_SECONDS)
				throw new Error("timeout is in seconds (not ms); maximum is 600");
			if (params.timeout !== undefined && !params.block) throw new Error("timeout applies only with block: true");
			if (!params.block) {
				const out = readOutput(task, params);
				claimCompletion(task);
				return { content: [{ type: "text", text: out }], details: undefined };
			}
			const seconds = params.timeout ?? BLOCK_DEFAULT_SECONDS;
			task.waiting = (task.waiting ?? 0) + 1;
			const userInput = new AbortController();
			userInputWaits.add(userInput);
			const wait = new AbortController();
			const abortWait = () => wait.abort();
			signal?.addEventListener("abort", abortWait);
			userInput.signal.addEventListener("abort", abortWait);
			let ended = false;
			let waitError: unknown;
			try {
				ended = await awaitTaskEnd(task, seconds * 1000, wait.signal);
			} catch (error) {
				waitError = error;
			} finally {
				task.waiting = Math.max(0, (task.waiting ?? 1) - 1);
				userInputWaits.delete(userInput);
				signal?.removeEventListener("abort", abortWait);
				userInput.signal.removeEventListener("abort", abortWait);
			}
			if (signal?.aborted) throw waitError ?? new Error("aborted");
			const out = readOutput(task, params);
			claimCompletion(task);
			if (!ended && !userInput.signal.aborted)
				return { content: [{ type: "text", text: `${out}\n[still running after ${seconds} s]` }], details: undefined };
			return { content: [{ type: "text", text: out }], details: undefined };
		},
	});
	pi.registerTool(defineTool({
		name: "TaskList",
		label: "TaskList",
		exposure: "codemode" as const,
		description: "List this session's background bash tasks with their id, label, state, runtime and exit code.",
		parameters: Type.Object({}),
		async execute() {
			const tasks = [...getRegistry().tasks.values()];
			const text = tasks.length === 0 ? "No background tasks." : tasks.map(taskLine).join("\n");
			return { content: [{ type: "text", text }], details: undefined };
		},
	}));
	pi.registerTool({
		name: "TaskStop",
		label: "TaskStop",
		description: "Stop a background bash task and its process group; returns final state.",
		parameters: Type.Object({
			id: Type.String({ description: "Task id from background bash." }),
		}),
		async execute(_toolCallId, params) {
			const task = getRegistry().tasks.get(params.id);
			if (task === undefined) throw new Error(`Unknown task id: ${params.id}. Call tools.TaskList({}) from a codemode script to list this session's tasks.`);
			const outcome = await killTask(task, "killed by agent", { notify: false });
			const text =
				outcome === "finished"
					? `Task ${task.id} has already finished: ${stateText(task)}.`
					: outcome === "gone"
						? `Task ${task.id} had already ended: exit unknown.`
						: outcome === "cleared"
							? `Task ${task.id} had already finished: ${stateText(task)}; stopped the processes it left running.`
							: outcome === "leftover-stuck"
								? `Task ${task.id} had already finished: ${stateText(task)}; the processes it left running survived SIGKILL and are still running.`
								: outcome === "stuck"
									? `Task ${task.id} was sent SIGKILL, but its process group is still running.`
									: `Task ${task.id} killed; its process group is gone.`;
			return { content: [{ type: "text", text }], details: undefined };
		},
	});
	pi.registerCommand("tasks", {
		description: "List and manage background tasks (CC parity)",
		handler: async (_args, ctx) => {
			setContext(ctx);
			await tasksCommand(ctx);
		},
	});
	pi.on("session_start", (_event, ctx) => {
		setContext(ctx);
		try {
			const branch = (ctx.sessionManager as { getBranch?: () => unknown }).getBranch?.();
			if (Array.isArray(branch)) seedNextIdFromBranch(branch);
		} catch (error) {
			debugError("id-seed", error);
		}
		rotateDebugLog();
		cleanupOldLogs(getRegistry().tasks.values());
	});
	pi.on("agent_start", () => {
		setAgentBusy(true);
	});
	pi.on("agent_settled", () => {
		setAgentBusy(false);
		flushPending();
	});
	pi.on("session_shutdown", async (event) => {
		if (event.reason !== "reload") await endSession();
	});
}
