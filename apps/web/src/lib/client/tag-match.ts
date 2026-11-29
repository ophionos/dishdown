import { foldForSearch, normaliseTag } from '@dishdown/core';

/**
 * Tag suggestions for the tag field. Text is folded (no accents, lower case).
 * A tag that starts with the text comes first, then a tag that holds it. A tag
 * that is already chosen is left out, whatever its case. No text gives the
 * first tags in the order of `known`.
 */
export function matchTags(known: readonly string[], chosen: readonly string[], text: string, limit = 8): string[] {
	const query = foldForSearch(normaliseTag(text) ?? text.trim().replace(/^#+/, ''));
	const taken = new Set(chosen.map((tag) => foldForSearch(normaliseTag(tag) ?? tag)));
	const starts: string[] = [];
	const holds: string[] = [];
	const seen = new Set<string>();
	for (const tag of known) {
		const folded = foldForSearch(tag);
		if (taken.has(folded) || seen.has(folded)) continue;
		seen.add(folded);
		if (folded.startsWith(query)) starts.push(tag);
		else if (folded.includes(query)) holds.push(tag);
	}
	return [...starts, ...holds].slice(0, limit);
}
