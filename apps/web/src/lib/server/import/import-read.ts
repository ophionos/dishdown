/**
 * Reads a recipe from a fetched page or a pasted text: the part of import that
 * works on content from strangers. A hostile page can make this run for hours
 * (cheerio on a deep or very wide page) or overflow the stack, and it is
 * synchronous. So the server never calls it: `import-runner.ts` runs it in a
 * process of its own with a time and a memory limit. This module must not use the file
 * system, the network, the app state or the environment.
 */
import {
	detectPlatform,
	extractRecipeFromText,
	extractSocialMeta,
	resolveImportLabels,
	schemaRecipeToExtracted,
	type ExtractedRecipe,
	type ImportedGroup
} from '@dishdown/core';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import type { ImportResponse, ImportWarning } from '#lib/import-types.ts';
import { MAX_ITEM, MAX_ITEMS, MAX_TITLE } from '#lib/recipe-edit-types.ts';
import { decodeHtml, findRecipeInHtml, pageMainText } from './html-recipe.ts';
import { extractWithSiteRule, siteRuleFor } from './site-rules.ts';

/** A refused import: an English message, the HTTP status, and a code for the form's text (`lib/error-codes.ts`). */
export class ImportError extends Error {
	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly status = 422,
		readonly params?: ErrorParams
	) {
		super(message);
	}
}

export type ImportResult = ImportResponse;

/** A fetched page. A type of its own, so the import process does not hold `safe-fetch.ts`. */
export interface FetchedPage {
	/** The URL after redirects. */
	url: string;
	contentType: string;
	body: Uint8Array;
}

export const MAX_IMPORT_TEXT = 100_000;

/** Plain text that a frontmatter value and the form's one-line boxes accept. */
function oneLine(text: string, max: number): string {
	return text.replace(/\s+/g, ' ').trim().slice(0, max);
}

function fitGroups(groups: ImportedGroup[]): ImportedGroup[] {
	return groups.slice(0, MAX_ITEMS).map((g) => ({
		name: g.name === null ? null : oneLine(g.name, MAX_ITEM) || null,
		items: g.items.map((i) => oneLine(i, MAX_ITEM)).filter((i) => i !== '').slice(0, MAX_ITEMS)
	}));
}

/**
 * Fits an extracted recipe to what the create form accepts. Servings goes
 * into the frontmatter as a plain value, so "Serves: 4" and "#" are removed.
 */
export function fitExtracted(recipe: ExtractedRecipe, baseUrl: string | null): ExtractedRecipe {
	return {
		...recipe,
		title: oneLine(recipe.title, MAX_TITLE),
		description: recipe.description.trim().slice(0, 20_000),
		heroImage: absoluteHttpUrl(recipe.heroImage, baseUrl),
		servings: recipe.servings === null ? null : oneLine(recipe.servings.replace(/#/g, '').replace(/:(\s|$)/g, ' '), 50) || null,
		ingredientGroups: fitGroups(recipe.ingredientGroups),
		instructionGroups: fitGroups(recipe.instructionGroups),
		notesGroups: fitGroups(recipe.notesGroups)
	};
}

/** An http(s) URL, resolved against the page; null for anything else (data:, a relative path without a page). */
export function absoluteHttpUrl(value: string | null, baseUrl: string | null): string | null {
	if (!value) return null;
	try {
		const url = baseUrl ? new URL(value.trim(), baseUrl) : new URL(value.trim());
		return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
	} catch {
		return null;
	}
}

function emptyListsWarning(recipe: ExtractedRecipe): ImportWarning | null {
	const noIngredients = recipe.ingredientGroups.every((g) => g.items.length === 0);
	const noSteps = recipe.instructionGroups.every((g) => g.items.length === 0);
	const empty = (message: string, missing: string): ImportWarning => ({ message, code: 'importEmpty', params: { missing } });
	if (noIngredients && noSteps) return empty('No ingredients or steps were found. Add them before you save.', 'both');
	if (noIngredients) return empty('No ingredients were found. Add them before you save.', 'ingredients');
	if (noSteps) return empty('No steps were found. Add them before you save.', 'steps');
	return null;
}

/** Reads the recipe from the page that `url` answered. */
export function readPage(page: FetchedPage, url: string, locale: string): ImportResult {
	const type = page.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
	if (type && !/^(?:text\/html|application\/xhtml\+xml|text\/plain)$/.test(type)) {
		throw new ImportError('importNotWebPage', 'That address is not a web page.');
	}
	const platform = detectPlatform(url);
	const html = decodeHtml(page.body, page.contentType);

	if (platform === 'youtube' || platform === 'tiktok') {
		const meta = extractSocialMeta(html);
		if (!meta.title && !meta.description) throw new ImportError('importNoMeta', 'The page has no title or description to read.');
		const recipe = fitExtracted(
			{ ...extractRecipeFromText(meta.description, meta.title || undefined, resolveImportLabels(locale)), sourceUrl: url },
			page.url
		);
		const warning =
			platform === 'tiktok' && meta.description.length < 200
				? { message: 'TikTok can shorten the caption in the page data. Check that every ingredient is there.', code: 'importTiktokShort' as const }
				: emptyListsWarning(recipe);
		return { recipe, warning };
	}

	// A per-site rule for the address given
	// or the final one. Each rule says whether it runs before the schema.org
	// reader (site-rules.ts); all run before the text fallback.
	const site = siteRuleFor(url, page.url);
	const fromSite = (): ImportResult | null => {
		const extracted = extractWithSiteRule(html, url, site);
		if (!extracted) return null;
		const recipe = fitExtracted(extracted, page.url);
		return { recipe, warning: emptyListsWarning(recipe) };
	};
	if (site?.beforeSchema) {
		const result = fromSite();
		if (result) return result;
	}

	const node = findRecipeInHtml(html);
	const extracted = node ? schemaRecipeToExtracted(node, url) : null;
	if (extracted) {
		const recipe = fitExtracted(extracted, page.url);
		return { recipe, warning: emptyListsWarning(recipe) };
	}

	if (site && !site.beforeSchema) {
		const result = fromSite();
		if (result) return result;
	}

	// No recipe data: read the page's main text as pasted text (**Decided**).
	const main = pageMainText(html);
	const title = main.title || extractSocialMeta(html).title;
	const fromText = fitExtracted(
		{ ...extractRecipeFromText(main.text.slice(0, MAX_IMPORT_TEXT), title || undefined, resolveImportLabels(locale)), sourceUrl: url },
		page.url
	);
	if (fromText.ingredientGroups.every((g) => g.items.length === 0) && fromText.instructionGroups.every((g) => g.items.length === 0)) {
		throw new ImportError('importNoRecipe', 'Dishdown could not find a recipe on this page. Copy the recipe text and use "Read text".');
	}
	return {
		// The text has no image; the page's share image is the best guess.
		recipe: { ...fromText, heroImage: fromText.heroImage ?? absoluteHttpUrl(main.image, page.url), description: fromText.description.slice(0, 2000) },
		warning: { message: 'This page has no recipe data, so Dishdown read its text. Check every field before you save.', code: 'importTextFallback' }
	};
}

export function readText(text: string, title: string, locale: string): ImportResult {
	const trimmed = text.trim();
	if (!trimmed) throw new ImportError('importTextMissing', 'Paste the recipe text first.', 400);
	if (trimmed.length > MAX_IMPORT_TEXT) throw new ImportError('importTextTooLong', 'The text is too long.', 413);
	const recipe = fitExtracted(extractRecipeFromText(trimmed, title.trim() || undefined, resolveImportLabels(locale)), null);
	return { recipe, warning: emptyListsWarning(recipe) };
}
