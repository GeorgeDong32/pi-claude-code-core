import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { agentDir, defaultNotesDir, projectsDirFor, sessionsDirFor } from "../../lib/agent-paths.ts";
import { getConfigPath, setConfigPath } from "../../extensions/modes/config.ts";
import { getModelsPath, setModelsPath } from "../../extensions/modes/profiles.ts";
import { setCoreEconomyPath } from "../../lib/core-economy.ts";
import { stateRoot } from "../../extensions/bg-shell/launch.ts";
import { configPath as reviewConfigPath, setConfigPath as setReviewConfigPath } from "../../extensions/review/src/config.ts";

describe("core follows the host's agent dir (--agent-dir / PI_CODING_AGENT_DIR)", () => {
	let moved: string;
	const saved: Record<string, string | undefined> = {};

	beforeEach(() => {
		for (const key of ["PI_CODING_AGENT_DIR", "PI_CODING_AGENT_SESSION_DIR"]) {
			saved[key] = process.env[key];
			delete process.env[key];
		}
		moved = mkdtempSync(join(tmpdir(), "agent-dir-"));
	});

	afterEach(() => {
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		setConfigPath("");
		setModelsPath(join(tmpdir(), "unused-model-profiles.json"));
		setCoreEconomyPath(join(tmpdir(), "unused-core-economy.json"));
		setReviewConfigPath();
		rmSync(moved, { recursive: true, force: true });
	});

	it("every core path lands under the moved agent dir, not ~/.pi/agent", () => {
		process.env.PI_CODING_AGENT_DIR = moved;
		expect(getAgentDir()).toBe(moved);
		expect(agentDir()).toBe(moved);
		expect(projectsDirFor("/nonexistent/project")).toBe(join(moved, "projects", "-nonexistent-project"));
		expect(defaultNotesDir("/nonexistent/project")).toBe(join(moved, "projects", "-nonexistent-project", "memory"));
		expect(sessionsDirFor("/nonexistent/project")).toBe(join(moved, "sessions", "--nonexistent-project--"));

		setConfigPath(undefined);
		expect(getConfigPath()).toBe(join(moved, "permission-modes.json"));
		setModelsPath(undefined as unknown as string);
		expect(getModelsPath()).toBe(join(moved, "model-profiles.json"));
		setCoreEconomyPath(undefined);
		expect(stateRoot()).toBe(join(moved, "cc-core", "logs", "bg-shell"));
		setReviewConfigPath(undefined);
		expect(reviewConfigPath()).toBe(join(moved, "pi-review.json"));
	});

	it("an explicit home keeps the <home>/.pi/agent layout (tests sandbox HOME); the session dir env wins for sessions", () => {
		expect(agentDir("/home/tester")).toBe(join("/home/tester", ".pi", "agent"));
		expect(sessionsDirFor("/p", "/home/tester")).toBe(join("/home/tester", ".pi", "agent", "sessions", "--p--"));
		process.env.PI_CODING_AGENT_DIR = moved;
		process.env.PI_CODING_AGENT_SESSION_DIR = join(moved, "elsewhere");
		expect(sessionsDirFor("/p")).toBe(join(moved, "elsewhere", "--p--"));
	});
});
