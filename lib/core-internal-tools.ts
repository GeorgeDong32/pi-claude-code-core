/** Tools whose effects are bounded to core's own state: `.pi/goals/` files,
 * session entries, or read-only paging. They never need the classifier. */
export const CORE_INTERNAL_TOOL_NAMES: ReadonlySet<string> = new Set([
	"get_goal",
	"propose_goal_draft",
	"update_goal",
	"pause_goal",
	"abort_goal",
	"apply_goal_tweak",
	"goal_question",
	"goal_questionnaire",
	"session_recall",
	"obs_recall",
	"pi_review_report",
	"TaskList",
	"loop_create",
	"loop_list",
	"loop_delete",
]);

/** Every named tool core registers, in any module (bg-shell's `bash` override
 * of the host builtin is not listed). pi's ExtensionAPI has no runtime tool
 * enumeration, so consumers that must tell core's own tools from MCP tools
 * (the mcp-gov declaration meter) share this list. */
export const CORE_DECLARED_TOOL_NAMES: ReadonlySet<string> = new Set([
	...CORE_INTERNAL_TOOL_NAMES,
	"plan_ready",
	"TaskOutput",
	"TaskStop",
]);

export const CORE_ONLY_CODEMODE_ID = "Core(codemode:core-only)";

export function canonicalCoreToolId(toolName: string): string | null {
	return CORE_INTERNAL_TOOL_NAMES.has(toolName) ? `Core(${toolName})` : null;
}

const NAMED_TOOL = /\btools\.([A-Za-z_$][\w$]*)/g;

/** Words and spellings a core-only script never needs. The pi codemode sandbox
 * evaluates the script as a sloppy-mode arrow body, so `this` and `globalThis`
 * alias its globals (`tools`, `image`, ...); discovery, the model classifiers
 * and the image generator are reached by name; a backslash in code can only
 * spell an identifier escape. */
const FORBIDDEN = [
	/\btools\b/,
	/\bthis\b/,
	/\\/,
	/\bsearchTools\b/,
	/\bdescribeTool\b/,
	/\bdescribeNamespace\b/,
	/\bALL_TOOLS\b/,
	/\bmodels\b/,
	/\bimage\b/,
	/\bglobalThis\b/,
	/\bReflect\b/,
	/\bFunction\b/,
	/\bconstructor\b/,
	/\beval\b/,
	/\bimport\b/,
	/\brequire\b/,
];

const REGEX_PRECEDING_KEYWORDS = new Set([
	"case", "delete", "do", "else", "extends", "in", "instanceof", "new", "return", "throw", "typeof", "void",
]);
// Keywords or identifiers depending on the context, so only the parser knows
// whether a `/` after one divides.
const CONTEXTUAL_KEYWORDS = new Set(["await", "of", "yield"]);
const IDENT_START = /[\p{ID_Start}$_]/u;
// Line terminators end line comments and cannot appear in strings or regex
// literals; LS and PS are allowed inside strings and templates.
const LINE_TERMINATOR = /[\n\r\u2028\u2029]/;
const IDENT_PART = /[\p{ID_Continue}$\u200C\u200D]/u;

type Token =
	| { kind: "punct"; text: string }
	| { kind: "ident"; text: string; property: boolean }
	| { kind: "value" };

/** Whether a `/` after `prev` starts a regex literal; undefined when it could
 * be either. A regex can only start where an operand is expected. */
function regexAfter(prev: Token | undefined): boolean | undefined {
	if (prev === undefined) return true;
	if (prev.kind === "ident") {
		if (CONTEXTUAL_KEYWORDS.has(prev.text)) return undefined;
		return !prev.property && REGEX_PRECEDING_KEYWORDS.has(prev.text);
	}
	if (prev.kind === "value") return false;
	if (prev.text === ")" || prev.text === "}" || prev.text === "++" || prev.text === "--") return undefined;
	return prev.text !== "]";
}

/** Replaces the contents of strings, template text, regex literals and
 * comments with spaces so the scans see code only: arguments carry prose (an
 * objective that says "this" or "import") and string escapes, which are not
 * tool reachability. Follows the JS lexical rules pi evaluates the script
 * with, and returns undefined — treated as not core-only — wherever it cannot
 * lex with confidence: an unterminated literal or comment, or a `/` that
 * could be either a regex or a division: after `)`, `++`, `--` or a
 * contextual keyword. A `/` that opens a line is still a division for the JS
 * parser after an operand, because automatic semicolon insertion only runs
 * once a token is rejected and a division never is. */
function maskLiterals(code: string): string | undefined {
	const out = code.split("");
	const frames: Array<{ template: boolean; braces: number }> = [{ template: false, braces: 0 }];
	let prev: Token | undefined;
	const blank = (from: number, to: number) => {
		for (let k = from; k < Math.min(to, out.length); k += 1) out[k] = " ";
	};
	const lineEnd = (from: number) => {
		let j = from;
		while (j < code.length && !LINE_TERMINATOR.test(code[j]!)) j += 1;
		return j;
	};
	const onlyWhitespaceSinceLineStart = (at: number) => {
		for (let j = at - 1; j >= 0; j -= 1) {
			if (LINE_TERMINATOR.test(code[j]!)) return true;
			if (!/\s/.test(code[j]!)) return false;
		}
		return true;
	};
	const closing = (from: number, end: string): number | undefined => {
		for (let j = from; j < code.length; j += 1) {
			if (code[j] === "\\") j += 1;
			else if (code[j] === "\n" || code[j] === "\r") return undefined;
			else if (code.startsWith(end, j)) return j;
		}
		return undefined;
	};
	let i = 0;
	while (i < code.length) {
		const frame = frames.at(-1)!;
		const c = code[i]!;
		if (frame.template) {
			if (c === "\\") {
				blank(i, i + 2);
				i += 2;
				continue;
			} else if (c === "`") {
				frames.pop();
				prev = { kind: "value" };
			} else if (c === "$" && code[i + 1] === "{") {
				frames.push({ template: false, braces: 0 });
				prev = undefined;
				i += 2;
				continue;
			} else blank(i, i + 1);
			i += 1;
			continue;
		}
		if (c === '"' || c === "'") {
			const end = closing(i + 1, c);
			if (end === undefined) return undefined;
			blank(i + 1, end);
			prev = { kind: "value" };
			i = end + 1;
		} else if (c === "`") {
			frames.push({ template: true, braces: 0 });
			i += 1;
		} else if (c === "/" && code[i + 1] === "/") {
			const end = lineEnd(i + 2);
			blank(i, end);
			i = end;
		} else if (c === "<" && code.startsWith("<!--", i)) {
			const end = lineEnd(i + 4);
			blank(i, end);
			i = end;
		} else if (c === "-" && code.startsWith("-->", i) && onlyWhitespaceSinceLineStart(i)) {
			const end = lineEnd(i + 3);
			blank(i, end);
			i = end;
		} else if (c === "/" && code[i + 1] === "*") {
			const end = code.indexOf("*/", i + 2);
			if (end < 0) return undefined;
			blank(i, end + 2);
			i = end + 2;
		} else if (c === "/") {
			const regex = regexAfter(prev);
			if (regex === undefined) return undefined;
			if (regex) {
				let j = i + 1;
				let inClass = false;
				while (j < code.length) {
					const r = code[j]!;
					if (r === "\\") j += 2;
					else if (LINE_TERMINATOR.test(r)) return undefined;
					else if (inClass) {
						if (r === "]") inClass = false;
						j += 1;
					} else if (r === "[") {
						inClass = true;
						j += 1;
					} else if (r === "/") break;
					else j += 1;
				}
				if (j >= code.length) return undefined;
				blank(i + 1, j);
				i = j + 1;
				while (i < code.length && IDENT_PART.test(code[i]!)) i += 1;
				prev = { kind: "value" };
				continue;
			}
			prev = { kind: "punct", text: "/" };
			i += 1;
		} else if (IDENT_START.test(c)) {
			let j = i + 1;
			while (j < code.length && IDENT_PART.test(code[j]!)) j += 1;
			const property = prev?.kind === "punct" && (prev.text === "." || prev.text === "?.");
			prev = { kind: "ident", text: code.slice(i, j), property };
			i = j;
		} else if (c >= "0" && c <= "9") {
			let j = i + 1;
			while (j < code.length && /[0-9a-zA-Z_$.]/.test(code[j]!)) j += 1;
			prev = { kind: "value" };
			i = j;
		} else if (c === "{") {
			frame.braces += 1;
			prev = { kind: "punct", text: "{" };
			i += 1;
		} else if (c === "}") {
			if (frames.length > 1 && frame.braces === 0) frames.pop();
			else {
				if (frame.braces > 0) frame.braces -= 1;
				prev = { kind: "punct", text: "}" };
			}
			i += 1;
		} else if ((c === "+" || c === "-") && code[i + 1] === c) {
			prev = { kind: "punct", text: c + c };
			i += 2;
		} else if (c === "?" && code[i + 1] === ".") {
			prev = { kind: "punct", text: "?." };
			i += 2;
		} else if (!/\s/.test(c)) {
			prev = { kind: "punct", text: c };
			i += 1;
		} else i += 1;
	}
	return frames.length === 1 ? out.join("") : undefined;
}

/** True when a codemode script can only reach allowlisted tools: every
 * `tools.<name>` is allowlisted and nothing else in its code touches `tools`,
 * `this`, tool discovery, the model classifiers or the image generator, or
 * spells an identifier with escapes. String, template text, regex and comment
 * contents are not code and are ignored. */
export function isCoreOnlyCodemodeScript(
	code: unknown,
	allowed: ReadonlySet<string> = CORE_INTERNAL_TOOL_NAMES,
): boolean {
	if (typeof code !== "string" || !code.trim()) return false;
	const masked = maskLiterals(code);
	if (masked === undefined) return false;
	for (const match of masked.matchAll(NAMED_TOOL)) {
		if (!allowed.has(match[1]!)) return false;
	}
	const rest = masked.replace(NAMED_TOOL, "");
	return FORBIDDEN.every((re) => !re.test(rest));
}

export function canonicalizeCoreToolCall(toolName: string, input: Record<string, unknown>): string | null {
	if (toolName === "codemode") {
		return isCoreOnlyCodemodeScript(input?.code) ? CORE_ONLY_CODEMODE_ID : null;
	}
	return canonicalCoreToolId(toolName);
}
