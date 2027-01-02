import { remember } from "./bounded-map.ts";

const SERVER_BY_ID_LIMIT = 512;
// The canonical id `mcp_<server>_<tool>` cannot say where the server name ends
// once it holds an underscore; the real tool name can, and is remembered here.
const serverByCanonicalId = new Map<string, string>();

export function canonicalizeMcpShape(
	toolName: string,
	input: Record<string, unknown>,
	knownServers: ReadonlySet<string> = new Set(),
): string | null {
	const proxyTarget = typeof input.tool === "string" ? input.tool : "";
	const raw = toolName === "mcp" && proxyTarget ? proxyTarget : toolName;

	// pi's native `mcp__<server>__<tool>` (CC's form too): the first `__` ends
	// the server name, so a tool name may itself contain `__`.
	const native = /^mcp__([A-Za-z0-9_-]+?)__(.+)$/.exec(raw);
	if (native) {
		const server = native[1];
		const tool = native[2];
		if (!server || !tool) return null;
		return rememberServer(`mcp_${server}_${tool}`, server);
	}
	if (raw.startsWith("mcp_")) return raw;
	const direct = /^([a-z][a-z0-9_]*)_[a-z][a-z0-9_]*$/i.exec(raw);
	if (direct) {
		const server = longestKnownServer(raw, knownServers);
		if (server !== null) return rememberServer(`mcp_${raw}`, server);
	}
	return null;
}

function longestKnownServer(raw: string, knownServers: ReadonlySet<string>): string | null {
	let best: string | null = null;
	for (const known of knownServers) {
		if (!raw.toLowerCase().startsWith(`${known}_`)) continue;
		if (best === null || known.length > best.length) best = known;
	}
	return best;
}

function rememberServer(canonicalId: string, server: string): string {
	remember(serverByCanonicalId, canonicalId, server.toLowerCase(), SERVER_BY_ID_LIMIT);
	return canonicalId;
}

export function serverOfCanonicalId(canonicalId: string): string | null {
	return serverByCanonicalId.get(canonicalId) ?? null;
}

/** The server a legacy `mcp_<server>_<tool>` id names when nothing better is
 * known: everything up to the first underscore. */
export function firstSegmentServerOf(canonicalId: string): string {
	const rest = canonicalId.slice("mcp_".length).toLowerCase();
	const us = rest.indexOf("_");
	return us === -1 ? rest : rest.slice(0, us);
}

export interface McpRuleScope {
	server: string;
	tool: string;
}

/** What an MCP rule names: `mcp__server__tool`, `mcp__server__*`, `mcp__server`
 * (CC, explicit boundary) or `mcp_server_tool`, `mcp_server_*`, `mcp_server`
 * (legacy). `idServer` is the call's server: a legacy rule is read with the same
 * boundary, so `mcp_foo_bar_*` covers a tool of server `foo_bar` while
 * `mcp_foo_*` does not. `tool` is `*` for a whole-server rule. */
export function mcpRuleScope(ruleText: string, idServer: string): McpRuleScope | null {
	const parts = ruleText.split("__");
	if (parts[0] === "mcp" && parts.length >= 2 && parts[1]) {
		const tool = parts.slice(2).join("__");
		return { server: parts[1].toLowerCase(), tool: tool === "" || tool === "*" ? "*" : tool };
	}
	if (!ruleText.startsWith("mcp_")) return null;
	const rest = ruleText.slice("mcp_".length);
	if (rest === "*") return { server: "*", tool: "*" };
	const lowered = rest.toLowerCase();
	if (idServer && (lowered === idServer.toLowerCase() || lowered.startsWith(`${idServer.toLowerCase()}_`))) {
		const tool = rest.slice(idServer.length).replace(/^_/, "");
		return { server: idServer, tool: tool === "" || tool === "*" ? "*" : tool };
	}
	const us = rest.indexOf("_");
	if (us === -1) return rest ? { server: lowered, tool: "*" } : null;
	const tool = rest.slice(us + 1);
	return { server: lowered.slice(0, us), tool: tool === "*" ? "*" : tool };
}

export function isMcpShapedCall(
	toolName: string,
	input: Record<string, unknown>,
	knownServers: ReadonlySet<string> = new Set(),
): boolean {
	return canonicalizeMcpShape(toolName, input, knownServers) !== null;
}

export function directKnownServersFromEnv(): string[] {
	return (process.env.PI_CORE_MCP_DIRECT_SERVERS ?? "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
}

export function knownServersSetFromEnv(): ReadonlySet<string> {
	return new Set(directKnownServersFromEnv().map((s) => s.toLowerCase()));
}
