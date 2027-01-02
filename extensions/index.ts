import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { initCoreBus } from "./bus.ts";
import permissionModesExtension from "./modes/index.ts";
import effortExtension from "./effort/index.ts";
import goalExtension from "./goal/goal.ts";
import reviewExtension from "./review/index.ts";
import { createRulesExtension } from "./rules/index.ts";
import protectedWritesExtension from "./modes/protected-writes.ts";
import notesExtension from "./notes/index.ts";
import compactionController from "./compaction/index.ts";
import registerBuiltinRuleFamilies from "./modes/families/index.ts";
import bgShell from "./bg-shell/index.ts";
import economyExtension from "./economy/index.ts";
import loopExtension from "./loop/index.ts";
import { registerCcPanels } from "./ui/cc-panels.ts";
import { createCorePanelRegistry, registerCorePanelCommand, type CorePanelRegistry } from "./core-panel.ts";

type ModuleFactory = (pi: ExtensionAPI, corePanel: CorePanelRegistry) => void | Promise<void>;

const moduleFactories: ModuleFactory[] = [
	function busExtension() {
		initCoreBus();
	},
	permissionModesExtension,
	effortExtension,
	loopExtension,
	function goalModule(pi, corePanel) {
		goalExtension(pi, {}, corePanel);
	},
	reviewExtension,
	function rulesExtension(pi, corePanel) {
		createRulesExtension({ corePanel })(pi);
	},
	protectedWritesExtension,
	notesExtension,
	registerBuiltinRuleFamilies,
	bgShell,
	compactionController,
	function ccPanels(pi: ExtensionAPI) {
		registerCcPanels(pi);
	},
	economyExtension,
];

export default async function coreExtension(pi: ExtensionAPI): Promise<void> {
	const corePanel = createCorePanelRegistry();
	for (const factory of moduleFactories) {
		await factory(pi, corePanel);
	}
	registerCorePanelCommand(pi, corePanel);
}
