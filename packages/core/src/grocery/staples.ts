/**
 * Staples: ingredient lines that most kitchens already have, so the
 * "Add to list" dialog starts with them not selected. The reader can still select them.
 * Dishdown (#33): this built-in table is not the pantry. The pantry is the
 * household's own `pantry.md` (`pantry.ts`), and it covers lines on the list.
 *
 * A line is a staple when its name is one of the locale's staples (salt,
 * pepper, water, oil), or when its note holds the locale's "to taste" qualifier
 * ("q.b.", "to taste"). The parser moves those qualifiers into the note.
 */
import type { ParsedIngredient } from "../types";
import { ingredientKey } from "../parser/ingredient-clean";
import { foldForCategory } from "./category-match";

interface StapleTable {
	/** Folded names, compared whole. */
	names: ReadonlySet<string>;
	/** Folded qualifiers, matched as whole words in the folded note. */
	toTaste: readonly string[];
}

const fold = (words: readonly string[]): string[] => words.map((w) => foldForCategory(w));

const TABLES: Record<string, StapleTable> = {
	en: {
		names: new Set(
			fold([
				"salt", "sea salt", "table salt", "coarse salt",
				"pepper", "black pepper", "ground black pepper", "ground pepper", "salt and pepper",
				"water", "cold water", "hot water", "boiling water", "warm water", "lukewarm water",
				// #131: oil is a staple too.
				"oil", "olive oil", "extra virgin olive oil", "extra-virgin olive oil", "vegetable oil",
				"sunflower oil", "canola oil", "rapeseed oil",
			]),
		),
		toTaste: fold(["to taste", "as needed"]),
	},
	"pt-PT": {
		names: new Set(
			fold([
				"sal", "sal fino", "sal grosso", "sal marinho",
				"pimenta", "pimenta preta", "pimenta preta moida", "pimenta moida", "sal e pimenta",
				"agua", "agua fria", "agua quente", "agua a ferver", "agua morna",
				// #131: oil is a staple too.
				"azeite", "azeite virgem", "azeite virgem extra", "oleo", "oleo vegetal", "oleo de girassol",
			]),
		),
		toTaste: fold(["q.b.", "qb", "a gosto"]),
	},
};

function tableFor(locale: string): StapleTable {
	const table = TABLES[locale];
	if (!table) throw new Error(`No staples table for locale "${locale}". Known: ${Object.keys(TABLES).join(", ")}.`);
	return table;
}

function hasWords(folded: string, phrase: string): boolean {
	return ` ${folded} `.includes(` ${phrase} `);
}

/** True when the line is a staple in `locale`. An unknown locale throws. */
export function isStapleLine(line: ParsedIngredient, locale: string): boolean {
	const table = tableFor(locale);
	if (table.names.has(foldForCategory(line.name))) return true;
	const note = line.note === null ? "" : foldForCategory(line.note);
	return note !== "" && table.toTaste.some((q) => hasWords(note, q));
}

/**
 * The grocery keys (as `recipeContributionLines` makes them) of the staple
 * lines. A key is a staple when any of its lines is one.
 */
export function stapleKeys(lines: readonly (ParsedIngredient | null)[], locale: string): Set<string> {
	const keys = new Set<string>();
	for (const p of lines) {
		if (!p || !p.name) continue;
		if (isStapleLine(p, locale)) keys.add(ingredientKey(p.name, p.unit));
	}
	return keys;
}
