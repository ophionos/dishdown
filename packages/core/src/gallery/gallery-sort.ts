// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Sort comparators for the gallery grid.
 *
 * Every field shares the same ascending/descending toggle. Each case below
 * computes its natural ascending order (oldest/lowest first) and applies
 * `sign` to flip it for descending -- except "last cooked", where
 * never-cooked recipes always sort last regardless of direction, so that
 * placement is decided before the sign is ever applied.
 *
 * Dishdown: sorts GalleryItem values instead of TFile, so the comparators read
 * precomputed fields instead of the metadata cache. "date-added" uses
 * GalleryItem.created, not the file's ctime.
 */
import type { GalleryItem, GallerySortDirection, GallerySortField } from "./gallery-types";

export interface GallerySortOptions {
	/** Without cook history, "last-cooked" falls back to "date-added". */
	cookHistoryEnabled: boolean;
}

function compareTitleAsc(a: GalleryItem, b: GalleryItem): number {
	return a.title.localeCompare(b.title) || a.path.localeCompare(b.path);
}

function buildComparator(
	field: GallerySortField,
	direction: GallerySortDirection,
): (a: GalleryItem, b: GalleryItem) => number {
	const sign = direction === "desc" ? -1 : 1;

	switch (field) {
		case "date-added":
			return (a, b) => sign * (a.created - b.created) || compareTitleAsc(a, b);

		case "date-modified":
			return (a, b) => sign * (a.modified - b.modified) || compareTitleAsc(a, b);

		case "rating":
			return (a, b) => {
				const diff = a.rating - b.rating;
				return diff !== 0 ? sign * diff : compareTitleAsc(a, b);
			};

		case "times-cooked":
			return (a, b) => {
				const diff = a.meta.cookedCount - b.meta.cookedCount;
				return diff !== 0 ? sign * diff : compareTitleAsc(a, b);
			};

		case "last-cooked":
			return (a, b) => {
				const lastA = a.meta.lastMade;
				const lastB = b.meta.lastMade;
				// Never-cooked recipes always sort last, regardless of direction.
				if (!lastA && !lastB) return compareTitleAsc(a, b);
				if (!lastA) return 1;
				if (!lastB) return -1;
				return sign * lastA.localeCompare(lastB) || compareTitleAsc(a, b);
			};

		case "title":
		default:
			return (a, b) => sign * compareTitleAsc(a, b);
	}
}

/** A sorted copy. The input array is not changed. */
export function sortGalleryItems<T extends GalleryItem>(
	items: readonly T[],
	field: GallerySortField,
	direction: GallerySortDirection,
	options: GallerySortOptions,
): T[] {
	// "Last cooked" needs cook-history dates to mean anything; without cook
	// history enabled there's no meaningful signal, so fall back to the next
	// most useful ordering rather than sorting on an always-empty field.
	const effectiveField = field === "last-cooked" && !options.cookHistoryEnabled ? "date-added" : field;

	return [...items].sort(buildComparator(effectiveField, direction));
}
