import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { VERSION as PI_VERSION } from "@earendil-works/pi-coding-agent";
import { loadCoreEconomy } from "../../lib/core-economy.ts";
import createActionFusion from "./action-fusion/index.ts";
import observationPack from "./observation-pack/index.ts";

/** Mounts the economy modules that `core-economy.json` switches on; each
 * module gates itself on the host version and degrades with a warning. */
export default function economyExtension(pi: ExtensionAPI): void {
	const config = loadCoreEconomy();
	if (config.actionFusion) createActionFusion({ version: PI_VERSION })(pi);
	if (config.observationPack) observationPack({ version: PI_VERSION })(pi);
}
