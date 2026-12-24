// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Extracts Open Graph / Twitter Card title and description from HTML, used as
 * the recipe source for social platforms that don't expose structured recipe data.
 */
import { decodeHtmlEntities } from "./html-entity-decode";

export interface SocialMeta {
	title: string;
	description: string;
}

// Dishdown: one tag at a time, and one attribute after the other. One pattern for the
// whole tag took minutes on a page of a few KB with unclosed tags. The limits are far
// over a real page: a head has some tens of <meta> tags.
const META_START_RE = /<meta(?=\s)/gi;
const ATTRIBUTE_RE = /[\s/]*([^\s=>"'/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/y;
const MAX_META_TAGS = 1000;
const MAX_META_LENGTH = 20_000;

const TITLE_TAG_RE = /<title[^<>]*>([^<]*)<\/title>/i;
const YOUTUBE_SUFFIX_RE = /(?<!\s)\s*-\s*YouTube\s*$/i;

/** The key (property or name, the first of them) and the content of one tag's attributes. */
function readMetaTag(attributes: string): { key: string; content: string } | null {
	let key: string | null = null;
	let content: string | null = null;
	ATTRIBUTE_RE.lastIndex = 0;
	let m: RegExpExecArray | null;
	while ((m = ATTRIBUTE_RE.exec(attributes)) !== null) {
		const name = m[1]!.toLowerCase();
		const value = m[2] ?? m[3] ?? m[4] ?? "";
		if (name === "property" || name === "name") key ??= value;
		else if (name === "content") content ??= value;
	}
	return key && content !== null ? { key: key.toLowerCase(), content } : null;
}

function extractMeta(html: string): Map<string, string> {
	const map = new Map<string, string>();
	let count = 0;
	for (const m of html.matchAll(META_START_RE)) {
		if (++count > MAX_META_TAGS) break;
		const start = m.index + m[0].length;
		const tag = readMetaTag(html.slice(start, start + MAX_META_LENGTH));
		if (tag && !map.has(tag.key)) map.set(tag.key, tag.content);
	}
	return map;
}

export function extractSocialMeta(html: string): SocialMeta {
	const meta = extractMeta(html);

	let title =
		meta.get("og:title") ??
		meta.get("twitter:title") ??
		TITLE_TAG_RE.exec(html)?.[1] ??
		"";
	let description =
		meta.get("og:description") ??
		meta.get("twitter:description") ??
		meta.get("description") ??
		"";

	title = decodeHtmlEntities(title).replace(YOUTUBE_SUFFIX_RE, "").trim();
	description = decodeHtmlEntities(description).trim();

	return { title, description };
}
