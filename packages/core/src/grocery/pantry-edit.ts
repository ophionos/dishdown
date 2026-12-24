/**
 * Dishdown (#114): the pantry page's view of `pantry.md`, and the line edits
 * it makes. The note stays the store, so every edit follows
 * docs/architecture.md "Writes to notes": it changes only the lines it must,
 * keeps the note's line endings and every other byte, refuses a line inside a
 * code block, and checks that the line or heading it names (by index and text
 * as the page read them) is still there, else it is a conflict.
 *
 * Groups are the headings of level 2 and deeper (`## Armário`). The list items
 * before the first such heading, or under a level 1 heading, have no group.
 */
import { markFencedLines } from "../parser/code-fence";
import { parseIngredientLine, type IngredientParserOptions } from "../parser/ingredient-parse";
import { decimalSeparatorFor, localiseDecimals } from "../parser/decimal-locale";
import { scaledAmountText } from "../recipe-export/rescale-ingredient-line";
import type { ParsedIngredient } from "../types";
import { findPantryLine, parsePantry, PantryWriteError } from "./pantry";
import type { PantryAmountEdit } from "./pantry-use";

/** A line of the note as the page read it: its 0-based index and its text without the line break. */
export interface PantryLineRef {
	index: number;
	text: string;
}

export interface PantryHeading extends PantryLineRef {
	/** The heading text without its `#` marks. */
	title: string;
}

export interface PantryItemView extends PantryLineRef {
	/** The amount as written (`1 kg` of `- *1 kg* arroz`), or null. */
	amount: string | null;
	/** The rest of the item: the name and anything after it. */
	name: string;
}

export interface PantryGroup {
	/** Null for the items before the first group heading. */
	heading: PantryHeading | null;
	items: PantryItemView[];
}

const LIST_ITEM_RE = /^(\s*(?:[-*+]|\d+[.)])\s+)(\S.*)$/;
const HEADING_RE = /^(#{1,6})[ \t]+(\S.*?)[ \t]*$/;
const EMPHASIS_AMOUNT_RE = /^\*([^*]+)\*\s+(\S.*)$/;
const CHECKBOX_RE = /^\[[ x?]\]\s+/i;

function splitKeepingBreaks(text: string): string[] {
	return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function withoutBreak(line: string): string {
	return line.replace(/\r?\n$/, "");
}

function eolOf(text: string): string {
	return text.includes("\r\n") ? "\r\n" : "\n";
}

function bodyStart(lines: readonly string[]): number {
	if (lines[0]?.trim() !== "---") return 0;
	for (let i = 1; i < lines.length; i++) if (lines[i]!.trim() === "---") return i + 1;
	return 0;
}

/** The heading level of an unfenced line, or 0. */
function headingLevel(line: string): number {
	return HEADING_RE.exec(line)?.[1]!.length ?? 0;
}

/** One line of text for an item or a heading, trimmed; refuses empty text and line breaks. */
function oneLine(value: string, what: string): string {
	const v = value.trim();
	if (!v || /[\r\n]/.test(v)) throw new PantryWriteError("invalid", `${what} is one line of text.`);
	return v;
}

interface Parsed {
	parts: string[];
	lines: string[];
	fenced: boolean[];
	start: number;
}

function read(text: string): Parsed {
	const parts = splitKeepingBreaks(text);
	const lines = parts.map(withoutBreak);
	return { parts, lines, fenced: markFencedLines(lines), start: bodyStart(lines) };
}

/** Checks that `ref` is still the line at its index and is not inside a code block. */
function checkRef(p: Parsed, ref: PantryLineRef): void {
	if (p.lines[ref.index] !== ref.text) throw new PantryWriteError("conflict", "pantry.md changed since it was read.");
	if (p.fenced[ref.index]) throw new PantryWriteError("fenced", "That line is inside a code block.");
}

function isGroupHeading(p: Parsed, i: number): boolean {
	return i >= p.start && !p.fenced[i] && headingLevel(p.lines[i]!) >= 2;
}

function isHeading(p: Parsed, i: number): boolean {
	return i >= p.start && !p.fenced[i] && headingLevel(p.lines[i]!) >= 1;
}

/** The checkbox at the start of an item, with its space ("[ ] "), or "". It belongs to the marker (#224). */
function checkboxOf(content: string): string {
	return CHECKBOX_RE.exec(content)?.[0] ?? "";
}

/** `- *1 kg* arroz` → amount "1 kg", name "arroz". Without emphasis, the amount is what comes before the parsed name. */
function splitItem(content: string, parsedName: string | null): { amount: string | null; name: string } {
	const em = EMPHASIS_AMOUNT_RE.exec(content);
	if (em) return { amount: em[1]!.trim(), name: em[2]! };
	if (parsedName) {
		const at = content.toLowerCase().indexOf(parsedName.toLowerCase());
		if (at > 0) {
			const amount = content.slice(0, at).trim();
			if (amount) return { amount, name: content.slice(at) };
		}
	}
	return { amount: null, name: content };
}

/** The groups of the note, in order, with their items. The first group (no heading) is always there. */
export function pantryGroups(text: string, options: IngredientParserOptions): PantryGroup[] {
	const p = read(text);
	const parsed = new Map(parsePantry(text, options).map((l) => [l.index, l.parsed]));
	const groups: PantryGroup[] = [{ heading: null, items: [] }];
	let current = groups[0]!;
	for (let i = p.start; i < p.lines.length; i++) {
		const line = p.lines[i]!;
		if (p.fenced[i]) continue;
		const level = headingLevel(line);
		if (level >= 2) {
			current = { heading: { index: i, text: line, title: HEADING_RE.exec(line)![2]! }, items: [] };
			groups.push(current);
			continue;
		}
		if (level === 1) {
			current = groups[0]!;
			continue;
		}
		const item = parsed.get(i);
		const m = LIST_ITEM_RE.exec(line);
		if (!item || !m) continue;
		const quantityName = item.quantity === null ? null : item.name;
		current.items.push({ index: i, text: line, ...splitItem(m[2]!.slice(checkboxOf(m[2]!).length), quantityName) });
	}
	return groups;
}

/** The text of an item: `*amount* name`, or the name alone when the amount is empty. */
export function pantryItemText(amount: string | null, name: string): string {
	const a = amount?.trim() ?? "";
	const n = name.trim();
	return a ? `*${a}* ${n}` : n;
}

/** Replaces the item of list line `ref` (after its marker and its checkbox) with `item`. */
export function setPantryItem(text: string, ref: PantryLineRef, item: string): string {
	const p = read(text);
	checkRef(p, ref);
	const m = LIST_ITEM_RE.exec(ref.text);
	if (!m || ref.index < p.start) throw new PantryWriteError("invalid", "That line is not a pantry item.");
	const value = oneLine(item, "A pantry item");
	const part = p.parts[ref.index]!;
	p.parts[ref.index] = `${m[1]}${checkboxOf(m[2]!)}${value}${part.slice(withoutBreak(part).length)}`;
	return p.parts.join("");
}

/**
 * #132: true when the amount of a pantry line can be rewritten in place: an
 * `*amount*` in emphasis, or an amount before the name ("1 kg arroz"). An
 * amount after the name ("arroz 1 kg") cannot, and the plan leaves it out.
 */
export function canSetPantryAmount(lineText: string, parsedName: string): boolean {
	const m = LIST_ITEM_RE.exec(lineText);
	return m !== null && splitItem(m[2]!, parsedName).amount !== null;
}

function joinWords(...words: string[]): string {
	return words.filter(Boolean).join(" ");
}

/** A name that no table knows, to read the start of a line as an amount. */
const PROBE_NAME = "zzz";

/**
 * #218: the item with a new amount, and every other word kept. `text` starts with the
 * amount; `build` makes the item from what follows it. The name alone does not show where
 * the amount ends: the parser moves qualifiers and notes out of the name ("1 kg média
 * cebola"), and a unit can hold the name ("1 colher de chá de chá"). So this takes the
 * shortest start of `text` that reads as the whole amount and whose item reads back with
 * the same name, note and unit. A note inside the amount ("2 (400 g) cans") goes after it.
 * Null when no start of `text` reads as the amount.
 */
function replaceAmount(text: string, parsed: ParsedIngredient, options: IngredientParserOptions, build: (rest: string) => string): string | null {
	let unproven: string | null = null;
	for (const word of text.matchAll(/\S+/g)) {
		const end = word.index + word[0].length;
		const start = text.slice(0, end);
		const read = parseIngredientLine(`${start} ${PROBE_NAME}`, options);
		if (!read || read.name !== PROBE_NAME || !sameAmount(read, parsed)) continue;
		const item = build(joinWords(...(start.match(/\([^()]*\)/g) ?? []), text.slice(end).trim()));
		const back = parseIngredientLine(item, options);
		if (back && back.name === parsed.name && back.note === parsed.note && back.unit === parsed.unit) return item;
		// A custom unit can fail to read back. The first try still keeps every word.
		unproven ??= item;
	}
	return unproven;
}

function sameAmount(a: ParsedIngredient, b: ParsedIngredient): boolean {
	return (
		a.quantity === b.quantity &&
		a.quantityMin === b.quantityMin &&
		a.unit === b.unit &&
		a.alt?.quantity === b.alt?.quantity &&
		a.alt?.quantityMin === b.alt?.quantityMin &&
		a.alt?.unit === b.alt?.unit
	);
}

/**
 * #132: takes amounts from pantry lines in one write (`pantryUseEdits`). A
 * line whose new amount is 0 or less goes, with its line break: zero never
 * becomes a line with no amount, which means "we have it". Any other line
 * keeps its marker, emphasis and every other word ("2 latas de grão" → "1 lata
 * de grão", `replaceAmount`); only the amount is written again, in the line's own unit and the
 * locale's decimal mark, to three decimals and not rounded for display (#196). Every line is checked first (conflict, code block),
 * so nothing is written when one fails.
 */
export function takeFromPantry(text: string, edits: readonly PantryAmountEdit[], options: IngredientParserOptions): string {
	const p = read(text);
	const seen = new Set<number>();
	const next: { index: number; item: string | null }[] = [];
	for (const e of edits) {
		checkRef(p, e.line);
		if (seen.has(e.line.index)) throw new PantryWriteError("invalid", "A pantry line is changed once in one write.");
		seen.add(e.line.index);
		const m = LIST_ITEM_RE.exec(e.line.text);
		const parsed = parseIngredientLine(e.line.text, options);
		if (!m || e.line.index < p.start || !parsed?.name || parsed.quantity === null || !(parsed.quantity > 0)) {
			throw new PantryWriteError("invalid", "That line is not a pantry item with an amount.");
		}
		if (!(e.left > 0)) {
			next.push({ index: e.line.index, item: null });
			continue;
		}
		const box = checkboxOf(m[2]!);
		const content = m[2]!.slice(box.length);
		const { amount, name } = splitItem(content, parsed.name);
		if (amount === null) throw new PantryWriteError("invalid", "The amount of that line cannot be found.");
		const written = localiseDecimals(
			scaledAmountText(parsed, e.left / parsed.quantity, { locale: options.locale, stored: true }),
			decimalSeparatorFor(options.locale),
		);
		const item = EMPHASIS_AMOUNT_RE.test(content)
			? replaceAmount(amount, parsed, options, (rest) => `*${joinWords(written, rest)}* ${name}`)
			: replaceAmount(content, parsed, options, (rest) => joinWords(written, rest));
		next.push({ index: e.line.index, item: `${m[1]}${box}${item ?? `${written} ${name}`}` });
	}
	const parts = [...p.parts];
	for (const { index, item } of next) {
		const part = parts[index]!;
		parts[index] = item === null ? "" : `${item}${part.slice(withoutBreak(part).length)}`;
	}
	return parts.join("");
}

/** Inserts the full line `line` after line `after` (-1: at the start of the body), keeping the line endings. */
function insertLine(p: Parsed, after: number, line: string, eol: string, blankAfter = false): string {
	const parts = [...p.parts];
	const at = after + 1;
	if (after >= 0 && !/\n$/.test(parts[after]!)) parts[after] = `${parts[after]}${eol}`;
	parts.splice(at, 0, `${line}${eol}`, ...(blankAfter ? [eol] : []));
	const out = parts.join("");
	if (markFencedLines(splitKeepingBreaks(out).map(withoutBreak))[at]) {
		throw new PantryWriteError("fenced", "That place is inside a code block.");
	}
	return out;
}

/** Where a new line of `group` goes: after its last item, else after its heading. */
function placeIn(p: Parsed, group: PantryLineRef | null): { after: number; blankAfter: boolean } {
	if (group) {
		checkRef(p, group);
		if (!isGroupHeading(p, group.index)) throw new PantryWriteError("invalid", "That line is not a pantry group.");
	}
	const from = group ? group.index + 1 : p.start;
	let end = from;
	while (end < p.lines.length && !(group ? isHeading(p, end) : isGroupHeading(p, end))) end++;
	let lastItem = -1;
	let lastText = -1;
	for (let i = from; i < end; i++) {
		if (p.fenced[i]) continue;
		if (LIST_ITEM_RE.test(p.lines[i]!)) lastItem = i;
		if (p.lines[i]!.trim() !== "") lastText = i;
	}
	if (lastItem >= 0) return { after: lastItem, blankAfter: false };
	if (group) return { after: group.index, blankAfter: false };
	// No loose items: after the title (or the frontmatter), before the first group.
	if (lastText >= 0) return { after: lastText, blankAfter: false };
	return { after: p.start - 1, blankAfter: end < p.lines.length };
}

/**
 * Adds `- <item>` to a group (its heading as read), or to the items without a
 * group (null). An empty note becomes `# <title>`, a blank line and the item.
 */
export function insertPantryItem(text: string, group: PantryLineRef | null, item: string, title: string): string {
	const value = oneLine(item, "A pantry item");
	if (text === "") {
		if (group) throw new PantryWriteError("conflict", "pantry.md changed since it was read.");
		return `# ${title}\n\n- ${value}\n`;
	}
	const p = read(text);
	const { after, blankAfter } = placeIn(p, group);
	return insertLine(p, after, `- ${value}`, eolOf(text), blankAfter);
}

/**
 * The group heading `group` where it is now (#136): the same text at its
 * index, else the nearest unfenced line with that text (`findPantryLine`), or
 * null when no line has that text any more. A queued add then still lands in
 * its group after an outside editor moved the heading; with the heading gone,
 * it goes to the items without a group rather than being lost.
 */
export function findPantryGroup(text: string, group: PantryLineRef): PantryLineRef | null {
	const at = findPantryLine(text, group.index, group.text);
	if (at === -1) return null;
	const p = read(text);
	return isGroupHeading(p, at) ? { index: at, text: group.text } : null;
}

/** Moves list line `ref`, as written, to the end of another group (null: no group). */
export function movePantryItem(text: string, ref: PantryLineRef, group: PantryLineRef | null): string {
	const p = read(text);
	checkRef(p, ref);
	if (!LIST_ITEM_RE.test(ref.text) || ref.index < p.start) throw new PantryWriteError("invalid", "That line is not a pantry item.");
	if (group && group.index === ref.index) throw new PantryWriteError("invalid", "That line is not a pantry group.");
	const removed = p.parts.filter((_, i) => i !== ref.index).join("");
	const target = group && group.index > ref.index ? { index: group.index - 1, text: group.text } : group;
	const q = read(removed);
	const { after, blankAfter } = placeIn(q, target);
	return insertLine(q, after, ref.text, eolOf(text), blankAfter);
}

/** Adds the heading `## <name>` at the end of the note, after a blank line. */
export function addPantryGroup(text: string, name: string, title: string): string {
	const value = oneLine(name, "A group name");
	if (text === "") return `# ${title}\n\n## ${value}\n`;
	const eol = eolOf(text);
	const p = read(text);
	if (p.fenced.at(-1) && !/^\s*(```|~~~)/.test(p.lines.at(-1)!)) {
		throw new PantryWriteError("fenced", "pantry.md ends inside a code block.");
	}
	const lastBlank = p.lines.at(-1)!.trim() === "" && text.endsWith("\n");
	const out = `${text}${text.endsWith("\n") ? "" : eol}${lastBlank ? "" : eol}## ${value}${eol}`;
	const outLines = splitKeepingBreaks(out).map(withoutBreak);
	if (markFencedLines(outLines).at(-1)) throw new PantryWriteError("fenced", "pantry.md ends inside a code block.");
	return out;
}

/** Renames the group heading `ref` and keeps its level. */
export function renamePantryGroup(text: string, ref: PantryLineRef, name: string): string {
	const p = read(text);
	checkRef(p, ref);
	if (!isGroupHeading(p, ref.index)) throw new PantryWriteError("invalid", "That line is not a pantry group.");
	const value = oneLine(name, "A group name");
	const hashes = HEADING_RE.exec(ref.text)![1]!;
	const part = p.parts[ref.index]!;
	p.parts[ref.index] = `${hashes} ${value}${part.slice(withoutBreak(part).length)}`;
	return p.parts.join("");
}
