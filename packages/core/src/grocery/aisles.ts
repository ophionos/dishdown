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
 * Shops (#138): a heading may end in a shop tag, `## Peixaria @Mercado`, and
 * the frontmatter `shops:` lists the household's shops. The first is the
 * default shop: an aisle without a tag is in it. A tag naming a shop the list
 * does not have still counts as a shop. Aisle names cannot contain `@`.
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
	/** The shops (#138): the frontmatter `shops:` list, then the tags that name another shop, each once. The first is the default. */
	shops: string[];
	/** The shop tag of each aisle that has one, keyed by `foldForCategory(aisle)`. The first heading of an aisle wins. */
	aisleShops: ReadonlyMap<string, string>;
}

/** The frontmatter key that lists the shops (#138). */
export const SHOPS_KEY = "shops";

/**
 * Splits a heading's text into the aisle and its shop tag (#138):
 * "Peixaria @Mercado do Bolhão" is the aisle "Peixaria" in the shop "Mercado
 * do Bolhão". The tag starts at the first `@` after a space.
 */
export function splitAisleHeading(title: string): { aisle: string; shop: string | null } {
	const m = /^(.*?)[ \t]+@[ \t]*(\S.*?)[ \t]*$/.exec(title.trim());
	if (!m) return { aisle: title.trim(), shop: null };
	return { aisle: m[1]!.trim(), shop: m[2]! };
}

function shopList(value: unknown): string[] {
	const raw = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
	return raw.flatMap((v) => (typeof v === "string" || typeof v === "number" ? [String(v).trim()] : [])).filter((v) => v !== "");
}

/** The shop of an aisle (#138): its tag, else the default shop; null when the note lists no shops and the aisle has no tag. */
export function shopOfAisle(note: Pick<AislesNote, "shops" | "aisleShops">, aisle: string): string | null {
	return note.aisleShops.get(foldForCategory(aisle)) ?? note.shops[0] ?? null;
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
	const aisleShops = new Map<string, string>();
	const tagShops: string[] = [];
	for (const group of pantryGroups(text, options)) {
		if (!group.heading) continue;
		const { aisle, shop } = splitAisleHeading(group.heading.title);
		const folded = foldForCategory(aisle);
		if (!folded) continue;
		if (!seen.has(folded)) {
			seen.add(folded);
			aisles.push(aisle);
			if (shop) {
				aisleShops.set(folded, shop);
				tagShops.push(shop);
			}
		}
		for (const item of group.items) {
			const name = names.get(item.index);
			if (name) overrides.push({ aisle, name, line: { index: item.index, text: item.text } });
		}
	}
	const data = parseFrontmatter(text).data;
	const arranged = data[AISLE_ORDER_KEY] === AISLE_ORDER_ARRANGED;
	const shops: string[] = [];
	const shopSeen = new Set<string>();
	for (const shop of [...shopList(data[SHOPS_KEY]), ...tagShops]) {
		const key = foldForCategory(shop);
		if (!key || shopSeen.has(key)) continue;
		shopSeen.add(key);
		shops.push(shop);
	}
	// A tag spelled otherwise than the list ("@mercado") answers the list's spelling.
	const spelling = new Map(shops.map((s) => [foldForCategory(s), s]));
	for (const [k, shop] of aisleShops) aisleShops.set(k, spelling.get(foldForCategory(shop)) ?? shop);
	return { overrides, aisles, arranged, shops, aisleShops };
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
			if (g.heading && foldForCategory(splitAisleHeading(g.heading.title).aisle) === foldForCategory(target)) return { index: g.heading.index, text: g.heading.text };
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

const SECTION_HEADING_RE = /^(#{2,6})[ \t]+(\S.*?)[ \t]*$/;

/** The shops part of "Arrange aisles" (#138). */
export interface ShopPlan {
	/** Every shop, the default first. An empty list removes `shops:` and every tag. */
	shops: readonly string[];
	/** Aisle name -> its shop. An aisle that is missing, or in the default shop, gets no tag. */
	aisleShops: Readonly<Record<string, string | null>>;
}

/** A shop name: one line of text, at most a heading's worth. */
function checkShopName(value: string): void {
	if (!value || /[\r\n]/.test(value)) throw new PantryWriteError("invalid", "A shop name is one line of text.");
}

/**
 * "Arrange aisles" (#145): puts the aisle sections of `aisles.md` in `order`
 * and sets `aisleOrder: arranged` in the frontmatter. A section is a heading of
 * level 2 or deeper with the lines up to the next one; it moves whole, with
 * its bytes and line endings. An aisle of `order` without a section gets an
 * empty `## Aisle` heading. Sections `order` does not name (an edit in
 * Obsidian meanwhile) follow, and the locale's "Other" comes last. The text
 * before the first section stays first. Refuses a note that ends inside a
 * code block, because a moved section would carry the open fence along.
 *
 * With `shopPlan` (#138), it also sets the frontmatter `shops:` and the shop
 * tag of each aisle: only a heading whose tag changes is rewritten. A section
 * `order` does not name keeps its tag, unless the tag names a shop the plan
 * removed: that aisle goes to the default shop.
 */
export function arrangeAisles(text: string, order: readonly string[], locale: string, title: string, shopPlan?: ShopPlan): string {
	const other = foldForCategory(categoryTable(locale).other);
	const wanted: string[] = [];
	const seen = new Set<string>();
	for (const a of order) {
		const value = a.trim();
		const key = foldForCategory(value);
		if (!value || /[\r\n]/.test(value)) throw new PantryWriteError("invalid", "An aisle name is one line of text.");
		if (value.includes("@")) throw new PantryWriteError("invalid", "An aisle name cannot contain @.");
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

	// The shops: the new list, and the tag each aisle should carry.
	const before = parseFrontmatter(base).data[SHOPS_KEY];
	const oldShops = new Set(shopList(before).map(foldForCategory));
	for (const from of starts) {
		const shop = splitAisleHeading(SECTION_HEADING_RE.exec(lines[from]!)![2]!).shop;
		if (shop) oldShops.add(foldForCategory(shop));
	}
	let shops: string[] = [];
	const shopSpelling = new Map<string, string>();
	const planned = new Map<string, string | null>();
	if (shopPlan) {
		for (const raw of shopPlan.shops) {
			const shop = raw.trim();
			checkShopName(shop);
			const key = foldForCategory(shop);
			if (!key || shopSpelling.has(key)) continue;
			shopSpelling.set(key, shop);
			shops.push(shop);
		}
		const defaultShop = shops[0] ? foldForCategory(shops[0]) : null;
		for (const [aisle, shop] of Object.entries(shopPlan.aisleShops)) {
			const key = foldForCategory(shop ?? "");
			planned.set(foldForCategory(aisle), key && key !== defaultShop ? (shopSpelling.get(key) ?? null) : null);
		}
		for (const a of wanted) if (!planned.has(foldForCategory(a))) planned.set(foldForCategory(a), null);
	}
	const tagFor = (key: string, current: string | null): string | null => {
		if (!shopPlan) return current;
		if (planned.has(key)) return planned.get(key)!;
		if (!current) return null;
		const k = foldForCategory(current);
		// Kept, unless the plan removed that shop.
		return oldShops.has(k) && !shopSpelling.has(k) ? null : current;
	};

	const sections = starts.map((from, n) => {
		const [, hashes, heading] = SECTION_HEADING_RE.exec(lines[from]!)!;
		const { aisle, shop } = splitAisleHeading(heading!);
		const key = foldForCategory(aisle);
		const tag = tagFor(key, shop);
		const block = parts.slice(from, starts[n + 1] ?? parts.length);
		if (foldForCategory(tag ?? "") !== foldForCategory(shop ?? "")) {
			const lineEnd = /\r?\n$/.exec(block[0]!)?.[0] ?? "";
			block[0] = `${hashes} ${aisle}${tag ? ` @${tag}` : ""}${lineEnd}`;
		}
		return { key, text: withEol(block.join("")) };
	});

	// A block of the new note: a section by its index, or a new heading (index -1).
	interface Block {
		text: string;
		index: number;
	}
	const used = new Set<number>();
	const take = (key: string): Block[] =>
		sections.flatMap((sec, i) => (sec.key === key && !used.has(i) ? (used.add(i), [{ text: sec.text, index: i }]) : []));
	const out: Block[] = [];
	for (const aisle of wanted) {
		const found = take(foldForCategory(aisle));
		const tag = tagFor(foldForCategory(aisle), null);
		out.push(...(found.length > 0 ? found : [{ text: `## ${aisle}${tag ? ` @${tag}` : ""}${eol}`, index: -1 }]));
	}
	out.push(...sections.flatMap((sec, i) => (used.has(i) || sec.key === other ? [] : [{ text: sec.text, index: i }])));
	// An aisle the plan puts in a shop but that has no section yet gets its heading here.
	const keys = new Set(sections.map((sec) => sec.key));
	const newHeading = (aisle: string): Block => ({ text: `## ${aisle} @${planned.get(foldForCategory(aisle))}${eol}`, index: -1 });
	const tagged = (key: string): boolean => !keys.has(key) && !seen.has(key) && !!planned.get(key);
	const names = new Map(Object.keys(shopPlan?.aisleShops ?? {}).map((a) => [foldForCategory(a), a.trim()]));
	for (const [key, aisle] of names) {
		if (key !== other && !aisle.includes("@") && tagged(key)) out.push(newHeading(aisle));
	}
	const otherText = take(other);
	if (otherText.length === 0 && tagged(other)) otherText.push(newHeading(names.get(other)!));
	out.push(...otherText);
	// A note with a blank line between sections keeps one (#168): the old last section
	// and a new heading get one when they are not last, and a section that moves to the
	// end loses its own. A note without them gets none.
	const BLANK_END = /\n[ \t]*\r?\n$/;
	const lastIndex = sections.length - 1;
	const separated = sections.some((sec, i) => i < lastIndex && BLANK_END.test(sec.text));
	if (separated) {
		out.forEach((block, n) => {
			const last = n === out.length - 1;
			if (!last && (block.index === lastIndex || block.index === -1) && !BLANK_END.test(block.text)) block.text += eol;
			if (last && block.index !== lastIndex) block.text = block.text.replace(/(?:\r?\n[ \t]*)+\r?\n$/, eol);
		});
	}
	const edits: Record<string, unknown> = { [AISLE_ORDER_KEY]: AISLE_ORDER_ARRANGED };
	if (shopPlan && JSON.stringify(shopList(before)) !== JSON.stringify(shops)) edits[SHOPS_KEY] = shops.length > 0 ? shops : undefined;
	const arranged = setFrontmatterKeys(withEol(preamble) + out.map((b) => b.text).join(""), edits);
	return arranged === base && text !== "" ? text : arranged;
}
