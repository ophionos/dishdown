/**
 * Dishdown (#137): the household's aisle overrides, `aisles.md` in the data
 * folder. Each aisle is a heading of level 2 or deeper, and its list items
 * are the items that go to it:
 *
 *     # Corredores
 *
 *     ## Peixaria
 *     - bacalhau
 *
 * An item matches an override by its whole name (`sameItemName`: case,
 * accents and regular plurals folded), so "Cebolas" and "cebola" share one.
 * When a name is under two headings, the first one wins.
 *
 * The note is the store. `setItemAisle` follows docs/architecture.md "Writes
 * to notes": it removes the item's lines and adds one line (and the heading
 * when it is new) with the pantry's line edits, so every other byte and the
 * line endings stay, and a line inside a code block is never touched.
 */
import { ingredientKey } from "../parser/ingredient-clean";
import type { IngredientParserOptions } from "../parser/ingredient-parse";
import { dictionaryCategory, foldForCategory, sameItemName } from "./category-match";
import { nameOfKey, parsePantry, removePantryLine } from "./pantry";
import { addPantryGroup, insertPantryItem, pantryGroups, type PantryLineRef } from "./pantry-edit";

export interface AisleOverride {
	/** The heading text: the aisle's name as the list shows it. */
	aisle: string;
	/** The item's name, normalised as a grocery key's name (lower case). */
	name: string;
	/** The list line, as read. */
	line: PantryLineRef;
}

export interface AislesNote {
	/** Every override, in note order. */
	overrides: AisleOverride[];
	/** The aisle headings, in note order, each once (the first spelling of a folded name). */
	aisles: string[];
}

/** Reads `aisles.md`. Items before the first aisle heading, or under a level 1 heading, are ignored. */
export function parseAisles(text: string, options: IngredientParserOptions): AislesNote {
	const names = new Map(parsePantry(text, options).map((l) => [l.index, nameOfKey(ingredientKey(l.parsed.name, ""))]));
	const overrides: AisleOverride[] = [];
	const aisles: string[] = [];
	const seen = new Set<string>();
	for (const group of pantryGroups(text, options)) {
		if (!group.heading) continue;
		const aisle = group.heading.title.trim();
		const folded = foldForCategory(aisle);
		if (!folded) continue;
		if (!seen.has(folded)) {
			seen.add(folded);
			aisles.push(aisle);
		}
		for (const item of group.items) {
			const name = names.get(item.index);
			if (name) overrides.push({ aisle, name, line: { index: item.index, text: item.text } });
		}
	}
	return { overrides, aisles };
}

/** The aisle the household chose for an item name (a grocery key's name part), or null. */
export function aisleOverrideFor(name: string, overrides: readonly AisleOverride[]): string | null {
	return overrides.find((o) => sameItemName(o.name, name))?.aisle ?? null;
}

/**
 * Moves an item to `aisle` in `aisles.md`: removes every line of that name,
 * then adds `- <display>` under the aisle's heading (the heading is added at
 * the end when no heading has that name, ignoring case and accents). When
 * `aisle` is the item's dictionary aisle, the lines are only removed, so the
 * note holds only real overrides. An empty note gets `# <title>` first.
 * Answers the text unchanged when nothing changes.
 */
export function setItemAisle(
	text: string,
	item: { name: string; display: string },
	aisle: string,
	locale: string,
	title: string,
	options: IngredientParserOptions,
): string {
	const target = aisle.trim();
	const current = parseAisles(text, options);
	const mine = current.overrides.filter((o) => sameItemName(o.name, item.name));
	const isDefault = foldForCategory(dictionaryCategory(item.name, locale)) === foldForCategory(target);
	// Already there, and only there: nothing to write.
	if (!isDefault && mine.length === 1 && foldForCategory(mine[0]!.aisle) === foldForCategory(target)) return text;
	if (isDefault && mine.length === 0) return text;

	let out = text;
	// From the bottom up, so the indexes above stay right.
	for (const o of [...mine].sort((a, b) => b.line.index - a.line.index)) out = removePantryLine(out, o.line.index, o.line.text);
	if (isDefault) return out;

	const headingOf = (t: string): PantryLineRef | null => {
		for (const g of pantryGroups(t, options)) {
			if (g.heading && foldForCategory(g.heading.title) === foldForCategory(target)) return { index: g.heading.index, text: g.heading.text };
		}
		return null;
	};
	let heading = headingOf(out);
	if (!heading) {
		out = addPantryGroup(out, target, title);
		heading = headingOf(out);
	}
	return insertPantryItem(out, heading, item.display, title);
}
