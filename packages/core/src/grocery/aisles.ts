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
import { parseFrontmatter } from "../frontmatter";
import { setFrontmatterKeys } from "../note-write/frontmatter-write";
import { markFencedLines } from "../parser/code-fence";
import { ingredientKey } from "../parser/ingredient-clean";
import type { IngredientParserOptions } from "../parser/ingredient-parse";
import { categoryTable, dictionaryCategory, foldForCategory, sameItemName } from "./category-match";
import { nameOfKey, parsePantry, PantryWriteError, removePantryLine } from "./pantry";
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
	/** True when the household arranged the aisles (#145): the frontmatter has `aisleOrder: arranged`. */
	arranged: boolean;
}

/** The frontmatter key and value that "Arrange aisles" sets (#145). */
export const AISLE_ORDER_KEY = "aisleOrder";
export const AISLE_ORDER_ARRANGED = "arranged";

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
	const arranged = parseFrontmatter(text).data[AISLE_ORDER_KEY] === AISLE_ORDER_ARRANGED;
	return { overrides, aisles, arranged };
}

/**
 * The aisles in list order (#145). Arranged: the note's headings in note
 * order, then the locale's aisles the note does not have. Not arranged: the
 * locale's aisles, then the household's own. "Other" is always last. A
 * locale aisle keeps the locale's spelling.
 */
export function aisleOrder(locale: string, note: Pick<AislesNote, "aisles" | "arranged">): string[] {
	const { order, other } = categoryTable(locale);
	const otherKey = foldForCategory(other);
	const spelling = new Map(order.map((a) => [foldForCategory(a), a]));
	const defaults = order.filter((a) => foldForCategory(a) !== otherKey);
	const own = note.aisles.filter((a) => foldForCategory(a) !== otherKey);
	const out: string[] = [];
	const seen = new Set<string>();
	const push = (aisle: string): void => {
		const key = foldForCategory(aisle);
		if (!key || seen.has(key)) return;
		seen.add(key);
		out.push(spelling.get(key) ?? aisle);
	};
	for (const a of note.arranged ? [...own, ...defaults] : [...defaults, ...own]) push(a);
	out.push(other);
	return out;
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

const SECTION_HEADING_RE = /^#{2,6}[ \t]+(\S.*?)[ \t]*$/;

/**
 * "Arrange aisles" (#145): puts the aisle sections of `aisles.md` in `order`
 * and sets `aisleOrder: arranged` in the frontmatter. A section is a heading of
 * level 2 or deeper with the lines up to the next one; it moves whole, with
 * its bytes and line endings. An aisle of `order` without a section gets an
 * empty `## Aisle` heading. Sections `order` does not name (an edit in
 * Obsidian meanwhile) follow, and the locale's "Other" comes last. The text
 * before the first section stays first. Refuses a note that ends inside a
 * code block, because a moved section would carry the open fence along.
 */
export function arrangeAisles(text: string, order: readonly string[], locale: string, title: string): string {
	const other = foldForCategory(categoryTable(locale).other);
	const wanted: string[] = [];
	const seen = new Set<string>();
	for (const a of order) {
		const value = a.trim();
		const key = foldForCategory(value);
		if (!value || /[\r\n]/.test(value)) throw new PantryWriteError("invalid", "An aisle name is one line of text.");
		if (!key || key === other || seen.has(key)) continue;
		seen.add(key);
		wanted.push(value);
	}

	const base = text === "" ? `# ${title}\n\n` : text;
	const eol = base.includes("\r\n") ? "\r\n" : "\n";
	const parts = base.match(/[^\n]*\n|[^\n]+$/g) ?? [];
	const lines = parts.map((l) => l.replace(/\r?\n$/, ""));
	const fenced = markFencedLines(lines);
	// A heading after the last line would be inside a code block: the note ends in an open fence.
	if (markFencedLines([...lines, "## x"]).at(-1)) throw new PantryWriteError("fenced", "aisles.md ends inside a code block.");
	let start = 0;
	if (lines[0]?.trim() === "---") {
		for (let i = 1; i < lines.length; i++) {
			if (lines[i]!.trim() === "---") {
				start = i + 1;
				break;
			}
		}
	}

	const starts: number[] = [];
	for (let i = start; i < lines.length; i++) if (!fenced[i] && SECTION_HEADING_RE.test(lines[i]!)) starts.push(i);
	const withEol = (block: string): string => (block === "" || block.endsWith("\n") ? block : block + eol);
	const preamble = parts.slice(0, starts[0] ?? parts.length).join("");
	const sections = starts.map((from, n) => ({
		key: foldForCategory(SECTION_HEADING_RE.exec(lines[from]!)![1]!),
		text: withEol(parts.slice(from, starts[n + 1] ?? parts.length).join("")),
	}));

	const used = new Set<number>();
	const take = (key: string): string[] =>
		sections.flatMap((sec, i) => (sec.key === key && !used.has(i) ? (used.add(i), [sec.text]) : []));
	const out: string[] = [withEol(preamble)];
	for (const aisle of wanted) {
		const found = take(foldForCategory(aisle));
		out.push(...(found.length > 0 ? found : [`## ${aisle}${eol}`]));
	}
	out.push(...sections.flatMap((sec, i) => (used.has(i) || sec.key === other ? [] : [sec.text])));
	out.push(...take(other));
	const arranged = setFrontmatterKeys(out.join(""), { [AISLE_ORDER_KEY]: AISLE_ORDER_ARRANGED });
	return arranged === base && text !== "" ? text : arranged;
}
