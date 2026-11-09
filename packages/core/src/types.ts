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
