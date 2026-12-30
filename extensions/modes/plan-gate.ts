import { isCoreOnlyCodemodeScript } from "../../lib/core-internal-tools.ts";
import { classifyBashTiers, isSafeCommand } from "./bash-analysis.ts";
import { extractEmbeddedCommandInputs } from "./fusion-tools.ts";
import { PLAN_READY_TOOL_NAME } from "./plan.ts";
import { shortenPath } from "./ui/footer.ts";

/** Codemode scripts plan mode lets through: ones that can only reach tools which
 * plan mode already took as direct calls before they moved behind codemode. Each
 * is bounded to core's own state or gated by a user dialog, so none needs the
 * plan gate's read-only check. */
export const PLAN_MODE_CODEMODE_TOOLS: ReadonlySet<string> = new Set([
	PLAN_READY_TOOL_NAME,
	"propose_goal_draft",
	"get_goal",
	"pi_review_report",
	"TaskList",
	"loop_create",
	"loop_list",
	"loop_delete",
]);

export interface PlanGateFacts {
	planFilePath: string;
	isPlanFile: boolean;
	mcpShaped: boolean;
	familyClaimed: boolean;
	fusionSchemaHint: string;
}

export interface PlanGateBlock {
	block: true;
	reason: string;
}

export function planHardBlock(
	tool: string,
	input: Record<string, unknown>,
	facts: PlanGateFacts,
): PlanGateBlock | undefined {
	if (tool === "codemode") {
		if (isCoreOnlyCodemodeScript(input?.code, PLAN_MODE_CODEMODE_TOOLS)) return undefined;
		return {
			block: true,
			reason: "Plan mode: codemode is not available (it can execute other tools); only scripts that call nothing but " +
				`${[...PLAN_MODE_CODEMODE_TOOLS].join(", ")} pass.`,
		};
	}
	if (tool === "edit" || tool === "write") {
		const pathStr = String(input.path ?? "");
		if (!(pathStr && facts.isPlanFile)) {
			return {
				block: true,
				reason: `Plan mode: only ${shortenPath(facts.planFilePath)} may be edited.`,
			};
		}
	} else if (tool === "bash" || tool === "powershell") {
		const cmd = String(input.command ?? "");
		if (!isSafeCommand(cmd)) {
			return {
				block: true,
				reason: `Plan mode: read-only commands only.\n  Command: ${cmd}`,
			};
		}
	} else if (facts.mcpShaped) {
		if (!facts.familyClaimed) {
			return {
				block: true,
				reason: `Plan mode: MCP tool ${tool} is not available (plan is read-only).`,
			};
		}
		return undefined;
	}

	const embedded = extractEmbeddedCommandInputs(tool, input);
	const offender = embedded.find((c) => !classifyBashTiers(c.command).safe);
	if (offender) {
		return {
			block: true,
			reason: `Plan mode: read-only commands only.\n  Command: ${offender.command}${facts.fusionSchemaHint}`,
		};
	}
	return undefined;
}
