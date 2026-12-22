// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * The four standard nutrition fields and their frontmatter readers. From the
 * plugin's ui/recipe-view/nutrition-fields.ts and frontmatter-read-helpers.ts;
 * only what the editor needs came over (not the display scaling).
 */
import type { RecipeBoxSettings } from "../settings/settings-types";
import { withDotDecimals } from "./number-commas";

type FM = Record<string, unknown>;

export type NutritionKey = "caloriesProperty" | "proteinProperty" | "fatProperty" | "carbsProperty";

export interface NutritionFieldDef {
	label: string;
	unit: string;
	settingsKey: NutritionKey;
	aliases: string[];
}

export const NUTRITION_FIELDS: readonly NutritionFieldDef[] = [
	{ label: "Calories", unit: "", settingsKey: "caloriesProperty", aliases: ["calories", "kcal", "cal"] },
	{ label: "Protein", unit: "g", settingsKey: "proteinProperty", aliases: ["protein"] },
	{ label: "Fat", unit: "g", settingsKey: "fatProperty", aliases: ["fat", "total fat"] },
	{ label: "Carbs", unit: "g", settingsKey: "carbsProperty", aliases: ["carbs", "carbohydrates", "carbohydrate"] },
];

export function fmNum(fm: FM, keys: string[]): number | null {
	for (const key of keys) {
		const v = fm[key];
		if (typeof v === "number" && isFinite(v)) return v;
		if (typeof v === "string") {
			const n = parseFloat(withDotDecimals(v));
			if (isFinite(n)) return n;
		}
	}
	return null;
}

// Checks the flat frontmatter first; falls back to a nested `nutrition: {}` sub-object.
export function fmNutrient(fm: FM, keys: string[]): number | null {
	const flat = fmNum(fm, keys);
	if (flat !== null) return flat;
	const nested = fm["nutrition"];
	if (nested && typeof nested === "object" && !Array.isArray(nested)) {
		return fmNum(nested as FM, keys);
	}
	return null;
}

export interface SavedNutrition {
	calories: number | null;
	protein: number | null;
	fat: number | null;
	carbs: number | null;
}

/** The frontmatter keys to try for one field: the configured key first, then the aliases. */
export function nutritionLookupKeys(field: NutritionFieldDef, settings: Pick<RecipeBoxSettings, NutritionKey>): string[] {
	const configuredKey = settings[field.settingsKey];
	return [configuredKey, ...field.aliases.filter((a) => a !== configuredKey)];
}

/** The four values saved in a note's frontmatter (per serving); null when a note has none. */
export function readSavedNutrition(fm: FM, settings: Pick<RecipeBoxSettings, NutritionKey>): SavedNutrition {
	const read = (key: NutritionKey): number | null => {
		const field = NUTRITION_FIELDS.find((f) => f.settingsKey === key)!;
		return fmNutrient(fm, nutritionLookupKeys(field, settings));
	};
	return {
		calories: read("caloriesProperty"),
		protein: read("proteinProperty"),
		fat: read("fatProperty"),
		carbs: read("carbsProperty"),
	};
}
