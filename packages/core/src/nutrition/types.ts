/**
 * Dishdown (#44): normalised food composition tables. Every source (INSA,
 * CIQUAL, USDA SR Legacy) is converted to this one shape with one nutrient
 * definition (docs/architecture.md "Nutrition estimates"). Unknown is null,
 * never 0.
 */

/** Per 100 g of edible part. */
export interface NutrientValues {
	/** Always recalculated from the macros with the EU 1169/2011 factors. */
	energyKcal: number | null;
	/** g, N × 6.25. */
	protein: number | null;
	/** g. */
	fat: number | null;
	/** g, available carbohydrate (fibre excluded). */
	carbs: number | null;
	/** g. */
	fibre: number | null;
	/** g; given, or sodium × 2.5. */
	salt: number | null;
}

export type NutrientKey = keyof NutrientValues;

export interface NutritionFood {
	/** The source's own food code. */
	id: string;
	name: string;
	group: string;
	/** True for a raw entry, false for a cooked one, null when the name does not say. */
	raw: boolean | null;
	per100g: NutrientValues;
}

export interface NutritionTable {
	format: 1;
	/** "insa", "ciqual", "usda-sr", ... */
	source: string;
	title: string;
	version: string;
	language: string;
	/** The line to show wherever the data is shown. */
	attribution: string;
	foods: NutritionFood[];
}
