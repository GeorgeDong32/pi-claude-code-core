/** Tools whose effects are bounded to core's own state: `.pi/goals/` files,
 * session entries, or read-only paging. They never need the classifier. */
export const CORE_INTERNAL_TOOL_NAMES: ReadonlySet<string> = new Set([
	"get_goal",
	"propose_goal_draft",
	"update_goal",
	"pause_goal",
	"abort_goal",
	"apply_goal_tweak",
	"goal_question",
	"goal_questionnaire",
	"session_recall",
	"obs_recall",
	"pi_review_report",
]);

/** Every named tool core registers, in any module (bg-shell's `bash` override
 * of the host builtin is not listed). pi's ExtensionAPI has no runtime tool
 * enumeration, so consumers that must tell core's own tools from MCP tools
 * (the mcp-gov declaration meter) share this list. */
export const CORE_DECLARED_TOOL_NAMES: ReadonlySet<string> = new Set([
	...CORE_INTERNAL_TOOL_NAMES,
	"create_goal",
	"step_complete",
	"plan_ready",
	"TaskOutput",
	"TaskList",
	"TaskStop",
]);

export const CORE_ONLY_CODEMODE_ID = "Core(codemode:core-only)";

export function canonicalCoreToolId(toolName: string): string | null {
	return CORE_INTERNAL_TOOL_NAMES.has(toolName) ? `Core(${toolName})` : null;
}

const NAMED_TOOL = /\btools\.([A-Za-z_$][\w$]*)/g;

const FORBIDDEN = [
	/\btools\b/,
	/\bsearchTools\b/,
	/\bdescribeTool\b/,
	/\bdescribeNamespace\b/,
	/\bALL_TOOLS\b/,
	/\bmodels\b/,
	/\bimage\b/,
	/\bglobalThis\b/,
	/\bReflect\b/,
	/\bFunction\b/,
	/\bconstructor\b/,
	/\beval\b/,
	/\bimport\b/,
	/\brequire\b/,
	/\\/,
];

/** True when a codemode script can only reach allowlisted tools: every
 * `tools.<name>` is allowlisted and nothing else touches `tools`, tool
 * discovery, the model classifiers or the image generator. Escapes are
 * refused because identifiers can be spelled with them. */
export function isCoreOnlyCodemodeScript(
	code: unknown,
	allowed: ReadonlySet<string> = CORE_INTERNAL_TOOL_NAMES,
): boolean {
	if (typeof code !== "string" || !code.trim()) return false;
	for (const match of code.matchAll(NAMED_TOOL)) {
		if (!allowed.has(match[1]!)) return false;
	}
	const rest = code.replace(NAMED_TOOL, "");
	return FORBIDDEN.every((re) => !re.test(rest));
}

export function canonicalizeCoreToolCall(toolName: string, input: Record<string, unknown>): string | null {
	if (toolName === "codemode") {
		return isCoreOnlyCodemodeScript(input?.code) ? CORE_ONLY_CODEMODE_ID : null;
	}
	return canonicalCoreToolId(toolName);
}
