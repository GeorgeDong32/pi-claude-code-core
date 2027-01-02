import { open, readFile, stat } from "node:fs/promises";

const HUGE_FILE_BYTES = 10 * 1024 * 1024;
const WINDOW_BYTES = 256 * 1024;
const DEFAULT_MAX_CHARS = 16_000;

export type TruncatedOutput = { text: string; truncated: boolean };

/** The model-side character budget for a foreground bash result (`CC_CORE_BASH_MAX_CHARS`). */
export function maxChars(): number {
	const set = Number(process.env.CC_CORE_BASH_MAX_CHARS);
	return Number.isFinite(set) && set > 0 ? set : DEFAULT_MAX_CHARS;
}

/**
 * 1/3 head + 2/3 tail around an omission marker. Line-aligned cuts fall back to
 * char cuts that never split a UTF-16 surrogate pair; line numbers are claimed
 * only when both cuts sit on line boundaries, byte counts only for windowed
 * files whose real line numbers are unknown.
 */
export function truncateMiddle(text: string, limitChars: number, fullPath?: string, omittedBytes?: number): TruncatedOutput {
	if (text.length <= limitChars) return { text, truncated: false };
	const headBudget = Math.floor(limitChars / 3);
	const tailBudget = limitChars - headBudget;
	const head = lineAlignedHead(text, headBudget);
	const tail = lineAlignedTail(text, tailBudget);
	const marker =
		omittedBytes === undefined ? middleMarker(text, head.length, tail.length, fullPath) : hugeMarker(omittedBytes, fullPath);
	const seam = head !== "" && !head.endsWith("\n") ? "\n" : "";
	return { text: `${head}${seam}${marker}\n${tail}`, truncated: true };
}

function lineAlignedHead(text: string, budget: number): string {
	const newline = text.lastIndexOf("\n", budget);
	if (newline !== -1 && newline + 1 >= budget / 2) return text.slice(0, newline + 1);
	return sliceHeadSafe(text, budget);
}

function lineAlignedTail(text: string, budget: number): string {
	const start = text.length - budget;
	const newline = text.indexOf("\n", start);
	if (newline !== -1 && text.length - newline - 1 >= budget / 2) return text.slice(newline + 1);
	return sliceTailSafe(text, start);
}

function sliceHeadSafe(text: string, end: number): string {
	return isHighSurrogate(text.charCodeAt(end - 1)) && isLowSurrogate(text.charCodeAt(end)) ? text.slice(0, end - 1) : text.slice(0, end);
}

function sliceTailSafe(text: string, start: number): string {
	return isLowSurrogate(text.charCodeAt(start)) && isHighSurrogate(text.charCodeAt(start - 1)) ? text.slice(start + 1) : text.slice(start);
}

function isHighSurrogate(code: number): boolean {
	return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
	return code >= 0xdc00 && code <= 0xdfff;
}

function middleMarker(text: string, headLength: number, tailLength: number, fullPath?: string): string {
	const totalLines = countLines(text);
	const omittedChars = text.length - headLength - tailLength;
	const firstOmitted = newlinesBefore(text, headLength) + (headLength > 0 && text[headLength - 1] === "\n" ? 1 : 2);
	const lastOmitted = newlinesBefore(text, text.length - tailLength);
	const range = firstOmitted <= lastOmitted ? ` (lines ${firstOmitted}-${lastOmitted} of ${totalLines})` : "";
	const suffix =
		fullPath === undefined
			? ""
			: `. Full output (${totalLines} lines): ${fullPath}. Use grep -n PATTERN ${fullPath} or sed -n 'START,ENDp' ${fullPath}.`;
	return `[... ${omittedChars} chars omitted${range}${suffix}]`;
}

export function hugeMarker(omittedBytes: number, fullPath?: string): string {
	const suffix =
		fullPath === undefined
			? ""
			: `. Full output: ${fullPath}. Use grep -n PATTERN ${fullPath} or sed -n 'START,ENDp' ${fullPath}.`;
	return `[... ~${(omittedBytes / (1024 * 1024)).toFixed(1)} MB omitted${suffix}]`;
}

function countLines(text: string): number {
	if (text === "") return 0;
	return text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
}

function newlinesBefore(text: string, index: number): number {
	let count = 0;
	for (let i = text.indexOf("\n"); i !== -1 && i < index; i = text.indexOf("\n", i + 1)) count++;
	return count;
}

/** The saved full output of a truncated run: whole, or head+tail windows past 10 MiB. */
export async function readOutputFile(fullPath: string): Promise<{ text: string; omittedBytes?: number }> {
	const size = (await stat(fullPath)).size;
	if (size <= HUGE_FILE_BYTES) return { text: await readFile(fullPath, "utf8") };
	const file = await open(fullPath, "r");
	try {
		const head = Buffer.alloc(WINDOW_BYTES);
		const tail = Buffer.alloc(WINDOW_BYTES);
		const { bytesRead: headBytes } = await file.read(head, 0, WINDOW_BYTES, 0);
		const { bytesRead: tailBytes } = await file.read(tail, 0, WINDOW_BYTES, size - WINDOW_BYTES);
		const headSlice = head.subarray(0, headBytes);
		const tailSlice = tail.subarray(0, tailBytes);
		let tailStart = 0;
		while (tailStart < tailSlice.length && tailStart < 3 && (tailSlice[tailStart] & 0xc0) === 0x80) tailStart++;
		return {
			text: wholeCharacters(headSlice).toString("utf8") + tailSlice.subarray(tailStart).toString("utf8"),
			omittedBytes: Math.max(0, size - headBytes - tailBytes),
		};
	} finally {
		await file.close();
	}
}

function wholeCharacters(buffer: Buffer): Buffer {
	let end = buffer.length;
	let i = end;
	while (i > 0 && end - i < 3 && (buffer[i - 1] & 0xc0) === 0x80) i--;
	if (i > 0 && buffer[i - 1] >= 0xc0) {
		const need = buffer[i - 1] >= 0xf0 ? 4 : buffer[i - 1] >= 0xe0 ? 3 : 2;
		if (end - (i - 1) < need) end = i - 1;
	}
	return buffer.subarray(0, end);
}
