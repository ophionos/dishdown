/**
 * Builds a GalleryItem from a recipe's frontmatter. Dishdown code, not from the
 * plugin: the plugin read these fields from Obsidian's TFile and metadata cache.
 */
import type { RecipeBoxSettings } from "../settings/settings-types";
import { readRecipeMeta } from "../parser/recipe-meta-read";
import { readRating } from "../parser/rating-read";
import type { GalleryItem } from "./gallery-types";

const CREATED_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/;

/**
 * Epoch ms of a frontmatter `created` value ("2026-08-09 23:30", "2026-08-09",
 * or a Date), read as local time. Null when it is absent or does not parse.
 */
export function parseCreatedValue(value: unknown): number | null {
	if (value instanceof Date) return isNaN(value.getTime()) ? null : value.getTime();
	if (typeof value !== "string") return null;
	const m = value.trim().match(CREATED_RE);
	if (!m) return null;
	const date = new Date(
		Number(m[1]),
		Number(m[2]) - 1,
		Number(m[3]),
		Number(m[4] ?? 0),
		Number(m[5] ?? 0),
		Number(m[6] ?? 0),
	);
	return isNaN(date.getTime()) ? null : date.getTime();
}

export interface GalleryItemInput {
	path: string;
	title: string;
	tags: string[];
	/** Ingredient names for the search (#131). Absent means none. */
	ingredients?: string[];
	frontmatter: Record<string, unknown>;
	/** File modification time, epoch ms. */
	modified: number;
}

export interface GalleryItemSettings {
	/** Frontmatter key of the 0-5 star rating. The plugin's default is "rating". */
	ratingProperty: string;
	/** Frontmatter key of the creation date. Dishdown's note shape uses "created". */
	createdProperty: string;
}

export const DEFAULT_GALLERY_ITEM_SETTINGS: GalleryItemSettings = {
	ratingProperty: "rating",
	createdProperty: "created",
};

export function buildGalleryItem(
	input: GalleryItemInput,
	settings: RecipeBoxSettings,
	itemSettings: GalleryItemSettings = DEFAULT_GALLERY_ITEM_SETTINGS,
): GalleryItem {
	const slash = input.path.lastIndexOf("/");
	return {
		path: input.path,
		title: input.title,
		folder: slash > 0 ? input.path.slice(0, slash) : "",
		tags: input.tags,
		ingredients: input.ingredients ?? [],
		frontmatter: input.frontmatter,
		meta: readRecipeMeta(input.frontmatter, settings),
		rating: readRating(input.frontmatter, itemSettings.ratingProperty),
		created: parseCreatedValue(input.frontmatter[itemSettings.createdProperty]) ?? input.modified,
		modified: input.modified,
	};
}
