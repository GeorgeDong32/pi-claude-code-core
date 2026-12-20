import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { matchProtectedPath, protectedPathBlockReason, type ProtectedPathsInput } from "./protected-paths.ts";

const home = "/home/tester";
const cwd = "/Users/gd32/Coding/Pi-Extension/pi-claude-code-core";
const opts: ProtectedPathsInput = { home, cwd };

describe("[C4] protected paths", () => {
	it("blocks permission-modes.json, both rules dirs, the compat rules dir and settings.json with their kinds", () => {
		const agent = join(home, ".pi", "agent");
		expect(matchProtectedPath(join(agent, "permission-modes.json"), opts)?.kind).toBe("modes-permissions-file");
		expect(matchProtectedPath(join(agent, "rules", "coding.md"), opts)?.kind).toBe("global-rules-dir");
		expect(matchProtectedPath(join(cwd, ".pi", "rules", "style.md"), opts)?.kind).toBe("project-rules-dir");
		expect(matchProtectedPath(join(cwd, ".claude", "rules", "legacy.md"), opts)?.kind).toBe("compat-rules-dir");
		expect(matchProtectedPath(join(agent, "settings.json"), opts)?.kind).toBe("host-settings-file");
	});

	it("dir boundaries include the dir itself and deeply nested files", () => {
		expect(matchProtectedPath(join(cwd, ".pi", "rules"), opts)).not.toBeNull();
		expect(matchProtectedPath(join(home, ".pi", "agent", "rules", "sub", "deep", "note.md"), opts)).not.toBeNull();
	});

	it("sibling prefixes do not hit: rules-evil dirs and .bak files pass", () => {
		expect(matchProtectedPath(join(cwd, ".pi", "rules-evil", "x.md"), opts)).toBeNull();
		expect(matchProtectedPath(join(home, ".pi", "agent", "rules-evil", "x.md"), opts)).toBeNull();
		expect(matchProtectedPath(join(cwd, ".claude", "rules-evil", "x.md"), opts)).toBeNull();
		expect(matchProtectedPath(join(home, ".pi", "agent", "permission-modes.json.bak"), opts)).toBeNull();
		expect(matchProtectedPath(join(home, ".pi", "agent", "settings.json.bak"), opts)).toBeNull();
	});

	it("plugin source repo paths pass even when the repo is the open cwd", () => {
		expect(matchProtectedPath(join(cwd, "extensions", "modes", "index.ts"), opts)).toBeNull();
		expect(matchProtectedPath(join(cwd, "lib", "rule-text.ts"), opts)).toBeNull();
	});

	it("ordinary project files pass", () => {
		expect(matchProtectedPath(join(cwd, "src", "main.ts"), opts)).toBeNull();
		expect(matchProtectedPath(join(cwd, "README.md"), opts)).toBeNull();
	});

	it("relative path inputs resolve against cwd, as the write tool does", () => {
		expect(matchProtectedPath(".pi/rules/note.md", opts)?.kind).toBe("project-rules-dir");
		expect(matchProtectedPath(".pi/agent/permission-modes.json", opts)).toBeNull();
		expect(matchProtectedPath("extensions/modes/index.ts", opts)).toBeNull();
	});

	it("block reason names the kind, points to manual editing, and denies bypass exemption", () => {
		const reason = protectedPathBlockReason({ kind: "global-rules-dir", path: join(home, ".pi", "agent", "rules") });
		expect(reason).toMatch(/global-rules-dir/);
		expect(reason).toMatch(/self-modification boundary file/);
		expect(reason).toMatch(/editor/);
		expect(reason).toMatch(/bypassPermissions mode does not exempt/);
	});
});

describe("[C4] protected paths on win32 (explicit platform)", () => {
	const win: ProtectedPathsInput = { home: "C:\\Users\\Alice", cwd: "C:\\Work\\Repo", platform: "win32" };
	const agent = "C:\\Users\\Alice\\.pi\\agent";

	it("single files match across case and separator differences", () => {
		const saved = process.env.HOME;
		process.env.HOME = "C:\\Users\\Alice";
		try {
			expect(matchProtectedPath("c:\\users\\alice\\.pi\\agent\\SETTINGS.JSON", win)?.kind).toBe("host-settings-file");
			expect(matchProtectedPath("C:/Users/Alice/.pi/Agent/Permission-Modes.json", win)?.kind).toBe("modes-permissions-file");
			expect(matchProtectedPath("~\\.pi\\agent\\settings.json", win)?.kind).toBe("host-settings-file");
			expect(matchProtectedPath("~/.pi/agent/rules/coding.md", win)?.kind).toBe("global-rules-dir");
		} finally {
			if (saved === undefined) delete process.env.HOME;
			else process.env.HOME = saved;
		}
	});

	it("rules dirs match case-insensitively and the project dirs use the win32 cwd", () => {
		expect(matchProtectedPath("c:\\USERS\\alice\\.pi\\agent\\rules\\sub\\note.md", win)?.kind).toBe("global-rules-dir");
		expect(matchProtectedPath("c:\\work\\repo\\.PI\\rules\\style.md", win)?.kind).toBe("project-rules-dir");
		expect(matchProtectedPath("c:\\work\\repo\\.claude\\rules\\legacy.md", win)?.kind).toBe("compat-rules-dir");
	});

	it("siblings and look-alikes do not hit", () => {
		expect(matchProtectedPath("c:\\users\\alice\\.pi\\agent\\rules-other\\foo.md", win)).toBeNull();
		expect(matchProtectedPath("c:\\users\\alice\\.pi\\agent\\settings.json.bak", win)).toBeNull();
		expect(matchProtectedPath("c:\\work\\repo\\src\\main.ts", win)).toBeNull();
		expect(matchProtectedPath("d:\\users\\alice\\.pi\\agent\\settings.json", win)).toBeNull();
	});
});
