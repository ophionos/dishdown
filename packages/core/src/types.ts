// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Shared domain types used by the parser: ingredients and the ingredient and
 * instruction groups of a recipe body. Only the subset of the plugin's
 * src/types.ts that src/parser imports; the grocery, meal-plan and badge types
 * come over with the modules that use them.
 */

/** A second measure written alongside the first, e.g. the "4 oz" in "125 g / 4 oz rice sticks". */
export interface AlternateMeasure {
	/** Upper bound when the second measure is itself a range ("4-5 oz"). */
	quantity: number;
	quantityMin?: number;
	unit: string;
}

export interface ParsedIngredient {
	/** The amount, or the upper bound when written as a range, so totals and scaling see one number. */
	quantity: number | null;
	/** Lower bound of a range ("2-3 bananas" has quantity 3, quantityMin 2). */
	quantityMin?: number;
	/** Second measure in another unit system, display and export only. */
	alt?: AlternateMeasure;
	unit: string;
	name: string;
	note: string | null;
	tags: string[];
	raw: string;
	/** Set only when the name is one wiki-link and the line has no unit (#36). */
	recipeRef?: RecipeRef;
}

/**
 * Dishdown (#36): an ingredient line that stands for another recipe.
 * `[[Molho holandês]]` is one batch, `*½* [[Molho holandês]]` half of one.
 */
export interface RecipeRef {
	/** The link target as written, without the alias or the heading. */
	target: string;
	/** Batches of the linked recipe at the parent's own scale; always > 0. */
	batches: number;
}

export interface RecipeIngredient extends ParsedIngredient {
	sourcePath: string;
	sourceLabel: string;
}

export interface IngredientGroup {
	heading: string | null;
	lines: string[];
}

export interface InstructionGroup {
	heading: string | null;
	headingLevel: number;
	steps: string[];
}

// Grocery categories (from the plugin's src/types.ts).
export type CategorySource = "dictionary" | "tag" | "tag-then-dictionary";

export interface CategoryOverride {
	match: string;
	category: string;
}

// Grocery list. Dishdown shapes: the plugin kept the
// quantities in a Markdown note; Dishdown stores one row per contribution and
// derives the list from them (grocery/grocery-list.ts).

/** Where a contribution came from. Meal-plan entries are another kind. */
export type GroceryContributionSource =
	| { kind: "recipe"; path: string; title: string }
	| { kind: "manual" };

/** One source's share of a list item, for display. */
export interface GroceryItemSource {
	kind: "recipe" | "manual";
	/** The recipe title, or "" for a manual item (the UI labels it). */
	label: string;
	/** Recipe path relative to the recipes folder. */
	path?: string;
	quantity: number | null;
}

/** One consolidated line of the shopping list. */
export interface GroceryItem {
	key: string;
	name: string;
	unit: string;
	/** Sum of the contributions that have an amount; null when none has one. */
	quantity: number | null;
	category: string;
	sources: GroceryItemSource[];
	checked: boolean;
	/** User id of the last check-off, null when unknown or unchecked. */
	checkedBy: string | null;
	/** Set only when pantry.md has this item (#33). */
	pantry?: PantryMatch;
}

/** Dishdown (#33): how the household's pantry.md covers one list item. */
export interface PantryMatch {
	/** "covered": nothing to buy. "partial": `toBuy` is left to buy. */
	state: "covered" | "partial";
	/** For "partial": the amount left to buy, in the item's unit. */
	toBuy: number | null;
	/** No pantry line had a unit that converts to the item's unit, so nothing was subtracted. */
	unitWarning: boolean;
	/** The reader chose "buy anyway": the item stays in its aisle. */
	buyAnyway: boolean;
	/** Indexes of the pantry.md lines that matched. */
	lines: number[];
}
