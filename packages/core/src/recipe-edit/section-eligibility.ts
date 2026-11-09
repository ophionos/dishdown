// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Decides whether an Ingredients or Steps section is simple enough for the
 * structured editor to rewrite without losing anything. The editor models a
 * section as groups of single-line list items, so any other content (prose,
 * nested bullets, multi-line steps, quotes, tables, code...) would be dropped
 * or flattened on save. Such sections are left alone and edited as Markdown.
 */
import { HEADING_RE, type SectionSpan } from "./section-locate";

// Column-0 list item with real text. "- " alone or an indented bullet does not qualify.
const LIST_ITEM_RE = /^(?:[-*+]|\d+\.)\s+\S/;
// "* * *" and "- - -" would otherwise pass LIST_ITEM_RE as an item containing "* *".
const THEMATIC_BREAK_RE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;

export function isListItem(line: string): boolean {
	return LIST_ITEM_RE.test(line) && !THEMATIC_BREAK_RE.test(line);
}

/** Numbered or bulleted. Mixed bullet characters render the same and stay eligible, as in the plugin. */
function markerKind(line: string): "ordered" | "bullet" {
	return /^\d/.test(line) ? "ordered" : "bullet";
}

export function isSectionEligible(lines: string[], span: SectionSpan): boolean {
	if (span.unsafe) return false;
	// Dishdown: the form writes one list type per section, so a section that
	// mixes numbered and bulleted items (steps, then tips: 1 corpus file) would
	// be renumbered on save. It stays a Markdown-only section.
	let marker: "ordered" | "bullet" | null = null;
	for (let i = span.start; i < span.end; i++) {
		const line = lines[i]!;
		if (line.trim() === "") continue;
		const heading = line.match(HEADING_RE);
		if (heading) {
			// A heading section's span already ends at the first heading at or
			// above its level. A RecipeMD block ends at a break, so a level-2
			// heading inside it lands here and makes the block ineligible.
			if (heading[1]!.length > span.level) continue;
			return false;
		}
		if (!isListItem(line)) return false;
		const kind = markerKind(line);
		if (marker !== null && kind !== marker) return false;
		marker = kind;
	}
	return true;
}
