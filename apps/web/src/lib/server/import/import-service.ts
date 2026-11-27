/**
 * Recipe import into the New recipe form (DESIGN.md §11 step 6d, **Decided**:
 * from a URL and from pasted text). Import never writes a note: it answers an
 * ExtractedRecipe that the page puts into the form. The note is written by
 * the normal create, which also downloads the image (`saveImportedImage`).
 *
 * The flow follows the plugin's import-submit.ts: Instagram is refused,
 * YouTube and TikTok are read from the page's meta description with the text
 * parser, and every other page from its schema.org Recipe data. Five
 * Portuguese sites have a per-site rule (`site-rules.ts`). A page without
 * either is read as text (`pageMainText`), only when the text parser finds
 * ingredients or steps, and always with a warning.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	detectPlatform,
	extractRecipeFromText,
	extractSocialMeta,
	resolveImportLabels,
	schemaRecipeToExtracted,
	titleToFilename,
	type ExtractedRecipe,
	type ImportedGroup
} from '@dishdown/core';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import type { ImportResponse, ImportWarning } from '#lib/import-types.ts';
import { MAX_ITEM, MAX_ITEMS, MAX_TITLE } from '#lib/recipe-edit-types.ts';
import { SNIFFED_EXTENSION, sniffImage } from '../image-sniff.ts';
import { decodeHtml, findRecipeInHtml, pageMainText } from './html-recipe.ts';
import { FetchError, fetchPublic } from './safe-fetch.ts';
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

export type Fetcher = typeof fetchPublic;

export const MAX_IMPORT_TEXT = 100_000;
const PAGE_ACCEPT = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5';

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

export async function importFromUrl(raw: string, locale: string, fetcher: Fetcher = fetchPublic): Promise<ImportResult> {
	const url = raw.trim();
	if (!url) throw new ImportError('importUrlMissing', 'Enter a web address.', 400);
	const platform = detectPlatform(url);
	if (platform === 'instagram') {
		throw new ImportError('importInstagram', 'Instagram pages cannot be read. Copy the caption and use "Read text".');
	}
	let page;
	try {
		page = await fetcher(url, { accept: PAGE_ACCEPT });
	} catch (e) {
		if (e instanceof FetchError) throw new ImportError(e.code, e.message, 422, e.params);
		throw e;
	}
	const type = page.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
	if (type && !/^(?:text\/html|application\/xhtml\+xml|text\/plain)$/.test(type)) {
		throw new ImportError('importNotWebPage', 'That address is not a web page.');
	}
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

	// A per-site rule (DESIGN.md §11 step 6, **Decided**) for the address given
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

export function importFromText(text: string, title: string, locale: string): ImportResult {
	const trimmed = text.trim();
	if (!trimmed) throw new ImportError('importTextMissing', 'Paste the recipe text first.', 400);
	if (trimmed.length > MAX_IMPORT_TEXT) throw new ImportError('importTextTooLong', 'The text is too long.', 413);
	const recipe = fitExtracted(extractRecipeFromText(trimmed, title.trim() || undefined, resolveImportLabels(locale)), null);
	return { recipe, warning: emptyListsWarning(recipe) };
}

/**
 * Downloads an imported recipe's image into `images/` as it is (**Decided**:
 * no resize), with a name from the title that never overwrites a file.
 * Answers the path to put in the note ("images/Bacalhau à Brás.jpg"), or null
 * when the download or the type check fails: the caller keeps the URL.
 */
export async function saveImportedImage(
	imageUrl: string,
	title: string,
	dataDir: string,
	fetcher: Fetcher = fetchPublic
): Promise<string | null> {
	let bytes: Uint8Array;
	try {
		bytes = (await fetcher(imageUrl, { accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9,*/*;q=0.1' })).body;
	} catch (e) {
		if (e instanceof FetchError) return null;
		throw e;
	}
	const type = sniffImage(bytes);
	if (!type) return null;
	const ext = SNIFFED_EXTENSION[type]!;
	// No leading dot (a hidden file is not indexed), and a length that every file system takes.
	const stem = titleToFilename(title).replace(/^\.+/, '').slice(0, 100).trim() || 'Recipe';
	const dir = join(dataDir, 'images');
	await mkdir(dir, { recursive: true });
	for (let n = 1; n <= 100; n++) {
		const name = `${n === 1 ? stem : `${stem} ${n}`}.${ext}`;
		try {
			await writeFile(join(dir, name), bytes, { flag: 'wx' });
			return `images/${name}`;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
		}
	}
	return null;
}
