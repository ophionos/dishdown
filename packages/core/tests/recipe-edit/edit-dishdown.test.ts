/**
 * The editor's Dishdown changes against the plugin (DESIGN.md §11 step 6c):
 * RecipeMD sections, per-line endings, fence awareness, and frontmatter
 * written through setFrontmatterKeys.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/settings/settings-defaults";
import { loadRecipeForEdit, sectionHeadings } from "../../src/recipe-edit/load-recipe-for-edit";
import { applySectionEdits, type SectionEdit } from "../../src/recipe-edit/apply-section-edits";
import { fieldEditKeyChanges } from "../../src/recipe-edit/apply-frontmatter-edits";
import { setFrontmatterKeys } from "../../src/note-write/frontmatter-write";
import { parseFrontmatter } from "../../src/frontmatter";
import type { ImportedGroup } from "../../src/importer/recipe-extract-types";

const s = { ...DEFAULT_SETTINGS, recipeLocale: "pt-PT" };
const H = sectionHeadings(s);

const RMD = `---
tags:
  - Food
---
# Bacalhau

---

- *500gr* bacalhau
- *1* cebola

### Molho

- azeite q.b.

---

1. Corte a cebola.
2. Junte o bacalhau.

## Notes

Serve quente.
`;

function load(raw: string) {
	return loadRecipeForEdit(raw, parseFrontmatter(raw.replace(/\r\n/g, "\n")).data, s);
}

function listEdit(raw: string, kind: "ingredients" | "steps", groups?: ImportedGroup[]): SectionEdit {
	const r = load(raw);
	const sec = r[kind];
	return { kind, snapshot: sec.snapshot, style: sec.style, groups: groups ?? sec.groups };
}

function ok(result: ReturnType<typeof applySectionEdits>): string {
	if (result.kind !== "ok") throw new Error("conflict");
	return result.content;
}

describe("RecipeMD sections", () => {
	it("loads the block and the method as groups", () => {
		const r = load(RMD);
		expect(r.format).toBe("recipemd");
		expect(r.ingredients.groups).toEqual([
			{ name: null, items: ["*500gr* bacalhau", "*1* cebola"] },
			{ name: "Molho", items: ["azeite q.b."], headingLevel: 3 },
		]);
		expect(r.steps.groups).toEqual([{ name: null, items: ["Corte a cebola.", "Junte o bacalhau."] }]);
		expect(r.steps.style.ordered).toBe(true);
		expect(r.notes.text).toBe("Serve quente.");
	});

	it("saves unchanged sections byte for byte, LF and CRLF", () => {
		for (const raw of [RMD, RMD.replace(/\n/g, "\r\n")]) {
			const out = ok(applySectionEdits(raw, [listEdit(raw, "ingredients"), listEdit(raw, "steps")], H));
			expect(out).toBe(raw);
		}
	});

	it("edits one ingredient and keeps the breaks", () => {
		const groups = load(RMD).ingredients.groups.map((g) => ({ ...g, items: [...g.items] }));
		groups[0]!.items[1] = "*2* cebolas";
		const out = ok(applySectionEdits(RMD, [listEdit(RMD, "ingredients", groups)], H));
		expect(out).toBe(RMD.replace("*1* cebola", "*2* cebolas"));
	});

	it("renumbers the method and stops at the notes heading", () => {
		const out = ok(applySectionEdits(RMD, [listEdit(RMD, "steps", [{ name: null, items: ["Junte.", "Corte.", "Sirva."] }])], H));
		expect(out).toContain("---\n\n1. Junte.\n2. Corte.\n3. Sirva.\n\n## Notes\n\nServe quente.\n");
	});

	it("never lets a list touch the closing break", () => {
		const tight = "# T\n---\n- a\n---\n1. Do\n";
		const edit = listEdit(tight, "ingredients", [{ name: null, items: ["b"] }]);
		expect(ok(applySectionEdits(tight, [edit], H))).toBe("# T\n---\n\n- b\n\n---\n1. Do\n");
	});

	it("adds a method after a new closing break to an ingredients-only note", () => {
		const raw = "# T\n\n---\n\n- a\n- b\n";
		const r = load(raw);
		expect(r.steps.status).toBe("missing");
		const out = ok(applySectionEdits(raw, [{ kind: "steps", snapshot: null, style: r.steps.style, groups: [{ name: null, items: ["Mix."] }] }], H));
		expect(out).toBe("# T\n\n---\n\n- a\n- b\n\n---\n\n1. Mix.\n");
		expect(load(out).steps.groups).toEqual([{ name: null, items: ["Mix."] }]);
	});

	it("adds notes after the method", () => {
		const raw = "# T\n\n---\n\n- a\n\n---\n\n1. Do\n";
		const out = ok(applySectionEdits(raw, [{ kind: "notes", snapshot: null, style: load(raw).steps.style, notesText: "Hi" }], H));
		expect(out).toBe(`${raw}\n## ${H.notes}\n\nHi\n`);
	});

	it("marks a method with prose as ineligible and refuses an edit of it", () => {
		const raw = "# T\n\n---\n\n- a\n\n---\n\nMix it all.\n";
		const r = load(raw);
		expect(r.steps.status).toBe("ineligible");
		const forged: SectionEdit = { kind: "steps", snapshot: r.steps.snapshot, style: r.steps.style, groups: [{ name: null, items: ["x"] }] };
		expect(applySectionEdits(raw, [forged], H).kind).toBe("conflict");
	});

	it("conflicts when a break moved since load", () => {
		const edit = listEdit(RMD, "ingredients");
		const moved = RMD.replace("- *1* cebola\n\n### Molho", "- *1* cebola\n\n---\n\n### Molho");
		expect(applySectionEdits(moved, [edit], H).kind).toBe("conflict");
	});
});

describe("line endings", () => {
	it("keeps each untouched line's ending in a mixed file", () => {
		const mixed = "# T\r\n\r\n---\r\n\r\n- a\r\n\r\n---\r\n\r\n1. Do\n2. Again\n";
		const groups = [{ name: null, items: ["b"] }];
		const out = ok(applySectionEdits(mixed, [listEdit(mixed, "ingredients", groups)], H));
		// The new lines take the dominant CRLF; the method keeps its LF lines.
		expect(out).toBe("# T\r\n\r\n---\r\n\r\n- b\r\n\r\n---\r\n\r\n1. Do\n2. Again\n");
	});

	it("keeps a file without a final newline", () => {
		const raw = "## Ingredients\r\n\r\n- a\r\n\r\n## Instructions\r\n\r\n1. Do";
		const out = ok(applySectionEdits(raw, [listEdit(raw, "ingredients", [{ name: null, items: ["b"] }])], H));
		expect(out).toBe("## Ingredients\r\n\r\n- b\r\n\r\n## Instructions\r\n\r\n1. Do");
	});
});

describe("code fences", () => {
	it("does not end the method at a heading inside a fence (ineligible, left alone)", () => {
		const raw = "## Ingredients\n\n- a\n\n## Instructions\n\n1. Do\n\n```\n## Notes\n```\n\n## Notes\n\nReal.\n";
		const r = load(raw);
		expect(r.notes.text).toBe("Real.");
		expect(r.steps.status).toBe("ineligible");
		const out = ok(applySectionEdits(raw, [{ kind: "notes", snapshot: r.notes.snapshot, style: r.steps.style, notesText: "New." }], H));
		expect(out).toBe(raw.replace("Real.", "New."));
	});

	it("marks a section unsafe when the fence-blind reader would find a fenced heading first", () => {
		const raw = "```\n## Ingredients\n```\n\n## Ingredients\n\n- a\n";
		expect(load(raw).ingredients.status).toBe("ineligible");
	});

	it("does not take a break inside a fence as the RecipeMD boundary", () => {
		const raw = "# T\n\n---\n\n- a\n\n---\n\n1. Do\n\n```\n---\n```\n";
		const r = load(raw);
		expect(r.ingredients.status).toBe("eligible");
		expect(r.steps.status).toBe("ineligible");
	});
});

describe("frontmatter key changes", () => {
	const NOTE = "---\ntype: \nservings: \"4\"\nprep: 15\ncreated: 2026-11-01 19:30\n---\n# T\n";

	it("changes only the edited keys and drops the alias", () => {
		const fm = parseFrontmatter(NOTE).data;
		const changes = fieldEditKeyChanges(fm, s, { prepTime: "20" });
		expect(changes).toEqual({ prep: undefined, prepTime: 20 });
		const out = setFrontmatterKeys(NOTE, changes);
		expect(out).toBe("---\ntype: \nservings: \"4\"\ncreated: 2026-11-01 19:30\nprepTime: 20\n---\n# T\n");
	});

	it("gives no changes when the values are the same", () => {
		const fm = parseFrontmatter(NOTE).data;
		expect(fieldEditKeyChanges(fm, s, { servings: "4", nutrition: { caloriesProperty: "" } })).toEqual({ servings: 4 });
	});

	it("flattens a nested nutrition block", () => {
		const raw = "---\nnutrition:\n  calories: 300\n  protein: 20\n---\n";
		const changes = fieldEditKeyChanges(parseFrontmatter(raw).data, s, { nutrition: { caloriesProperty: "350", proteinProperty: "20" } });
		expect(changes).toEqual({ nutrition: undefined, calories: 350, protein: 20 });
	});
});

describe("list types", () => {
	it("makes a method of numbered steps then bulleted tips ineligible", () => {
		expect(load("# T\n\n---\n\n- a\n\n---\n\n1. Do\n2. Bake\n- tip\n").steps.status).toBe("ineligible");
	});

	it("keeps the blank lines after a heading on an unchanged save", () => {
		const raw = "## Ingredients\n- a\n\n## Notes\n- tip\n\n## Cook History\n";
		const r = load(raw);
		const edits: SectionEdit[] = [
			listEdit(raw, "ingredients"),
			{ kind: "notes", snapshot: r.notes.snapshot, style: r.steps.style, notesText: r.notes.text },
		];
		expect(ok(applySectionEdits(raw, edits, H))).toBe(raw);
	});
});
