/**
 * Finds the schema.org Recipe in a web page (DESIGN.md §11 step 6d, **Decided**:
 * Dishdown's own reader on cheerio, not recipe-scrapers). JSON-LD first, then
 * microdata. Core's `findSchemaRecipe` and `schemaRecipeToExtracted` do the rest.
 *
 * cheerio/slim parses with htmlparser2 only (no parse5), which is enough to
 * read scripts and attributes.
 */
import { load, type CheerioAPI } from 'cheerio/slim';
import type { AnyNode, Element } from 'domhandler';
import { findSchemaRecipe, type JsonObject } from '@dishdown/core';

/** The page text: the charset from the header, else from a meta tag, else UTF-8. */
export function decodeHtml(body: Uint8Array, contentType: string): string {
	let charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
	if (!charset) {
		const head = new TextDecoder('latin1').decode(body.subarray(0, 4096));
		charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
	}
	try {
		return new TextDecoder(charset ?? 'utf-8').decode(body);
	} catch {
		return new TextDecoder('utf-8').decode(body); // an unknown label
	}
}

/** JSON.parse, then a second try without what pages often get wrong. */
function parseJsonLd(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		const repaired = text
			.replace(/^\s*(?:<!--|\/\/\s*<!\[CDATA\[|<!\[CDATA\[)/, '')
			.replace(/(?:-->|\/\/\s*\]\]>|\]\]>)\s*$/, '')
			// Raw line breaks and tabs inside strings are not valid JSON.
			.replace(/[\u0000-\u001f]+/g, ' ')
			.replace(/,\s*([}\]])/g, '$1');
		try {
			return JSON.parse(repaired);
		} catch {
			return null;
		}
	}
}

export function recipeFromJsonLd($: CheerioAPI): JsonObject | null {
	for (const el of $('script').toArray()) {
		const type = ($(el).attr('type') ?? '').trim().toLowerCase();
		if (type !== 'application/ld+json') continue;
		const found = findSchemaRecipe(parseJsonLd($(el).text()));
		if (found) return found;
	}
	return null;
}

const BLOCK = new Set(['p', 'div', 'li', 'br', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ol', 'ul', 'section', 'article']);

/** Text with a line break around block elements, so a list of steps stays a list of lines. */
function blockText(node: AnyNode): string {
	if (node.type === 'text') return (node as unknown as { data: string }).data;
	if (node.type !== 'tag') return '';
	const el = node as Element;
	if (el.name === 'script' || el.name === 'style') return '';
	const inner = el.children.map(blockText).join('');
	return BLOCK.has(el.name) ? `\n${inner}\n` : inner;
}

/** An itemprop value by element, as the microdata spec reads it. */
function propValue($: CheerioAPI, el: Element): unknown {
	if (el.attribs['itemscope'] !== undefined) return microdataItem($, el);
	switch (el.name) {
		case 'meta':
			return el.attribs['content'] ?? '';
		case 'img':
		case 'audio':
		case 'video':
		case 'source':
		case 'embed':
		case 'iframe':
			return el.attribs['src'] ?? '';
		case 'a':
		case 'area':
		case 'link':
			return el.attribs['href'] ?? '';
		case 'object':
			return el.attribs['data'] ?? '';
		case 'data':
		case 'meter':
			return el.attribs['value'] ?? '';
		case 'time':
			return el.attribs['datetime'] ?? $(el).text();
		default:
			return el.attribs['content'] ?? blockText(el).trim();
	}
}

/** One microdata item as a JSON-LD-like object: `@type` from itemtype, one key per itemprop. */
function microdataItem($: CheerioAPI, item: Element): JsonObject {
	const out: JsonObject = {};
	const type = item.attribs['itemtype'];
	if (type) out['@type'] = type.trim().split(/\s+/);
	for (const el of $(item).find('[itemprop]').toArray()) {
		// Only the properties of this item: the nearest itemscope above is `item`.
		if ($(el).parent().closest('[itemscope]')[0] !== item) continue;
		const value = propValue($, el);
		for (const name of (el.attribs['itemprop'] ?? '').trim().split(/\s+/)) {
			if (!name) continue;
			const prev = out[name];
			out[name] = prev === undefined ? value : Array.isArray(prev) ? [...prev, value] : [prev, value];
		}
	}
	return out;
}

export function recipeFromMicrodata($: CheerioAPI): JsonObject | null {
	for (const el of $('[itemscope][itemtype]').toArray()) {
		if (!/schema\.org\/Recipe$/i.test((el.attribs['itemtype'] ?? '').trim().split(/\s+/)[0] ?? '')) continue;
		// A top-level item only; a Recipe nested in another item is found when that one is read.
		return microdataItem($, el);
	}
	return null;
}

/** The page's Recipe node, from JSON-LD or else microdata, or null. */
export function findRecipeInHtml(html: string): JsonObject | null {
	const $ = load(html);
	return recipeFromJsonLd($) ?? recipeFromMicrodata($);
}

/** Elements that are never the recipe: code, page furniture, forms. */
const NOT_CONTENT = 'script, style, noscript, template, nav, header, footer, aside, form, iframe, svg, button, select';

/**
 * The page's main text, one block per line, for the pasted-text parser
 * (DESIGN.md §11 step 6, **Decided**: the fallback for a page without recipe
 * data). `main`, else `article`, else the body.
 */
export function pageMainText(html: string): { title: string; text: string; image: string | null } {
	const $ = load(html);
	const image =
		['og:image', 'og:image:url', 'twitter:image']
			.map((key) => $(`meta[property="${key}"], meta[name="${key}"]`).first().attr('content')?.trim())
			.find((v) => v) ?? null;
	$(NOT_CONTENT).remove();
	const root = [$('main').first(), $('article').first(), $('body').first()].find((r) => r.length > 0 && r.text().trim() !== '');
	const node = root?.[0];
	const text = (node ? blockText(node) : '')
		.split('\n')
		.map((line) => line.replace(/\s+/g, ' ').trim())
		.filter((line) => line !== '')
		.join('\n');
	const title = (root?.find('h1').first().text() || $('h1').first().text()).replace(/\s+/g, ' ').trim();
	return { title, text, image };
}
