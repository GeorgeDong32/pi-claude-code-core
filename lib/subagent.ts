export const SUBAGENT_PARENT_SESSION_ENV = "PI_SUBAGENT_PARENT_SESSION";
export const SUBAGENT_CHILD_ENV = "PI_SUBAGENT_CHILD";

export function isSubagentChildProcess(): boolean {
	return process.env[SUBAGENT_CHILD_ENV] === "1";
}

export function resolveParentSessionId(): string | undefined {
	const raw = process.env[SUBAGENT_PARENT_SESSION_ENV]?.trim();
	return raw || undefined;
}
