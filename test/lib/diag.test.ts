import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	diag,
	DIAG_MAX_BYTES,
	defaultDiagLogPath,
	errorText,
	formatDiagLine,
	setDiagSinkForTest,
	writeDiagToFile,
} from "../../lib/diag.ts";

const linesOf = (path: string): string[] => readFileSync(path, "utf8").split("\n").filter(Boolean);
const tailsOf = (path: string): string[] => linesOf(path).map((line) => /\[warn\] \w+$/.exec(line)![0]);

describe("diag", () => {
	let dir: string;
	let logPath: string;
	let globalSink: ReturnType<typeof setDiagSinkForTest>;
	const saved: Record<string, string | undefined> = {};

	beforeEach(() => {
		for (const key of ["PI_CODING_AGENT_DIR", "HOME"]) {
			saved[key] = process.env[key];
			delete process.env[key];
		}
		dir = mkdtempSync(join(tmpdir(), "diag-"));
		logPath = join(dir, "logs", "diag.log");
		globalSink = setDiagSinkForTest(null);
	});

	afterEach(() => {
		setDiagSinkForTest(globalSink);
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		rmSync(dir, { recursive: true, force: true });
	});

	describe("defaultDiagLogPath", () => {
		it("is <agent dir>/logs/pi-claude-code-core.log, following PI_CODING_AGENT_DIR and then HOME", () => {
			process.env.PI_CODING_AGENT_DIR = dir;
			expect(defaultDiagLogPath()).toBe(join(dir, "logs", "pi-claude-code-core.log"));
			delete process.env.PI_CODING_AGENT_DIR;
			process.env.HOME = dir;
			expect(defaultDiagLogPath()).toBe(join(dir, ".pi", "agent", "logs", "pi-claude-code-core.log"));
		});
	});

	describe("formatDiagLine", () => {
		it("is one line: ISO timestamp with milliseconds, pid, level, message, newline", () => {
			const at = new Date("2026-12-12T14:55:00.123Z");
			expect(formatDiagLine("warn", "[core-bus] listener failed: boom", at)).toBe(
				`2026-12-12T14:55:00.123Z [pid=${process.pid}] [warn] [core-bus] listener failed: boom\n`,
			);
			expect(formatDiagLine("error", "x", at)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z \[pid=\d+\] \[error\] x\n$/);
		});

		it("escapes CR LF, CR and LF so a multi-line message stays on one line", () => {
			const line = formatDiagLine("error", "first\r\nsecond\rthird\nfourth", new Date(0));
			expect(line).toBe(`1970-01-01T00:00:00.000Z [pid=${process.pid}] [error] first\\nsecond\\nthird\\nfourth\n`);
			expect(line.trimEnd().split("\n")).toHaveLength(1);
		});
	});

	describe("writeDiagToFile", () => {
		it("creates the parent directory and appends one line per call", () => {
			writeDiagToFile(logPath, "warn", "one");
			writeDiagToFile(logPath, "error", "two");
			expect(linesOf(logPath)).toEqual([expect.stringMatching(/\[warn\] one$/), expect.stringMatching(/\[error\] two$/)]);
			expect(statSync(join(dir, "logs")).isDirectory()).toBe(true);
		});

		it("rotates to .log.1 once the file is at maxBytes, replacing an older .log.1", () => {
			const cap = Buffer.byteLength(formatDiagLine("warn", "xxx")) * 2;
			writeDiagToFile(logPath, "warn", "one", cap);
			writeDiagToFile(logPath, "warn", "two", cap);
			expect(existsSync(`${logPath}.1`)).toBe(false);
			writeDiagToFile(logPath, "warn", "six", cap);
			expect(tailsOf(`${logPath}.1`)).toEqual(["[warn] one", "[warn] two"]);
			expect(tailsOf(logPath)).toEqual(["[warn] six"]);
			writeDiagToFile(logPath, "warn", "ten", cap);
			writeDiagToFile(logPath, "warn", "end", cap);
			expect(tailsOf(`${logPath}.1`)).toEqual(["[warn] six", "[warn] ten"]);
			expect(tailsOf(logPath)).toEqual(["[warn] end"]);
			expect(readdirSync(join(dir, "logs")).sort()).toEqual(["diag.log", "diag.log.1"]);
		});

		it("the default cap is 2 MiB", () => {
			expect(DIAG_MAX_BYTES).toBe(2 * 1024 * 1024);
			writeDiagToFile(logPath, "warn", "x".repeat(1024));
			const line = readFileSync(logPath, "utf8");
			writeFileSync(logPath, line.repeat(Math.ceil(DIAG_MAX_BYTES / line.length)));
			expect(statSync(logPath).size).toBeGreaterThanOrEqual(DIAG_MAX_BYTES);
			writeDiagToFile(logPath, "warn", "after the cap");
			expect(statSync(`${logPath}.1`).size).toBeGreaterThanOrEqual(DIAG_MAX_BYTES);
			expect(linesOf(logPath)).toEqual([expect.stringMatching(/\[warn\] after the cap$/)]);
		});

		it("never throws and never touches stdio when the log cannot be written", () => {
			const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
			const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
			const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
			const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
			const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
			try {
				const directoryAsLog = join(dir, "log-is-a-directory");
				mkdirSync(directoryAsLog);
				expect(() => writeDiagToFile(directoryAsLog, "warn", "lost")).not.toThrow();
				expect(readdirSync(directoryAsLog)).toEqual([]);

				writeFileSync(join(dir, "plain-file"), "not a directory");
				expect(() => writeDiagToFile(join(dir, "plain-file", "logs", "diag.log"), "error", "lost")).not.toThrow();
				expect(existsSync(join(dir, "plain-file", "logs"))).toBe(false);

				const locked = join(dir, "locked");
				mkdirSync(join(locked, "logs"), { recursive: true });
				chmodSync(join(locked, "logs"), 0o500);
				try {
					expect(() => writeDiagToFile(join(locked, "logs", "diag.log"), "warn", "lost")).not.toThrow();
					expect(existsSync(join(locked, "logs", "diag.log"))).toBe(false);
				} finally {
					chmodSync(join(locked, "logs"), 0o700);
				}
			} finally {
				consoleLog.mockRestore();
				consoleWarn.mockRestore();
				consoleError.mockRestore();
				out.mockRestore();
				err.mockRestore();
			}
		});
	});

	describe("setDiagSinkForTest", () => {
		it("routes diag.warn / diag.error to the sink only, skipping the log file", () => {
			process.env.PI_CODING_AGENT_DIR = dir;
			const seen: Array<[string, string]> = [];
			setDiagSinkForTest((level, message) => seen.push([level, message]));
			diag.warn("w");
			diag.error("e");
			expect(seen).toEqual([
				["warn", "w"],
				["error", "e"],
			]);
			expect(existsSync(join(dir, "logs"))).toBe(false);
		});

		it("returns the sink it replaced; null restores writing to the file", () => {
			const first: string[] = [];
			const second: string[] = [];
			setDiagSinkForTest((level) => first.push(level));
			expect(setDiagSinkForTest(() => second.push("s"))).toBeTypeOf("function");
			diag.warn("to second");
			expect(first).toEqual([]);
			expect(second).toEqual(["s"]);
			setDiagSinkForTest(null);
			process.env.PI_CODING_AGENT_DIR = dir;
			diag.warn("to file");
			expect(second).toEqual(["s"]);
			expect(linesOf(join(dir, "logs", "pi-claude-code-core.log"))).toEqual([expect.stringMatching(/\[warn\] to file$/)]);
		});

		it("a throwing sink is contained: diag never throws and does not fall back to the file or stdio", () => {
			const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
			setDiagSinkForTest(() => {
				throw new Error("sink bug");
			});
			expect(() => diag.error("still fine")).not.toThrow();
			expect(() => diag.warn("also fine")).not.toThrow();
			expect(existsSync(join(dir, "logs"))).toBe(false);
			err.mockRestore();
		});
	});

	describe("errorText", () => {
		it("renders an Error by its stack and anything else by String()", () => {
			const error = new Error("boom");
			expect(errorText(error)).toBe(error.stack);
			expect(errorText("plain")).toBe("plain");
			expect(errorText(42)).toBe("42");
		});
	});
});
