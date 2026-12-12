import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { coreAgentDir } from "./agent-dir.ts";

export type DiagLevel = "warn" | "error";
export type DiagSink = (level: DiagLevel, message: string) => void;

export const DIAG_MAX_BYTES = 2 * 1024 * 1024;
const DIAG_LOG_NAME = "pi-claude-code-core.log";

let testSink: DiagSink | null = null;
const ensuredDirs = new Set<string>();

export function defaultDiagLogPath(): string {
	return join(coreAgentDir(), "logs", DIAG_LOG_NAME);
}

/** Routes every diagnostic to `sink` instead of the log file; returns the sink
 * it replaced, so a caller can put it back. `null` restores the file. */
export function setDiagSinkForTest(sink: DiagSink | null): DiagSink | null {
	const previous = testSink;
	testSink = sink;
	return previous;
}

/** What `console` printed for a caught value: an Error's stack, else its string. */
export function errorText(error: unknown): string {
	return error instanceof Error ? (error.stack ?? error.message) : String(error);
}

export function formatDiagLine(level: DiagLevel, message: string, at: Date = new Date()): string {
	return `${at.toISOString()} [pid=${process.pid}] [${level}] ${message.replace(/\r\n|\r|\n/g, "\\n")}\n`;
}

/** Appends one line to `logPath`, rotating a file of `maxBytes` or more to
 * `<logPath>.1` first. Never throws: a log that cannot be written is dropped. */
export function writeDiagToFile(logPath: string, level: DiagLevel, message: string, maxBytes: number = DIAG_MAX_BYTES): void {
	const line = formatDiagLine(level, message);
	try {
		const dir = dirname(logPath);
		if (!ensuredDirs.has(dir)) {
			mkdirSync(dir, { recursive: true, mode: 0o700 });
			ensuredDirs.add(dir);
		}
	} catch {
	}
	try {
		if (statSync(logPath).size >= maxBytes) renameSync(logPath, `${logPath}.1`);
	} catch {
	}
	try {
		appendFileSync(logPath, line, { encoding: "utf8", mode: 0o600 });
	} catch {
	}
}

function emit(level: DiagLevel, message: string): void {
	if (testSink !== null) {
		try {
			testSink(level, message);
		} catch {
		}
		return;
	}
	writeDiagToFile(defaultDiagLogPath(), level, message);
}

/** pi has no extension logger and never redirects stderr, so a console call
 * lands on the tty, inside the fullscreen editor. Diagnostics go to the log
 * file instead and never to stdio. */
export const diag = {
	warn: (message: string): void => emit("warn", message),
	error: (message: string): void => emit("error", message),
};
