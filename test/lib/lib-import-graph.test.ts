import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const libDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../lib");

const platformLayer = new Set([
	"agent-dir.ts",
	"agent-paths.ts",
	"fs-retry.ts",
	"win32-process.ts",
	"pi-compat.ts",
	"diag.ts",
	"overlay.ts",
	"session-branch.ts",
	"subagent.ts",
	"path-compare.ts",
]);
const contractLayer = new Set([
	"context-budget.ts",
	"core-economy.ts",
	"core-internal-tools.ts",
	"effort-owner.ts",
	"mcp-shape.ts",
	"rule-text.ts",
	"settings.ts",
	"compaction-seam.ts",
]);

type Edge = { from: string; to: string };

function libImports(): Edge[] {
	const edges: Edge[] = [];
	for (const name of readdirSync(libDir)) {
		if (!name.endsWith(".ts") || name.endsWith(".test.ts")) continue;
		const source = readFileSync(resolve(libDir, name), "utf8");
		for (const match of source.matchAll(/^import\s+[^"]*?\s+from\s+"(\.\.?\/[^"]+)"/gm)) {
			const target = resolve(libDir, match[1]!.replace(/\.js$/, ".ts"));
			if (dirname(target) === libDir) edges.push({ from: name, to: target.slice(libDir.length + 1) });
		}
	}
	return edges;
}

function firstCycle(edges: Edge[]): string[] | null {
	const adjacency = new Map<string, string[]>();
	for (const { from, to } of edges) adjacency.set(from, [...(adjacency.get(from) ?? []), to]);
	const done = new Set<string>();
	const visit = (node: string, path: string[]): string[] | null => {
		if (path.includes(node)) return [...path.slice(path.indexOf(node)), node];
		if (done.has(node)) return null;
		for (const next of adjacency.get(node) ?? []) {
			const cycle = visit(next, [...path, node]);
			if (cycle) return cycle;
		}
		done.add(node);
		return null;
	};
	for (const node of adjacency.keys()) {
		const cycle = visit(node, []);
		if (cycle) return cycle;
	}
	return null;
}

describe("lib/ import graph", () => {
	const edges = libImports();

	it("scans the real import statements", () => {
		expect(edges).toContainEqual({ from: "settings.ts", to: "fs-retry.ts" });
		expect(edges).toContainEqual({ from: "agent-paths.ts", to: "path-compare.ts" });
	});

	it("has no import cycle", () => {
		expect(firstCycle(edges)).toBeNull();
	});

	it("keeps the platform layer below the contract layer", () => {
		const upward = edges.filter(({ from, to }) => platformLayer.has(from) && contractLayer.has(to));
		expect(upward).toEqual([]);
	});
});
