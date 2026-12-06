/**
 * #185: the notes section is written with the locale's word ("## Notas" in pt-PT,
 * "## Notes" in en) and read under either word in every locale.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/settings/settings-defaults";
import { loadRecipeForEdit, sectionHeadings } from "../../src/recipe-edit/load-recipe-for-edit";
import { applySectionEdits, type SectionEdit } from "../../src/recipe-edit/apply-section-edits";
import { notesHeadingFor, notesHeadingWords } from "../../src/parser/locales";
import { parseFrontmatter } from "../../src/frontmatter";
import type { RecipeBoxSettings } from "../../src/settings/settings-types";

const pt: RecipeBoxSettings = { ...DEFAULT_SETTINGS, recipeLocale: "pt-PT", notesHeading: notesHeadingFor("pt-PT") };
const en: RecipeBoxSettings = { ...DEFAULT_SETTINGS, recipeLocale: "en", notesHeading: notesHeadingFor("en") };

const SOPA = `---
servings: 4
---
# Sopa

## Ingredients

- *2* batatas

## Instructions

1. Coza.

## Notas

Esta receita fica melhor no dia seguinte.
`;

const crlf = (s: string) => s.replace(/\n/g, "\r\n");

function load(raw: string, settings: RecipeBoxSettings) {
	return loadRecipeForEdit(raw, parseFrontmatter(raw.replace(/\r\n/g, "\n")).data, settings);
}

function notesEdit(raw: string, settings: RecipeBoxSettings, notesText: string): SectionEdit {
	const r = load(raw, settings);
	return { kind: "notes", snapshot: r.notes.snapshot, style: { bullet: "-", ordered: false }, notesText };
}

function save(raw: string, settings: RecipeBoxSettings, notesText: string): string {
	const result = applySectionEdits(raw, [notesEdit(raw, settings, notesText)], sectionHeadings(settings));
	if (result.kind !== "ok") throw new Error("conflict");
	return result.content;
}

describe("notes heading words", () => {
	it("writes Notas in pt-PT and Notes in en and an unknown locale", () => {
		expect(notesHeadingFor("pt-PT")).toBe("Notas");
		expect(notesHeadingFor("en")).toBe("Notes");
		expect(notesHeadingFor("xx")).toBe("Notes");
		expect(notesHeadingWords()).toEqual(["Notes", "Notas"]);
	});
});

describe.each([
	["LF", (s: string) => s],
	["CRLF", crlf],
])("the notes section (%s)", (_name, eol) => {
	it("loads a pt-PT note's ## Notas into the form", () => {
		const r = load(eol(SOPA), pt);
		expect(r.notes).toMatchObject({ present: true, text: "Esta receita fica melhor no dia seguinte." });
	});

	it("rewrites ## Notas in place, with no second section", () => {
		const out = save(eol(SOPA), pt, "Congela bem.");
		expect(out).toBe(eol(SOPA.replace("Esta receita fica melhor no dia seguinte.", "Congela bem.")));
	});

	it("reads ## Notas in an en install, and ## Notes in a pt-PT install", () => {
		expect(load(eol(SOPA), en).notes.text).toBe("Esta receita fica melhor no dia seguinte.");
		const english = eol(SOPA.replace("## Notas", "## Notes"));
		expect(load(english, pt).notes.text).toBe("Esta receita fica melhor no dia seguinte.");
		expect(save(english, pt, "Congela bem.")).toBe(eol(SOPA.replace("## Notas", "## Notes").replace("Esta receita fica melhor no dia seguinte.", "Congela bem.")));
	});

	it("matches the word case-insensitively", () => {
		expect(load(eol(SOPA.replace("## Notas", "## NOTAS")), pt).notes.present).toBe(true);
	});

	it("adds a missing section with the locale's word", () => {
		const bare = eol(SOPA.slice(0, SOPA.indexOf("## Notas")).trimEnd() + "\n");
		expect(load(bare, pt).notes.present).toBe(false);
		expect(save(bare, pt, "Nova nota.")).toBe(eol(SOPA.slice(0, SOPA.indexOf("## Notas")) + "## Notas\n\nNova nota.\n"));
		expect(save(bare, en, "New note.")).toContain(eol("## Notes\n\nNew note.\n"));
	});

	it("takes the first of two notes headings", () => {
		const both = eol(SOPA.replace("## Notas", "## Notes\n\nPrimeira.\n\n## Notas"));
		const r = load(both, pt);
		expect(r.notes.text).toBe("Primeira.");
	});
});
