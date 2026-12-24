const TAG_RE = /<[^>]*>/g;

/**
 * Dishdown: replaces each HTML tag. Only the text up to the last ">" is searched:
 * without that, each "<" of a text like "<<<<" is read to the end, which takes
 * minutes on a hostile page.
 */
export function stripTags(text: string, replacement: string): string {
	const end = text.lastIndexOf(">") + 1;
	return text.slice(0, end).replace(TAG_RE, replacement) + text.slice(end);
}
