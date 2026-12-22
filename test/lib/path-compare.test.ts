import { describe, expect, it } from "vitest";
import { isInsideDir, normalizePathForCompare } from "../../lib/path-compare.ts";

describe("isInsideDir", () => {
	it("posix stays separator- and case-sensitive", () => {
		expect(isInsideDir("/a/b/c", "/a/b", "darwin")).toBe(true);
		expect(isInsideDir("/a/b", "/a/b", "linux")).toBe(true);
		expect(isInsideDir("/a/bc", "/a/b", "linux")).toBe(false);
		expect(isInsideDir("/A/B", "/a/b", "darwin")).toBe(false);
	});

	it("win32 folds case and accepts either separator", () => {
		expect(isInsideDir("c:\\users\\alice\\.pi\\agent\\rules\\foo.md", "C:\\Users\\Alice\\.pi\\agent\\rules", "win32")).toBe(true);
		expect(isInsideDir("C:/Users/Alice/.pi/agent/rules/foo.md", "C:\\Users\\Alice\\.pi\\agent\\rules", "win32")).toBe(true);
		expect(isInsideDir("c:\\users\\alice\\.pi\\agent\\rules", "C:\\Users\\Alice\\.pi\\agent\\rules", "win32")).toBe(true);
		expect(isInsideDir("c:\\users\\alice\\.pi\\agent\\rules-other\\foo.md", "C:\\Users\\Alice\\.pi\\agent\\rules", "win32")).toBe(false);
		expect(isInsideDir("d:\\users\\alice\\.pi\\agent\\rules\\foo.md", "C:\\Users\\Alice\\.pi\\agent\\rules", "win32")).toBe(false);
	});

	it("roots: a drive root contains everything on that drive and nothing else; posix root contains all", () => {
		expect(isInsideDir("C:\\Users", "C:\\", "win32")).toBe(true);
		expect(isInsideDir("C:\\", "C:\\", "win32")).toBe(true);
		expect(isInsideDir("D:\\x", "C:\\", "win32")).toBe(false);
		expect(isInsideDir("C:drive-relative", "C:\\", "win32")).toBe(false);
		expect(isInsideDir("/tmp/x", "/", "linux")).toBe(true);
	});

	it("a dir given with a trailing separator is the same dir", () => {
		expect(isInsideDir("/a/b/c", "/a/b/", "linux")).toBe(true);
		expect(isInsideDir("/a/b", "/a/b/", "linux")).toBe(true);
		expect(isInsideDir("c:\\b\\c", "C:\\b\\", "win32")).toBe(true);
	});
});

describe("normalizePathForCompare", () => {
	it("only folds case on win32 and always uses forward slashes", () => {
		expect(normalizePathForCompare("C:\\Users\\Alice", "win32")).toBe("c:/users/alice");
		expect(normalizePathForCompare("/Users/Alice", "darwin")).toBe("/Users/Alice");
	});
});
