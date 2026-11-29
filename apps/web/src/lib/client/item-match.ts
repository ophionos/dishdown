import { foldForSearch } from '@dishdown/core';

/** What the add field of the list suggests: the typed amount to keep, and the names. */
export interface ItemMatches {
	/** The typed amount and unit ("2 kg "), kept in front of a picked name. */
	prefix: string;
	names: string[];
}

/** A word that starts an amount: "2", "1,5", "½", "1/2". */
const AMOUNT = /[\d½¼¾⅓⅔⅛]/;
/** At most this many words of a prefix ("1 l de "). */
const MAX_PREFIX_WORDS = 3;

/**
 * Suggestions for the add field of the shopping list. `known` is the typed
 * history, most often first, and keeps that order. Text is folded (no accents,
 * lower case). A name that starts with the text comes first, then a name that
 * holds it (two letters or more). When the text starts with an amount, the name
 * is matched after the amount and up to two more words (a unit, "de"): the
 * longest text with a match wins. A name equal to the text is left out.
 */
export function matchItems(known: readonly string[], text: string, limit = 6): ItemMatches {
	const words = [...text.matchAll(/\S+/g)];
	const starts = AMOUNT.test(words[0]?.[0] ?? '') ? Math.min(words.length - 1, MAX_PREFIX_WORDS) : 0;
	for (let i = 0; i <= starts; i++) {
		const start = words[i]?.index;
		if (start === undefined) break;
		if (i > 0 && AMOUNT.test(words[i]![0]) && i === words.length - 1) break;
		const names = matchNames(known, foldForSearch(text.slice(start).trim()), limit);
		if (names.length > 0) return { prefix: text.slice(0, start), names };
	}
	return { prefix: '', names: [] };
}

function matchNames(known: readonly string[], query: string, limit: number): string[] {
	if (query === '' || AMOUNT.test(query[0]!)) return [];
	const first: string[] = [];
	const inside: string[] = [];
	const seen = new Set<string>();
	for (const name of known) {
		const folded = foldForSearch(name);
		if (folded === query || seen.has(folded)) continue;
		seen.add(folded);
		if (folded.startsWith(query)) first.push(name);
		else if (query.length >= 2 && folded.includes(query)) inside.push(name);
	}
	return [...first, ...inside].slice(0, limit);
}
