// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Reads a 0-5 star rating from a frontmatter property. Dishdown: only the pure
 * reader from the plugin's src/ui/recipe-view/rating.ts; the star widget and
 * the frontmatter write stay in the UI and the writer.
 */
export const RATING_STAR_COUNT = 5;

export function readRating(fm: Record<string, unknown>, property: string): number {
	const raw = fm[property];
	const n = typeof raw === "number" ? raw : typeof raw === "string" ? parseFloat(raw) : NaN;
	if (!isFinite(n)) return 0;
	return Math.min(RATING_STAR_COUNT, Math.max(0, Math.round(n)));
}
