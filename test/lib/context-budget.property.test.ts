import { describe, expect, it } from "vitest";
import * as fc from "fast-check";

import { renderRules, type RuleDir, type RuleFs } from "../../extensions/rules/render.ts";
import { buildIndexBlock } from "../../extensions/notes/index-block.ts";
import type { NoteFile } from "../../extensions/notes/notes-dir.ts";
import { createRuleActivation, type ActivatableRule } from "../../extensions/rules/activation.ts";

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const fragment = fc.constantFrom(
	"a", "Z", "7", " ", "\n", "-", "·", "漢字中文", "é", "e\u0301", "𝄞", "👍🏽", "🇯🇵", "＿", "…", "```",
);
const text = fc.array(fragment, { maxLength: 40 }).map((parts) => parts.join(""));

const ruleFile = fc.record({
	name: text,
	body: text,
	always: fc.boolean(),
});

function memFs(files: Record<string, string>): RuleFs {
	return {
		listMarkdownFiles(dir: string): string[] {
			return Object.keys(files).filter((p) => p.startsWith(dir + "/") && p.endsWith(".md")).map((p) => p.slice(dir.length + 1)).sort();
		},
		readFile(path: string): string {
			if (files[path] === undefined) throw new Error(`ENOENT ${path}`);
			return files[path];
		},
	};
}

describe("context budget properties", () => {
	it("renderRules output never exceeds budgetChars (content degrades before the budget breaks)", () => {
		const dirs: RuleDir[] = [{ scope: "global", path: "/home/rules" }];
		fc.assert(
			fc.property(
				fc.array(ruleFile, { maxLength: 6, minLength: 1 }),
				fc.integer({ min: 100, max: 20_000 }),
				(rules, budget) => {
					const files: Record<string, string> = {};
					for (const [i, rule] of rules.entries()) {
						files[`/home/rules/r${i}.md`] = `---\nname: r${i}\n${rule.always ? "always: true\n" : ""}---\n${rule.body}`;
					}
					const result = renderRules({ dirs, cwd: "/proj", projectTrusted: true, budgetChars: budget, fs: memFs(files) });
					expect(result.output.length).toBeLessThanOrEqual(budget);
					expect(result.output).not.toMatch(LONE_SURROGATE);
				},
			),
			{ numRuns: 300, seed: 20270101 },
		);
	});

	it("buildIndexBlock stays within maxBytes and never emits a broken surrogate pair", () => {
		const noteArb = fc.record({ slug: text, body: fc.array(text, { maxLength: 6 }).map((p) => p.join("\n")) }).map((r) => ({
			path: `/notes/${r.slug}.md`,
			file: `${r.slug}.md`,
			slug: r.slug,
			title: r.slug,
			description: undefined,
			pinned: false,
			body: r.body,
		}) as NoteFile);
		fc.assert(
			fc.property(
				fc.array(noteArb, { minLength: 150, maxLength: 220 }),
				fc.integer({ min: 2400, max: 40_000 }),
				(notes, maxBytes) => {
					const output = buildIndexBlock("/notes", notes, [], 0, maxBytes);
					expect(Buffer.byteLength(output, "utf8")).toBeLessThanOrEqual(maxBytes + 24);
					expect(output).not.toMatch(LONE_SURROGATE);
				},
			),
			{ numRuns: 300, seed: 20270101 },
		);
	});

	it("rule activation sends whole texts within the per-turn steer budget and never re-sends a rule", () => {
		const ruleArb = fc.record({ name: text, body: fc.array(text, { maxLength: 4 }).map((p) => p.join("\n")) });
		fc.assert(
			fc.property(
				fc.array(ruleArb, { maxLength: 8 }),
				fc.integer({ min: 50, max: 8_000 }),
				(rawRules, budgetChars) => {
					const rules: ActivatableRule[] = rawRules.map((r, i) => ({ name: `${r.name}#${i}`, path: `/rules/r${i}.md`, content: r.body }));
					const sent: string[] = [];
					const activation = createRuleActivation({ send: (content) => void sent.push(content), budgetChars });
					const result = activation.activate(rules);
					const total = sent.reduce((n, s) => n + s.length, 0);
					expect(total).toBeLessThanOrEqual(budgetChars);
					expect(sent).toHaveLength(result.sent);
					expect(activation.remainingTurnBudget()).toBe(budgetChars - total);
					expect(activation.sessionActivatedCount()).toBe(result.sent);
					for (const content of sent) expect(content).not.toMatch(LONE_SURROGATE);
					const second = activation.activate(rules);
					expect(second.sent).toBe(0);
					expect(sent).toHaveLength(result.sent);
				},
			),
			{ numRuns: 300, seed: 20270101 },
		);
	});
});
