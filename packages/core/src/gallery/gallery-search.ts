/**
 * The gallery's search box (#131). Dishdown code, not from the plugin (the
 * plugin's search matched the title only).
 *
 * The search is split into terms at spaces; `"..."` keeps a phrase as one
 * term. Every term must match (AND). A plain term matches the title, a tag,
 * the folder or an ingredient name; a term with the prefix `ing:`
 * (`ing:grão`, `ing:"grão de bico"`) matches only an ingredient name. The
 * match ignores case and accents, and finds the term anywhere in the text.
 *
 * Title matches rank first: `searchRank` is 0 when every plain term is in the
 * title, else 1. `rankBySearch` keeps the order within each rank.
 */
import { foldForSearch } from "./gallery-filters";
import type { GalleryItem } from "./gallery-types";

export interface SearchTerm {
	/** Folded for search. Never empty. */
	text: string;
	/** True for an `ing:` term. */
	ingredientOnly: boolean;
}

const TERM_RE = /(ing:)?(?:"([^"]*)"?|(\S+))/giu;

/** The terms of a search text. Empty terms (`ing:`, `""`) are dropped. */
export function parseSearch(search: string): SearchTerm[] {
	const terms: SearchTerm[] = [];
	for (const m of search.matchAll(TERM_RE)) {
		// A bare "ing:" (prefix, then a space) reads as a plain term "ing:"; drop it.
		if (m[1] === undefined && m[3]?.toLowerCase() === "ing:") continue;
		const text = foldForSearch((m[2] ?? m[3] ?? "").trim());
		if (text) terms.push({ text, ingredientOnly: m[1] !== undefined });
	}
	return terms;
}

function inAny(texts: readonly string[], term: string): boolean {
	return texts.some((t) => foldForSearch(t).includes(term));
}

function termMatches(item: GalleryItem, term: SearchTerm): boolean {
	if (inAny(item.ingredients, term.text)) return true;
	if (term.ingredientOnly) return false;
	return (
		foldForSearch(item.title).includes(term.text) ||
		inAny(item.tags, term.text) ||
		foldForSearch(item.folder).includes(term.text)
	);
}

/** True when every term matches the item. No terms match everything. */
export function matchesSearch(item: GalleryItem, terms: readonly SearchTerm[]): boolean {
	return terms.every((term) => termMatches(item, term));
}

/** 0 when the search has plain terms and the title has all of them, else 1. */
export function searchRank(item: GalleryItem, terms: readonly SearchTerm[]): 0 | 1 {
	const plain = terms.filter((t) => !t.ingredientOnly);
	if (plain.length === 0) return 1;
	const title = foldForSearch(item.title);
	return plain.every((t) => title.includes(t.text)) ? 0 : 1;
}

/** The items with title matches first; the order within each rank is kept. */
export function rankBySearch<T extends GalleryItem>(items: readonly T[], search: string): T[] {
	const terms = parseSearch(search);
	if (terms.length === 0) return [...items];
	const first: T[] = [];
	const rest: T[] = [];
	for (const item of items) (searchRank(item, terms) === 0 ? first : rest).push(item);
	return [...first, ...rest];
}
