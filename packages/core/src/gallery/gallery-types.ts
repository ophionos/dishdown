// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Shapes for the gallery's sort and filter logic.
 *
 * Dishdown: the plugin sorted and filtered Obsidian TFile objects and read
 * frontmatter from the metadata cache on every comparison. Here the server
 * builds one plain GalleryItem per recipe (frontmatter already read through
 * readRecipeMeta and readRating), and the same functions run on the server or
 * in the browser.
 */
import type { RecipeMeta } from "../parser/recipe-meta-read";
import type { FieldFilter } from "../discovery/filter-types";

export type GallerySortField =
	| "title"
	| "date-added"
	| "date-modified"
	| "last-cooked"
	| "rating"
	| "times-cooked";
export type GallerySortDirection = "asc" | "desc";

/** One recipe as the gallery sorts and filters it. JSON-safe. */
export interface GalleryItem {
	/** Path relative to the recipes folder, "/" separated, with the ".md". */
	path: string;
	title: string;
	/** Folder relative to the recipes folder, "/" separated; "" for the top level. */
	folder: string;
	/** Frontmatter tags without a leading "#" (see frontmatterTags). */
	tags: string[];
	/**
	 * The ingredient names, for the search (#131): each line's parsed name, or
	 * its text when it does not parse. Empty for a note without ingredients.
	 */
	ingredients: string[];
	frontmatter: Record<string, unknown>;
	meta: RecipeMeta;
	/** 0-5, from readRating. */
	rating: number;
	/**
	 * When the recipe was added, epoch ms: the frontmatter `created` date when
	 * it parses, else the file's modification time. Never the file's ctime: in
	 * Node that is the inode change time, not the creation time.
	 */
	created: number;
	/** File modification time, epoch ms. */
	modified: number;
}

// All gallery filter/sort state travels together as one unit.
export interface GalleryFilterState {
	sortField: GallerySortField;
	sortDirection: GallerySortDirection;
	folder: string | null;
	favoriteOnly: boolean;
	tag: string | null;
	minRating: number;
	neverCooked: boolean;
	excludeAllergens: boolean;
	search: string;
	// Generic per-property filters (season, cuisine, difficulty, ...), ANDed
	// with each other and with the fixed facets above.
	fieldFilters: FieldFilter[];
}

export const DEFAULT_GALLERY_STATE: GalleryFilterState = {
	sortField: "title",
	sortDirection: "asc",
	folder: null,
	favoriteOnly: false,
	tag: null,
	minRating: 0,
	neverCooked: false,
	excludeAllergens: false,
	search: "",
	fieldFilters: [],
};
