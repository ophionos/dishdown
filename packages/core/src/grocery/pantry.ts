/**
 * Dishdown (#33): the pantry. The household keeps `pantry.md` in the data
 * folder: list items in the same shape as recipe ingredients, under optional
 * headings that do not matter for matching.
 *
 *     ## Despensa
 *     - Azeite            a staple: the list line is covered
 *     - *1 kg* arroz      an amount: subtracted when the units convert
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

// Canonical units from the parser, to a base unit of their group.
const METRIC: Record<string, { group: "mass" | "volume"; factor: number }> = {
	mg: { group: "mass", factor: 0.001 },
	g: { group: "mass", factor: 1 },
	kg: { group: "mass", factor: 1000 },
	ml: { group: "volume", factor: 1 },
	cl: { group: "volume", factor: 10 },
	dl: { group: "volume", factor: 100 },
	l: { group: "volume", factor: 1000 },
};

/** `quantity` of `from` in units of `to`, or null when they do not convert. */
function convert(quantity: number, from: string, to: string): number | null {
	const a = from.toLowerCase();
	const b = to.toLowerCase();
	if (a === b) return quantity;
	const ma = METRIC[a];
	const mb = METRIC[b];
	return ma && mb && ma.group === mb.group ? (quantity * ma.factor) / mb.factor : null;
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
): GroceryItem[] {
	const byName = new Map<string, PantryLine[]>();
	for (const line of pantry) {
		const name = nameOfKey(ingredientKey(line.parsed.name, ""));
		byName.set(name, [...(byName.get(name) ?? []), line]);
	}
	return items.map((item) => {
		const matches = byName.get(nameOfKey(item.key));
		if (!matches) return item;
		return { ...item, pantry: { ...cover(item, matches), buyAnyway: buyAnyway.has(item.key), lines: matches.map((m) => m.index) } };
	});
}

function cover(item: GroceryItem, matches: readonly PantryLine[]): Pick<PantryMatch, "state" | "toBuy" | "unitWarning"> {
	const covered = { state: "covered", toBuy: null, unitWarning: false } as const;
	if (item.quantity === null || matches.some((m) => m.parsed.quantity === null)) return covered;
	let have = 0;
	let converted = false;
	let unconverted = false;
	for (const m of matches) {
		const q = convert(m.parsed.quantity!, m.parsed.unit, item.unit);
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
