// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import { withDotDecimals } from "../parser/number-commas";

/**
 * Extracts the leading numeric value from a nutrient string such as "12.5g", "12,5 g" or "1,200 kcal".
 */
const LEADING_NUMBER_RE = /\d+(?:\.\d+)?/;

export function parseNutrient(value: string): number | null {
	const m = withDotDecimals(value).match(LEADING_NUMBER_RE);
	if (!m) return null;
	const n = Number(m[0]);
	return isFinite(n) ? Math.round(n) : null;
}
