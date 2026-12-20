import { homedir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { coreAgentDir, userHome } from "../../lib/agent-dir.ts";
import { vaultNotesDir } from "../../lib/agent-paths.ts";

const realPlatform = process.platform;
let savedHome: string | undefined;
let savedAgentDir: string | undefined;

describe("userHome / coreAgentDir on win32 (process.platform faked)", () => {
	beforeEach(() => {
		savedHome = process.env.HOME;
		savedAgentDir = process.env.PI_CODING_AGENT_DIR;
		delete process.env.PI_CODING_AGENT_DIR;
		Object.defineProperty(process, "platform", { value: "win32", configurable: true });
	});
	afterEach(() => {
		if (savedHome === undefined) delete process.env.HOME;
		else process.env.HOME = savedHome;
		if (savedAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = savedAgentDir;
		Object.defineProperty(process, "platform", { value: realPlatform, configurable: true });
	});

	it("an MSYS2 / Git Bash HOME (/c/Users/…) falls back to os.homedir()", () => {
		process.env.HOME = "/c/Users/alice";
		expect(userHome()).toBe(homedir());
		expect(coreAgentDir()).toBe(`${homedir()}/.pi/agent`);
	});

	it("a real win32 HOME (drive or UNC) is honored, so tests can still sandbox it", () => {
		process.env.HOME = "C:\\Users\\alice";
		expect(userHome()).toBe("C:\\Users\\alice");
		process.env.HOME = "\\\\server\\share\\alice";
		expect(userHome()).toBe("\\\\server\\share\\alice");
	});

	it("~\\ in PI_CODING_AGENT_DIR expands against the home like ~/", () => {
		process.env.HOME = "C:\\Users\\alice";
		process.env.PI_CODING_AGENT_DIR = "~\\agent-elsewhere";
		expect(coreAgentDir()).toBe("C:\\Users\\alice/agent-elsewhere");
	});

	it("the notes project name compares the git root and home case-insensitively", () => {
		process.env.HOME = "/c/Users/alice";
		const real = homedir();
		expect(vaultNotesDir(real, "/vault", "host")).toBe("/vault/host-global-agent-config");
	});
});
