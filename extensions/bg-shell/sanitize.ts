// Vendored from gvanderclay/pi-bg-bash v0.2.1 (MIT). Copyright (c) 2026 Gage Vander Clay.
// What the agent reads of a command's output: no ANSI escape codes and no control
// characters but newline and tab, with \r progress bars folded to their last
// frame. The strip+drop mirrors Pi's `!` pipeline (`core/bash-executor.js` in
// @earendil-works/pi-coding-agent: `sanitizeBinaryOutput(stripAnsi(text)).replace(/\r/g, "")`),
// extended here with the \r folding. Pi does not export these helpers, so this is
// an own copy of `stripAnsi` (`utils/ansi.js`, from the MIT `ansi-regex`/`strip-ansi`)
// and of `sanitizeBinaryOutput` (`utils/shell.js`), as of Pi 0.99.2.

// ansi-regex: OSC sequences (ESC ] ... up to the first ST, which is BEL, ESC \ or
// 0x9c), then CSI and related: ESC or 8-bit CSI, optional intermediates and
// parameters, a final byte.
const ST = "(?:\\u0007|\\u001B\\u005C|\\u009C)";
const OSC = `(?:\\u001B\\][\\s\\S]*?${ST})`;
const CSI = "[\\u001B\\u009B][[\\]()#;?]*(?:\\d{1,4}(?:[;:]\\d{0,4})*)?[\\dA-PR-TZcf-nq-uy=><~]";
const ANSI = new RegExp(`${OSC}|${CSI}`, "g");

function stripAnsi(value: string): string {
	if (!value.includes("\u001B") && !value.includes("\u009B")) return value;
	return value.replace(ANSI, "");
}

function sanitizeBinaryOutput(value: string): string {
	return value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFF9-\uFFFB]/g, "");
}

export function sanitize(text: string): string {
	return sanitizeBinaryOutput(stripAnsi(text))
		.split("\n")
		.map((line) => {
			if (!line.includes("\r")) return line;
			const frames = line.split("\r");
			for (let i = frames.length - 1; i >= 0; i--) if (frames[i] !== "") return frames[i];
			return "";
		})
		.join("\n");
}
