import { foldForSearch } from '@dishdown/core';

/**
 * Recipe title matching for the plan's add form. Text is folded (no accents,
 * lower case), so "bras" finds "Bacalhau à Brás", which the browser's
 * `<datalist>` did not.
 */
export interface TitleOption {
	slug: string;
	title: string;
}

function words(folded: string): string[] {
	return folded.split(/[^\p{L}\p{N}]+/u).filter((w) => w !== '');
}

/**
 * The options whose title holds every word of `text`, best first: the title
 * starts with the text, then every word starts a title word, then the rest.
 */
export function matchRecipes<T extends TitleOption>(options: readonly T[], text: string, limit = 8): T[] {
	const query = foldForSearch(text.trim());
	const queryWords = words(query);
	if (queryWords.length === 0) return [];
	const ranked: { option: T; rank: number }[] = [];
	for (const option of options) {
		const title = foldForSearch(option.title);
		if (!queryWords.every((w) => title.includes(w))) continue;
		const titleWords = words(title);
		const rank = title.startsWith(query)
			? 0
			: queryWords.every((q) => titleWords.some((w) => w.startsWith(q)))
				? 1
				: 2;
		ranked.push({ option, rank });
	}
	ranked.sort((a, b) => a.rank - b.rank || a.option.title.localeCompare(b.option.title));
	return ranked.slice(0, limit).map((r) => r.option);
}

/** The option whose title is `text`, ignoring case and accents. */
export function findByTitle<T extends TitleOption>(options: readonly T[], text: string): T | undefined {
	const folded = foldForSearch(text.trim());
	if (folded === '') return undefined;
	return options.find((o) => foldForSearch(o.title) === folded);
}

/**
 * The suggestion to highlight by default: 0 when the text (trimmed, folded) is
 * a prefix of the first match's title, else -1. Enter then picks that title;
 * otherwise Enter keeps the typed text as a meal without a recipe.
 */
export function defaultActive(matches: readonly TitleOption[], text: string): 0 | -1 {
	const query = foldForSearch(text.trim());
	if (query === '' || matches.length === 0) return -1;
	return foldForSearch(matches[0]!.title).startsWith(query) ? 0 : -1;
}
