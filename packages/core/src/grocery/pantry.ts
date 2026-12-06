/**
 * Dishdown (#33): the pantry. The household keeps `pantry.md` in the data
 * folder: list items in the same shape as recipe ingredients, under optional
 * headings that do not matter for matching.
 *
 *     ## Despensa
 *     - Azeite            a staple: the list line is covered
 *     - *1 kg* arroz      an amount: subtracted when the units convert
 *
 * Units convert with the app's one conversion (units/convert.ts): mass and
 * volume, metric and US, and between the two with the food's density (the
 * household's gram weights first, then the built-in table).
 *
 * The list stays derived: `applyPantry` marks the items when the list is
 * read, and nothing is stored on the list. The writers change only the one
 * line they add or remove, keep the note's line endings, and refuse to touch a
 * line inside a code fence (docs/architecture.md "Writes to notes").
 */
import type { GroceryItem, PantryMatch, ParsedIngredient } from "../types";
import { markFencedLines } from "../parser/code-fence";
import { ingredientKey } from "../parser/ingredient-clean";
import { parseIngredientLine, type IngredientParserOptions } from "../parser/ingredient-parse";
import { roundQuantity } from "./grocery-list";
import { convertQuantity } from "../units/convert";
import { densityOf, type DensityOverride } from "../units/densities";

/** One list item of pantry.md. */
export interface PantryLine {
	/** 0-based line number in the note. */
	index: number;
	/** The line as written, without its line break. */
	text: string;
	parsed: ParsedIngredient;
}

export class PantryWriteError extends Error {
	constructor(
		readonly code: "conflict" | "fenced" | "invalid",
		message: string,
	) {
		super(message);
		this.name = "PantryWriteError";
	}
}

const LIST_ITEM_RE = /^\s*(?:[-*+]|\d+[.)])\s+\S/;

/** The lines with their line breaks; the last one may have none. */
function splitKeepingBreaks(text: string): string[] {
	return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function withoutBreak(line: string): string {
	return line.replace(/\r?\n$/, "");
}

/** Index of the first line after a frontmatter block, or 0. */
function bodyStart(lines: readonly string[]): number {
	if (lines[0]?.trim() !== "---") return 0;
	for (let i = 1; i < lines.length; i++) if (lines[i]!.trim() === "---") return i + 1;
	return 0;
}

export function parsePantry(text: string, options: IngredientParserOptions): PantryLine[] {
	const lines = splitKeepingBreaks(text).map(withoutBreak);
	const fenced = markFencedLines(lines);
	const out: PantryLine[] = [];
	for (let i = bodyStart(lines); i < lines.length; i++) {
		const line = lines[i]!;
		if (fenced[i] || !LIST_ITEM_RE.test(line)) continue;
		const parsed = parseIngredientLine(line, options);
		if (parsed?.name) out.push({ index: i, text: line, parsed });
	}
	return out;
}

/** The name part of a grocery key: "azeite|c. sopa" → "azeite". */
export function nameOfKey(key: string): string {
	const bar = key.lastIndexOf("|");
	return bar < 0 ? key : key.slice(0, bar);
}

/**
 * The items with `pantry` set where pantry.md has them. Items the pantry does
 * not have are returned as they are; the input items are never changed.
 */
export function applyPantry(
	items: readonly GroceryItem[],
	pantry: readonly PantryLine[],
	buyAnyway: ReadonlySet<string>,
	/** The household's gram weights (mapping.json); only unit "ml" counts here. */
	overrides: readonly DensityOverride[],
): GroceryItem[] {
	const byName = new Map<string, PantryLine[]>();
	for (const line of pantry) {
		const name = nameOfKey(ingredientKey(line.parsed.name, ""));
		byName.set(name, [...(byName.get(name) ?? []), line]);
	}
	return items.map((item) => {
		const matches = byName.get(nameOfKey(item.key));
		if (!matches) return item;
		return { ...item, pantry: { ...cover(item, matches, overrides), buyAnyway: buyAnyway.has(item.key), lines: matches.map((m) => m.index) } };
	});
}

function cover(item: GroceryItem, matches: readonly PantryLine[], overrides: readonly DensityOverride[]): Pick<PantryMatch, "state" | "toBuy" | "unitWarning"> {
	const covered = { state: "covered", toBuy: null, unitWarning: false } as const;
	if (item.quantity === null || matches.some((m) => m.parsed.quantity === null)) return covered;
	const density = densityOf(nameOfKey(item.key), overrides);
	let have = 0;
	let converted = false;
	let unconverted = false;
	for (const m of matches) {
		const q = convertQuantity(m.parsed.quantity!, m.parsed.unit, item.unit, density);
		if (q === null) unconverted = true;
		else {
			have += q;
			converted = true;
		}
	}
	if (!converted) return { ...covered, unitWarning: true };
	const toBuy = roundQuantity(item.quantity - have);
	return toBuy <= 0 ? covered : { state: "partial", toBuy, unitWarning: unconverted };
}

/**
 * Adds `- <name>` (a staple, no amount) at the end of the note. An empty note
 * becomes `# <title>`, a blank line and the item.
 */
export function appendPantryLine(text: string, name: string, title: string): string {
	const item = name.trim();
	if (!item || /[\r\n]/.test(item)) throw new PantryWriteError("invalid", "A pantry item is one line of text.");
	if (text === "") return `# ${title}\n\n- ${item}\n`;
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const lines = splitKeepingBreaks(text).map(withoutBreak);
	const line = `- ${item}`;
	if (markFencedLines([...lines, line]).at(-1)) {
		throw new PantryWriteError("fenced", "pantry.md ends inside a code block.");
	}
	return `${text}${text.endsWith("\n") ? "" : eol}${line}${eol}`;
}

/**
 * Removes line `index` with its line break. `expected` is the line as it was
 * read: a different line there is a conflict, so a note changed in another
 * editor is never cut in the wrong place.
 */
export function removePantryLine(text: string, index: number, expected: string): string {
	const parts = splitKeepingBreaks(text);
	const lines = parts.map(withoutBreak);
	if (lines[index] !== expected) throw new PantryWriteError("conflict", "pantry.md changed since it was read.");
	if (markFencedLines(lines)[index]) throw new PantryWriteError("fenced", "That line is inside a code block.");
	return parts.filter((_, i) => i !== index).join("");
}

/**
 * The index of the line whose text is `expected` (#136), nearest to `index`:
 * line `index` itself first, then outwards, the earlier line on a tie. Lines
 * inside a code block and the frontmatter never match. -1 when no line has
 * that text. A queued change finds its line again after an outside editor
 * moved it, and never touches a line whose text changed.
 */
export function findPantryLine(text: string, index: number, expected: string): number {
	const lines = splitKeepingBreaks(text).map(withoutBreak);
	const fenced = markFencedLines(lines);
	const start = bodyStart(lines);
	const ok = (i: number): boolean => i >= start && i < lines.length && !fenced[i] && lines[i] === expected;
	for (let d = 0; d < lines.length + Math.abs(index); d++) {
		if (ok(index - d)) return index - d;
		if (d > 0 && ok(index + d)) return index + d;
	}
	return -1;
}

/**
 * Removes the line with the text `expected` (#136): line `index` when it still
 * has that text, else the nearest line that has it (`findPantryLine`). A
 * conflict when no line has it any more: the line changed or is gone, so
 * nothing is removed.
 */
export function removePantryLineByText(text: string, index: number, expected: string): string {
	const lines = splitKeepingBreaks(text).map(withoutBreak);
	if (lines[index] === expected && markFencedLines(lines)[index]) throw new PantryWriteError("fenced", "That line is inside a code block.");
	const at = findPantryLine(text, index, expected);
	if (at === -1) throw new PantryWriteError("conflict", "pantry.md changed since it was read.");
	return removePantryLine(text, at, expected);
}
