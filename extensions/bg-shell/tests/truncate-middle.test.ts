import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import * as fc from "fast-check";

import { maxChars, readOutputFile, truncateMiddle } from "../truncate-middle.ts";

const lines = (count: number) =>
	Array.from({ length: count }, (_, i) => `row ${i + 1}\n`).join("");

describe("truncateMiddle", () => {
	it("returns the text as-is when it fits the budget", () => {
		assert.deepEqual(truncateMiddle("short\noutput", 100, "/tmp/full.log"), { text: "short\noutput", truncated: false });
	});

	it("keeps a 1/3 head and a 2/3 tail, both cut at line boundaries", () => {
		const result = truncateMiddle(lines(30), 30, "/tmp/full.log");
		assert.equal(result.truncated, true);
		assert.ok(result.text.startsWith("row 1\n"), `head kept: ${JSON.stringify(result.text.slice(0, 30))}`);
		assert.ok(result.text.endsWith("row 29\nrow 30\n"), `tail kept: ${JSON.stringify(result.text.slice(-30))}`);
		assert.ok(!result.text.includes("row 2\n"), "the middle is gone");
	});

	it("states the omitted chars, the omitted line range and how to read the full output", () => {
		const result = truncateMiddle(lines(30), 30, "/tmp/full.log");
		assert.match(
			result.text,
			/\[\.\.\. 181 chars omitted \(lines 2-28 of 30\)\. Full output \(30 lines\): \/tmp\/full\.log\. Use grep -n PATTERN \/tmp\/full\.log or sed -n 'START,ENDp' \/tmp\/full\.log\.\]\nrow 29\n/,
		);
	});

	it("cuts an over-long single line by chars and claims no line range", () => {
		const result = truncateMiddle("a".repeat(100), 30, "/tmp/full.log");
		assert.ok(result.text.startsWith("a".repeat(10) + "\n"), `head kept: ${JSON.stringify(result.text.slice(0, 30))}`);
		assert.ok(result.text.endsWith("\n" + "a".repeat(20)), `tail kept: ${JSON.stringify(result.text.slice(-30))}`);
		assert.match(result.text, /\[\.\.\. 70 chars omitted\. Full output \(1 lines\): \/tmp\/full\.log\./);
		assert.doesNotMatch(result.text, /lines \d+-\d+ of/);
	});

	it("falls back to a char cut when the only head newline is far inside the budget", () => {
		const result = truncateMiddle("a\n" + "b".repeat(100), 30, "/tmp/full.log");
		assert.ok(result.text.startsWith("a\n" + "b".repeat(8)), `head kept 10 chars: ${JSON.stringify(result.text.slice(0, 40))}`);
	});

	it("falls back to a char cut when the only tail newline is far inside the budget", () => {
		const result = truncateMiddle("a".repeat(100) + "\nb", 30, "/tmp/full.log");
		assert.ok(result.text.endsWith("a".repeat(18) + "\nb"), `tail kept 20 chars: ${JSON.stringify(result.text.slice(-40))}`);
	});

	it("never splits a UTF-16 surrogate pair at the head cut", () => {
		const text = "x".repeat(9) + "🙂" + "y".repeat(29);
		const result = truncateMiddle(text, 30, "/tmp/full.log");
		assert.ok(result.text.startsWith("x".repeat(9) + "\n"), `head backed off the pair: ${JSON.stringify(result.text.slice(0, 20))}`);
	});

	it("never splits a UTF-16 surrogate pair at the tail cut", () => {
		const text = "y".repeat(18) + "🙂" + "x".repeat(19);
		const result = truncateMiddle(text, 30, "/tmp/full.log");
		assert.ok(result.text.endsWith("\n" + "x".repeat(19)), `tail backed off the pair: ${JSON.stringify(result.text.slice(-20))}`);
	});

	it("renders an omitted-bytes marker without line numbers when the bytes were windowed", () => {
		const result = truncateMiddle("a".repeat(100), 30, "/tmp/huge.log", 14_500_000);
		assert.match(
			result.text,
			/\[\.\.\. ~13\.8 MB omitted\. Full output: \/tmp\/huge\.log\. Use grep -n PATTERN \/tmp\/huge\.log or sed -n 'START,ENDp' \/tmp\/huge\.log\.\]/,
		);
		assert.doesNotMatch(result.text, /lines/);
	});

	it("omits path hints instead of printing 'undefined' when fullPath is omitted", () => {
		const mid = truncateMiddle(lines(30), 30);
		assert.doesNotMatch(mid.text, /undefined/);
		assert.match(mid.text, /\[\.\.\. 181 chars omitted \(lines 2-28 of 30\)\]/);
		const huge = truncateMiddle("a".repeat(100), 30, undefined, 14_500_000);
		assert.doesNotMatch(huge.text, /undefined/);
		assert.match(huge.text, /\[\.\.\. ~13\.8 MB omitted\]/);
	});

	it("any fitting output comes back whole; any over-budget output keeps both ends, the path, and no split pairs", () => {
		const pieces = ["row 1\n", "row 22\n", "\n", "a".repeat(25), "b".repeat(25), "🙂🙂", "日", "\t"];
		const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
		fc.assert(
			fc.property(
				fc.array(fc.constantFrom(...pieces), { minLength: 1, maxLength: 40 }),
				fc.integer({ min: 16, max: 400 }),
				fc.constantFrom(undefined, 3_500_000),
				(parts, limit, omittedBytes) => {
					const text = parts.join("");
					const result = truncateMiddle(text, limit, "/tmp/full.log", omittedBytes);
					if (text.length <= limit) {
						assert.deepEqual(result, { text, truncated: false });
						return;
					}
					assert.equal(result.truncated, true);
					assert.ok(result.text.startsWith(text[0]), "the head is kept");
					assert.ok(result.text.endsWith(text.at(-1) as string), "the tail is kept");
					assert.ok(result.text.includes("/tmp/full.log"), "the full-output path is named");
					assert.ok(!loneSurrogate.test(result.text), `a surrogate pair was split: ${JSON.stringify(result.text)}`);
					assert.ok(omittedBytes === undefined || result.text.includes("MB omitted"), "windowed bytes get the byte marker");
				},
			),
		);
	});
});

describe("maxChars", () => {
	it("defaults to 16000 and ignores non-positive or non-numeric overrides", () => {
		for (const value of [undefined, "0", "-5", "abc", "Infinity"]) {
			if (value === undefined) delete process.env.CC_CORE_BASH_MAX_CHARS;
			else process.env.CC_CORE_BASH_MAX_CHARS = value;
			assert.equal(maxChars(), 16_000, `CC_CORE_BASH_MAX_CHARS=${String(value)}`);
		}
		delete process.env.CC_CORE_BASH_MAX_CHARS;
		process.env.CC_CORE_BASH_MAX_CHARS = "4000";
		assert.equal(maxChars(), 4000);
		delete process.env.CC_CORE_BASH_MAX_CHARS;
	});
});

describe("readOutputFile", () => {
	const dir = mkdtempSync(join(tmpdir(), "trunc-middle-head-tail-"));
	after(() => rmSync(dir, { recursive: true, force: true }));

	it("reads a normal file whole, with no omitted bytes", async () => {
		const path = join(dir, "small.log");
		writeFileSync(path, "whole\nfile\n");
		assert.deepEqual(await readOutputFile(path), { text: "whole\nfile\n" });
	});

	it("reads only 256 KiB head and tail windows of a huge file, whole characters only", async () => {
		const path = join(dir, "huge.log");
		writeFileSync(path, Buffer.concat([Buffer.from("日".repeat(100_000)), Buffer.alloc(10 * 1024 * 1024, 0x61), Buffer.from("日".repeat(200))]));
		const raw = await readOutputFile(path);
		assert.equal(raw.omittedBytes, 10_262_072);
		assert.ok(raw.text.length < 600_000, `windows only: ${String(raw.text.length)}`);
		assert.ok(raw.text.startsWith("日".repeat(1000)), "the head window decodes whole characters");
		assert.ok(raw.text.endsWith("日".repeat(200)), "the tail window decodes whole characters");
		assert.ok(!raw.text.includes("\uFFFD"), "no replacement characters at the window edges");
	});
});
