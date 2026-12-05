// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Resolves an ingredient name to a grocery category by applying user overrides,
 * optional tag-based hints, and the locale's keyword dictionary in priority order.
 *
 * Dishdown changes:
 * - The locale is a required option (the "silent English" trap). Each locale
 *   has its own table and its own category names: English (the plugin's
 *   table) and pt-PT (category-dictionary-pt.ts). An unknown locale throws.
 * - Whole-word matching on folded text (case, accents and hyphens), with
 *   regular plurals, instead of substring matching. The plugin's substring
 *   match put "alecrim" in Alcohol ("ale"), "cogumelos champignon" in Meat
 *   ("ham") and "pescada" in Nuts & Seeds ("pecan"). The word boundary is a
 *   lookaround on \p{L}\p{N}, not \b (which fails after accented letters).
 * - User overrides use the same whole-word match.
 * - Markers (pt-PT "congelado", "enlatado") win over the keywords.
 */
import type { CategoryOverride, CategorySource } from "../types";
import { BASE_LOCALE_ID } from "../parser/locales/index";
import { CATEGORY_KEYWORDS, DEFAULT_CATEGORY_ORDER, OTHER_CATEGORY } from "./category-dictionary";
import { PT_PT_CATEGORY_KEYWORDS, PT_PT_CATEGORY_MARKERS, PT_PT_OTHER_CATEGORY } from "./category-dictionary-pt";
import { pickTagCategory } from "./category-tags";

export interface CategoryTable {
	/** Category name -> keywords. Insertion order breaks ties. */
	keywords: Record<string, string[]>;
	/** Words that decide the category before any keyword. */
	markers: Record<string, string[]>;
	/** Display order of the categories on the list. */
	order: string[];
	/** The category for a name that matches nothing. */
	other: string;
}

const TABLES: Record<string, CategoryTable> = {
	[BASE_LOCALE_ID]: {
		keywords: CATEGORY_KEYWORDS,
		markers: {},
		order: DEFAULT_CATEGORY_ORDER,
		other: OTHER_CATEGORY,
	},
	"pt-PT": {
		keywords: PT_PT_CATEGORY_KEYWORDS,
		markers: PT_PT_CATEGORY_MARKERS,
		order: [...Object.keys(PT_PT_CATEGORY_KEYWORDS), PT_PT_OTHER_CATEGORY],
		other: PT_PT_OTHER_CATEGORY,
	},
};

/** The category table of a locale. Throws for a locale without one. */
export function categoryTable(locale: string): CategoryTable {
	const table = TABLES[locale];
	if (!table) {
		throw new Error(`No grocery category table for locale "${locale}". Known: ${Object.keys(TABLES).join(", ")}.`);
	}
	return table;
}

/**
 * Lower case, no accents, hyphens, slashes and punctuation as spaces, single
 * spaces. Applied to names and keywords alike.
 */
export function foldForCategory(text: string): string {
	return text
		.normalize("NFD")
		.replace(/\p{M}+/gu, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}%']+/gu, " ")
		.trim();
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** One folded word with its regular plural forms (English and pt-PT). */
function wordPattern(word: string): string {
	const w = escapeRegExp(word);
	if (word.length < 3) return w;
	if (word.endsWith("ao")) return `${escapeRegExp(word.slice(0, -2))}(?:ao|oes|aes|aos)`;
	if (word.endsWith("m")) return `${escapeRegExp(word.slice(0, -1))}(?:m|ns)`;
	if (word.endsWith("y")) return `${escapeRegExp(word.slice(0, -1))}(?:y|ies|ys)`;
	if (word.endsWith("l")) return `${w}(?:es|s)?|${escapeRegExp(word.slice(0, -1))}is`;
	return `${w}(?:es|s)?`;
}

export interface CompiledKeyword {
	category: string;
	/** Length of the folded keyword; the longest match wins. */
	length: number;
	/** Every word of the keyword must appear in the folded name for the regex to run. */
	stem: string;
	re: RegExp;
}

function compileKeyword(category: string, keyword: string): CompiledKeyword | null {
	const folded = foldForCategory(keyword);
	if (!folded) return null;
	const words = folded.split(" ");
	const body = words.map((w) => `(?:${wordPattern(w)})`).join(" ");
	return {
		category,
		length: folded.length,
		// The shortest prefix shared by every plural form: enough to skip most regexes.
		stem: words[0]!.slice(0, Math.max(1, Math.min(words[0]!.length - 2, 4))),
		re: new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, "u"),
	};
}

function compileAll(groups: Record<string, string[]>): CompiledKeyword[] {
	const out: CompiledKeyword[] = [];
	for (const [category, keywords] of Object.entries(groups)) {
		for (const kw of keywords) {
			const c = compileKeyword(category, kw);
			if (c) out.push(c);
		}
	}
	return out;
}

/** The longest keyword found in a folded name, first-listed on a tie, or null. */
function longestMatch(folded: string, keywords: readonly CompiledKeyword[]): CompiledKeyword | null {
	let best: CompiledKeyword | null = null;
	for (const kw of keywords) {
		if (best && kw.length <= best.length) continue;
		if (!folded.includes(kw.stem)) continue;
		if (kw.re.test(folded)) best = kw;
	}
	return best;
}

const compiled = new Map<string, { markers: CompiledKeyword[]; keywords: CompiledKeyword[] }>();

function compiledTable(locale: string): { markers: CompiledKeyword[]; keywords: CompiledKeyword[] } {
	let c = compiled.get(locale);
	if (!c) {
		const table = categoryTable(locale);
		c = { markers: compileAll(table.markers), keywords: compileAll(table.keywords) };
		compiled.set(locale, c);
	}
	return c;
}

/** The dictionary category of a name in a locale: markers, then keywords, then "Other". */
export function dictionaryCategory(name: string, locale: string): string {
	const folded = foldForCategory(name);
	const table = compiledTable(locale);
	const hit = longestMatch(folded, table.markers) ?? longestMatch(folded, table.keywords);
	return hit?.category ?? categoryTable(locale).other;
}

export interface CategorizeOptions {
	/** Required: selects the keyword table and the category names. */
	locale: string;
	/** Inline #tags of the ingredient line, for the "tag" sources. */
	tags?: string[];
	overrides?: CategoryOverride[];
	/** Default "dictionary". */
	source?: CategorySource;
}

export function categorize(name: string, options: CategorizeOptions): string {
	const { locale, tags, overrides = [], source = "dictionary" } = options;
	const table = categoryTable(locale);

	// 1. User-defined overrides (longest match wins)
	if (overrides.length > 0) {
		const folded = foldForCategory(name);
		const hit = longestMatch(
			folded,
			overrides.map((o) => compileKeyword(o.category, o.match)).filter((k): k is CompiledKeyword => k !== null),
		);
		if (hit) return hit.category;
	}

	// 2. Tag-based resolution
	if (source === "tag" || source === "tag-then-dictionary") {
		const tagCategory = pickTagCategory(tags);
		if (tagCategory) return tagCategory;
		if (source === "tag") return table.other;
	}

	// 3. The locale's keyword dictionary
	return dictionaryCategory(name, locale);
}

const wholeNames = new Map<string, RegExp>();

/** A folded name as one whole-name pattern, each word with its regular plural forms. */
function wholeNameRe(folded: string): RegExp {
	let re = wholeNames.get(folded);
	if (!re) {
		const body = folded.split(" ").map((w) => `(?:${wordPattern(w)})`).join(" ");
		re = new RegExp(`^${body}$`, "u");
		if (wholeNames.size > 2000) wholeNames.clear();
		wholeNames.set(folded, re);
	}
	return re;
}

/**
 * True when two item names are the same name, ignoring case, accents,
 * punctuation and the regular plural of each word (#137): "Cebolas" and
 * "cebola" are one name, "cebola roxa" is another. The whole name must match,
 * unlike the dictionary's keywords.
 */
export function sameItemName(a: string, b: string): boolean {
	const fa = foldForCategory(a);
	const fb = foldForCategory(b);
	if (!fa || !fb) return false;
	return fa === fb || wholeNameRe(fa).test(fb) || wholeNameRe(fb).test(fa);
}
