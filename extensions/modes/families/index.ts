import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import coreToolsExtension from "./core-tools.ts";
import { createWebRuleFamily } from "./web.ts";
import mcpGovExtension from "./mcp/index.ts";
import type { CorePanelRegistry } from "../../core-panel.ts";

export {
	createCoreRuleFamily,
	resolveCoreVerdict,
	type CoreVerdict,
} from "./core-tools.ts";
export {
	BUILTIN_PREAPPROVED,
	canonicalTarget,
	createWebRuleFamily,
	extractHost,
	isPreapproved,
	loadPreapprovedDomains,
} from "./web.ts";
export {
	canonicalizeMcpTool,
	createMcpRuleFamily,
	directKnownServersFromEnv,
} from "./mcp/family.ts";

/** The three rule families that ship with modes, registered in the order the
 * adjudicator consults them: core-internal, then web, then mcp. */
export default function registerBuiltinRuleFamilies(pi: ExtensionAPI, corePanel: CorePanelRegistry): void {
	coreToolsExtension();
	createWebRuleFamily();
	mcpGovExtension(pi, corePanel);
}
