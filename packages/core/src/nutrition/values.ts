/**
 * Dishdown (#44): nutrient values as the source tables write them, and the one
 * energy definition. Imports carry `.ts` so the converter script can load this
 * file with Node's type stripping.
 */
import type { NutrientKey, NutrientValues } from "./types.ts";

/** The nutrients in their display order. */
export const NUTRIENT_KEYS: readonly NutrientKey[] = ["energyKcal", "protein", "fat", "carbs", "fibre", "salt"];

/**
 * One cell to a number. A dash, an empty cell or other text is unknown (null);
 * "traces" and "< x" count as 0. A decimal comma is read as a point.
 */
export function parseNutrientValue(text: string): number | null {
	const t = text.trim().toLowerCase();
	if (!t || t === "-") return null;
	if (t === "traces" || t === "trace") return 0;
	if (/^<\s*\d+(?:[.,]\d+)?$/.test(t)) return 0;
	if (!/^-?\d+(?:[.,]\d+)?(?:e[-+]?\d+)?$/.test(t)) return null;
	const n = Number(t.replace(",", "."));
	return Number.isFinite(n) ? n : null;
}

/**
 * Energy in kcal with the EU 1169/2011 factors: 4 carbohydrate, 4 protein,
 * 9 fat, 2 fibre. Unknown fibre counts as 0; unknown protein, fat or carbs
 * makes the energy unknown.
 */
export function energyFromMacros(v: Pick<NutrientValues, "protein" | "fat" | "carbs" | "fibre">): number | null {
	if (v.protein === null || v.fat === null || v.carbs === null) return null;
	return 4 * v.carbs + 4 * v.protein + 9 * v.fat + 2 * (v.fibre ?? 0);
}

/** At most 3 decimals, which also removes spreadsheet float noise. */
export function roundStored(n: number): number {
	return Math.round(n * 1000) / 1000;
}
