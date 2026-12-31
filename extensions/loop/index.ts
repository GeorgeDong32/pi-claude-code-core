import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { coreBus } from "../bus.ts";
import { isSubagentChildProcess } from "../../lib/subagent.ts";
import { isGoalOccupyingSession } from "../../lib/session-exclusivity.ts";
import { notify as uiNotify } from "../ui/notify.ts";
import { registerLoopCommand } from "./commands.ts";
import { registerLoopTools } from "./tools.ts";
import { createLoopScheduler } from "./scheduler.ts";
import { createLoopUi } from "./widget.ts";
import { realLoopClock } from "./types.ts";

export default function loopExtension(pi: ExtensionAPI): void {
	const ui = createLoopUi(() => scheduler.jobs());
	const scheduler = createLoopScheduler({
		clock: realLoopClock,
		ui,
		api: {
			sendMessage: (message, options) => pi.sendMessage(message, options),
			sendUserMessage: (content, options) => pi.sendUserMessage(content, options),
		},
		notify: (ctx, msg, level) => uiNotify(ctx, msg, level),
		publish: (loop) => {
			coreBus().publish({ loop });
		},
		hasBlockingGoal: () => {
			try {
				return isGoalOccupyingSession(coreBus().snapshot());
			} catch {
				return false;
			}
		},
		isSubagentChild: isSubagentChildProcess,
		currentMode: () => {
			try {
				return coreBus().snapshot().modes.mode;
			} catch {
				return "";
			}
		},
	});

	registerLoopCommand(pi, scheduler);
	registerLoopTools(pi, scheduler);

	let currentCtx: ExtensionContext | null = null;
	function schedulerCtx(): ExtensionContext | null {
		return currentCtx;
	}

	const bus = coreBus();
	bus.registerCommand("loopPause", (cmd) => {
		if (cmd.kind !== "loopPause") return { ok: false, reason: "wrong command" };
		if (isSubagentChildProcess()) return { ok: false, reason: "loops are disabled in subagent child processes" };
		const result = scheduler.pause(cmd.id, schedulerCtx());
		return result.ok ? { ok: true } : { ok: false, reason: result.error };
	});
	bus.registerCommand("loopResume", (cmd) => {
		if (cmd.kind !== "loopResume") return { ok: false, reason: "wrong command" };
		if (isSubagentChildProcess()) return { ok: false, reason: "loops are disabled in subagent child processes" };
		const result = scheduler.resume(cmd.id, schedulerCtx());
		return result.ok ? { ok: true } : { ok: false, reason: result.error };
	});
	bus.registerCommand("loopStop", (cmd) => {
		if (cmd.kind !== "loopStop") return { ok: false, reason: "wrong command" };
		const result = scheduler.stop(cmd.id, schedulerCtx());
		return result.ok ? { ok: true } : { ok: false, reason: result.error };
	});

	pi.on("session_start", (event, ctx) => {
		if (isSubagentChildProcess()) return;
		currentCtx = ctx;
		scheduler.handleSessionStart(event, ctx);
	});

	pi.on("agent_start", () => {
		scheduler.handleAgentStart();
	});

	pi.on("agent_end", (event, ctx) => {
		if (isSubagentChildProcess()) return;
		scheduler.handleAgentEnd(event, ctx);
	});

	pi.on("session_before_compact", () => {
		scheduler.setCompacting(true);
	});

	pi.on("session_compact", () => {
		scheduler.setCompacting(false);
	});

	pi.on("session_compact_failed", () => {
		scheduler.setCompacting(false);
	});

	pi.on("session_tree", (_event, ctx) => {
		if (isSubagentChildProcess()) return;
		currentCtx = ctx;
		scheduler.handleSessionTree(ctx);
	});

	pi.on("session_shutdown", (event) => {
		currentCtx = null;
		scheduler.handleSessionShutdown(event);
	});
}
