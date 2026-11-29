/**
 * A hint for the step view: which ingredients does a step mention? It matches words
 * by name, so it can be wrong in both directions. The page never treats it as a rule.
 */
import { foldForSearch } from '@dishdown/core';

const ENTITIES: Record<string, string> = {
	'&amp;': '&',
	'&lt;': '<',
	'&gt;': '>',
	'&quot;': '"',
	'&#39;': "'",
	'&nbsp;': ' '
};

/** The plain text of a step's html: no tags, common entities decoded, whitespace collapsed. */
export function stepText(html: string): string {
	return html
		// A space, so the words of two blocks ("<li>sal</li><li>alho</li>") stay apart.
		.replace(/<[^>]*>/g, ' ')
		.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
		.replace(/\s+/g, ' ')
		.trim();
}

const STOPWORDS = new Set([
	'de', 'do', 'da', 'dos', 'das', 'com', 'sem', 'para', 'por', 'uma', 'uns', 'umas',
	'the', 'and', 'with', 'for', 'of', 'fresh', 'chopped', 'picado', 'picada', 'picados', 'picadas', 'fresco', 'fresca'
]);

function words(text: string): string[] {
	return foldForSearch(text)
		.split(/[^\p{L}\p{N}]+/u)
		.filter((w) => w !== '');
}

/** The word without a plural ending. "es" is tried too, so "tomates" meets "tomate". */
function stems(word: string): string[] {
	const out = [word];
	if (word.length > 3 && word.endsWith('s')) out.push(word.slice(0, -1));
	if (word.length > 4 && word.endsWith('es')) out.push(word.slice(0, -2));
	return out;
}

/** The indices of the names that the step text mentions, in input order. */
export function ingredientsForStep(stepPlainText: string, names: readonly (string | null)[]): number[] {
	const stepStems = new Set(words(stepPlainText).flatMap(stems));
	const found: number[] = [];
	names.forEach((name, index) => {
		if (!name) return;
		const keys = words(name).filter((w) => w.length >= 3 && !STOPWORDS.has(w));
		if (keys.some((key) => stems(key).some((s) => stepStems.has(s)))) found.push(index);
	});
	return found;
}
