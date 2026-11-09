// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/** Strips Obsidian wikilink/embed syntax from a value, returning the bare file path. */
const WIKILINK_RE = /^!?\[\[([^\]#|]+)(?:[#|][^\]]*)?]]/;

export function stripWikilink(value: string): string {
	const m = value.match(WIKILINK_RE);
	return m ? m[1]!.trim() : value;
}
