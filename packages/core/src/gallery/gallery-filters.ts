// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Gallery filter set: a fixed set of facets (search/folder/favorite/tag/
 * allergen/rating/never-cooked) ANDed with an open-ended list of per-property
 * filters (state.fieldFilters) built on the generic discovery/filter-evaluate.ts
 * FieldFilter engine -- the same engine the meal suggester's mode filters use.
 *
 * Dishdown: works on GalleryItem instead of TFile + CachedMetadata, and the
 * search ignores accents as well as case ("bras" finds "Bacalhau à Brás").
 * #131: the search also matches tags, folders and ingredients (gallery-search.ts).
 */
import { matchingAllergens } from "../parser/recipe-meta-read";
import { matchesFilters } from "../discovery/filter-evaluate";
import type { GalleryFilterState, GalleryItem } from "./gallery-types";
import { matchesSearch, parseSearch } from "./gallery-search";

export interface GalleryFilterOptions {
	/** The household's allergens, for the excludeAllergens facet. */
	myAllergens: readonly string[];
}

/** Lower case without diacritics, for the search box. */
export function foldForSearch(text: string): string {
	return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Recursive folder match: the item is inside `folder` or one of its subfolders. */
function inFolder(item: GalleryItem, folder: string): boolean {
	const base = folder.replace(/\/$/, "");
	return item.folder === base || item.folder.startsWith(base + "/");
}

export function matchesGalleryFilters(
	item: GalleryItem,
	state: GalleryFilterState,
	options: GalleryFilterOptions,
): boolean {
	// Dishdown (#131): titles, tags, folders and ingredients; see gallery-search.ts.
	if (!matchesSearch(item, parseSearch(state.search))) return false;

	if (state.folder && !inFolder(item, state.folder)) return false;

	if (state.favoriteOnly && !item.meta.favorite) return false;

	if (state.tag && !item.tags.includes(state.tag)) return false;

	if (state.excludeAllergens && matchingAllergens(item.meta.allergens, [...options.myAllergens]).length > 0) {
		return false;
	}

	if (state.minRating > 0 && item.rating < state.minRating) return false;

	if (state.neverCooked && item.meta.cookedCount !== 0) return false;

	if (state.fieldFilters.length > 0 && !matchesFilters(item.frontmatter, item.tags, state.fieldFilters)) return false;

	return true;
}

/** The items that pass every filter, in their original order. */
export function filterGalleryItems<T extends GalleryItem>(
	items: readonly T[],
	state: GalleryFilterState,
	options: GalleryFilterOptions,
): T[] {
	return items.filter((item) => matchesGalleryFilters(item, state, options));
}

/** Distinct folder paths present among the given items, sorted alphabetically. */
export function distinctFolders(items: readonly GalleryItem[]): string[] {
	const set = new Set<string>();
	for (const item of items) {
		if (item.folder) set.add(item.folder);
	}
	return [...set].sort((a, b) => a.localeCompare(b));
}

/** Distinct tags present among the given items, sorted alphabetically. */
export function distinctTags(items: readonly GalleryItem[]): string[] {
	const set = new Set<string>();
	for (const item of items) {
		for (const tag of item.tags) set.add(tag);
	}
	return [...set].sort((a, b) => a.localeCompare(b));
}
