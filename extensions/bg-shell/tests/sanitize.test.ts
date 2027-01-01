import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { gunzipSync } from "node:zlib";

import * as fc from "fast-check";

import { sanitize } from "../sanitize.ts";
import {
	cleanup,
	type FakeProcesses,
	fakeClock,
	fakeProcesses,
	gzipped,
	logText,
	resetRegistry,
	restoreProcesses,
	session,
	start,
	text,
} from "./harness.ts";

let clock: ReturnType<typeof fakeClock>;
let procs: FakeProcesses;
beforeEach(() => {
	procs = fakeProcesses();
	clock = fakeClock();
});
afterEach(() => {
	clock.restore();
	resetRegistry();
	restoreProcesses();
});
after(cleanup);

const RAW =
	"\x1b[31mred\x1b[0m\tcol\n" +
	"\x1b[2Kcleared\x07bell\n" +
	"50%\r100%\r\n" +
	"\x1b[1A\x1b[?25lup\x00x\x0bv\x1b[K\n" +
	"\x1b]8;;http://example.com\x07link\x1b]8;;\x07\n";
const CLEAN = "red\tcol\nclearedbell\n100%\nupxv\nlink";

describe("agent-facing output is stripped", () => {
	it("TaskOutput returns the output without escape codes or control characters, and the log keeps the raw bytes", async () => {
		const s = session();
		const id = await start(s, "job");
		procs.of(id).write(RAW);
		assert.equal(text(await s.toolCall("TaskOutput", { id })), `Task ${id}: running.\n${CLEAN}`);
		assert.equal(logText(s, id), RAW);
	});

	it("TaskOutput pages on raw log bytes: the next call starts right after the stripped text it returned", async () => {
		const s = session();
		const id = await start(s, "job");
		procs.of(id).write(RAW);
		await s.toolCall("TaskOutput", { id });
		procs.of(id).write("\x1b[32mnext\x1b[0m\n");
		assert.equal(text(await s.toolCall("TaskOutput", { id })), `Task ${id}: running.\nnext`);
		procs.of(id).write("\x1b[33mnewest\x1b[0m\n");
		assert.equal(text(await s.toolCall("TaskOutput", { id, latest: true })), `Task ${id}: running.\nnewest`);
	});

	it("the completion message's tail is stripped, and the log keeps the raw bytes", async () => {
		const s = session();
		const id = await start(s, "job");
		procs.of(id).write(RAW);
		procs.of(id).exit(0);
		await clock.until(() => s.sent.length > 0);
		assert.equal(
			s.sent[0].message.content,
			`Background task ${id} finished: exited (code 0), ran 2.0s.\nCommand: job\nOutput: read it with TaskOutput (id: ${id}).`,
		);
		await clock.until(() => gzipped(s, id));
		assert.equal(
			gunzipSync(readFileSync(join(s.logDir(), `${id}.log.gz`))).toString("utf8"),
			`${RAW}\n__CC_BG_EXIT__:${procs.of(id).nonce}:0\n`,
		);
	});

	it("a foreground call's result is stripped, and its log keeps the raw bytes while it runs", async () => {
		const s = session();
		const call = s.toolCall("bash", { command: "colourful" });
		await clock.until(() => procs.all.length > 0);
		const proc = procs.all[0];
		proc.write(RAW);
		assert.equal(readFileSync(proc.logPath, "utf8"), RAW);
		proc.exit(0);
		const result = await clock.settle(call);
		assert.equal(text(result), `${CLEAN}\n`);
		assert.equal((result as { structuredContent?: { output: string } }).structuredContent?.output, `${CLEAN}\n`);
	});

	it("a foreground call that fails is stripped too, in the error result and in the thrown error", async () => {
		const s = session();
		const failing = s.toolCall("bash", { command: "colourful" });
		await clock.until(() => procs.all.length > 0);
		procs.all[0].write(RAW);
		procs.all[0].exit(2);
		const result = await clock.settle(failing);
		assert.equal(text(result), `${CLEAN}\n\n\nCommand exited with code 2`);
		assert.equal(result.isError, true);
		const abort = new AbortController();
		const aborted = s.toolCall("bash", { command: "colourful" }, abort.signal);
		await clock.until(() => procs.all.length > 1);
		procs.all[1].write(RAW);
		await clock.advance(100);
		abort.abort();
		await assert.rejects(clock.settle(aborted), { message: `${CLEAN}\n\n\nCommand aborted` });
	});
});

describe("sanitize folds carriage-return progress bars to the last frame", () => {
	it("keeps CRLF newlines", () => {
		assert.equal(sanitize("a\r\nb\r\n"), "a\nb\n");
	});

	it("keeps the last frame of a carriage-return progress line", () => {
		assert.equal(sanitize("10%\r50%\r100%\n"), "100%\n");
	});

	it("skips the trailing empty frame before the newline", () => {
		assert.equal(sanitize("10%\r50%\r\n"), "50%\n");
	});

	it("collapses a line of only carriage returns to nothing", () => {
		assert.equal(sanitize("\r\r\r"), "");
	});

	it("strips ANSI before folding, so a colored bar keeps its last frame", () => {
		assert.equal(sanitize("\x1b[32m10%\x1b[0m\r\x1b[32m100%\x1b[0m"), "100%");
	});

	it("any input comes out without carriage returns or escape sequences, newline count kept", () => {
		const ansi =
			/(?:\u001B\][\s\S]*?(?:\u0007|\u001B\u005C|\u009C)|[\u001B\u009B][[\]()#;?]*(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~])/g;
		const newlines = (value: string) => value.split("\n").length - 1;
		const pieces = [
			"a",
			"10%",
			"\t",
			"\r",
			"\n",
			"\r\n",
			"\x1b[31m",
			"\x1b[0m",
			"\x1b[2K",
			"\x9b31m",
			"\x07",
			"\x00",
			"\x1b]8;;x\x07",
		];
		fc.assert(
			fc.property(fc.array(fc.constantFrom(...pieces), { maxLength: 60 }), (parts) => {
				const input = parts.join("");
				const out = sanitize(input);
				assert.ok(!out.includes("\r"), `carriage return survived: ${JSON.stringify(input)}`);
				assert.ok(!ansi.test(out), `escape sequence survived: ${JSON.stringify(input)}`);
				assert.equal(newlines(out), newlines(input), `newline count changed: ${JSON.stringify(input)}`);
			}),
		);
	});
});
