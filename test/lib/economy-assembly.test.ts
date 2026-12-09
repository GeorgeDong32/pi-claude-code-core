import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import economyExtension from "../../extensions/economy/index.ts";
import { setCoreEconomyPath } from "../../lib/core-economy.ts";
import { resetCoreBusForTests } from "../../extensions/bus.ts";
import { FakeHost, clearCoreGlobals, restoreCoreGlobals, snapshotCoreGlobals } from "../contracts/fake-host.ts";

type Switches = { actionFusion?: boolean; observationPack?: boolean } | undefined;

function mount(switches: Switches): { tools: string[]; events: string[] } {
	const dir = mkdtempSync(join(tmpdir(), "economy-assembly-"));
	try {
		const file = join(dir, "core-economy.json");
		if (switches) writeFileSync(file, JSON.stringify(switches));
		setCoreEconomyPath(switches ? file : join(dir, "absent-core-economy.json"));
		const globals = snapshotCoreGlobals();
		clearCoreGlobals();
		try {
			const host = new FakeHost();
			economyExtension(host.asPi() as never);
			return { tools: [...host.tools.keys()], events: [...host.handlers.keys()] };
		} finally {
			restoreCoreGlobals(globals);
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const FUSION_TOOLS = ["edit", "write"];
const PACK_TOOLS = ["obs_recall"];
const FUSION_EVENTS: string[] = [];
const PACK_EVENTS = ["session_start", "session_shutdown", "session_compact", "context"];

describe("economy assembly (W-C7, spec 2026-12-09 Feature 6.2)", () => {
	afterEach(() => {
		setCoreEconomyPath(undefined);
		resetCoreBusForTests();
	});

	it("each module is mounted only when its own core-economy.json switch is on", () => {
		expect(mount({ actionFusion: false, observationPack: false })).toEqual({ tools: [], events: [] });
		expect(mount({ actionFusion: true, observationPack: false })).toEqual({ tools: FUSION_TOOLS, events: FUSION_EVENTS });
		expect(mount({ actionFusion: false, observationPack: true })).toEqual({ tools: PACK_TOOLS, events: PACK_EVENTS });
	});

	it("both on: fusion first, then observation-pack — the pack keeps the final context handler slot (CON-03)", () => {
		const both = mount({ actionFusion: true, observationPack: true });
		expect(both.tools).toEqual([...FUSION_TOOLS, ...PACK_TOOLS]);
		expect(both.events).toEqual(PACK_EVENTS);
		expect(both.events.at(-1)).toBe("context");
	});

	it("an absent config mounts both (default on)", () => {
		expect(mount(undefined)).toEqual(mount({ actionFusion: true, observationPack: true }));
	});
});
