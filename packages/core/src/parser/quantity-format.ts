// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Formats a numeric quantity for display, snapping near-integers and expressing
 * common fractions as "1 1/2" rather than "1.5". Metric units are the exception:
 * nobody measures "41 2/3 g", so they get plain decimals instead.
 */
import { parseLeadingQuantity, THOUSANDS_UNITS } from "./quantity-parse";

const DENOMINATORS = [2, 3, 4, 6, 8];
const SNAP_TOLERANCE = 0.02;
const FRACTION_TOLERANCE = 0.04;

function nearestFraction(value: number): { num: number; den: number } | null {
	let best: { num: number; den: number; diff: number } | null = null;
	for (const den of DENOMINATORS) {
		const num = Math.round(value * den);
		const diff = Math.abs(value - num / den);
		if (diff <= FRACTION_TOLERANCE) {
			if (!best || diff < best.diff || (diff === best.diff && den < best.den)) {
				best = { num, den, diff };
			}
		}
	}
	return best ? { num: best.num, den: best.den } : null;
}

// Canonical unit spellings (see ingredient-units.ts) that read as decimals.
const METRIC_UNITS = new Set(["g", "kg", "mg", "ml", "l"]);

// Precision shrinks as the amount grows: 12.5 g yeast and 0.25 l stock are
// amounts the author wrote and must survive at 1x, while 630.666 ml is only
// noise from scaling. Trailing zeros are trimmed so whole values stay "2".
// The 3-decimal fallback stops a tiny nonzero amount (0.004 g) rounding to "0".
function formatMetric(qty: number): string {
	const abs = Math.abs(qty);
	const sign = qty < 0 ? "-" : "";
	if (abs >= 100) return `${sign}${Math.round(abs)}`;
	const places = abs >= 10 ? 1 : 2;
	const rounded = parseFloat(abs.toFixed(places));
	if (rounded > 0) return `${sign}${rounded}`;
	return `${sign}${parseFloat(abs.toFixed(3))}`;
}

export function formatQuantity(qty: number | null, unit = ""): string {
	if (qty === null || isNaN(qty)) return "";
	if (qty === 0) return "0";
	if (METRIC_UNITS.has(unit)) return formatMetric(qty);

	const negative = qty < 0;
	const abs = Math.abs(qty);
	const prefix = negative ? "-" : "";

	const whole = Math.floor(abs);
	const frac = abs - whole;

	if (Math.abs(frac) <= SNAP_TOLERANCE) return `${prefix}${whole}`;
	if (Math.abs(frac - 1) <= SNAP_TOLERANCE) return `${prefix}${whole + 1}`;

	const fraction = nearestFraction(frac);

	// Dishdown: inside FRACTION_TOLERANCE but outside SNAP_TOLERANCE the nearest
	// fraction can be a whole one: 1.97 gave "1 2/2" and 2.03 gave "2 0/2".
	if (fraction && fraction.num === fraction.den) return `${prefix}${whole + 1}`;
	if (fraction && fraction.num === 0 && whole > 0) return `${prefix}${whole}`;
	if (fraction && fraction.num > 0) {
		const fracStr = `${fraction.num}/${fraction.den}`;
		return whole > 0 ? `${prefix}${whole} ${fracStr}` : `${prefix}${fracStr}`;
	}

	return `${prefix}${abs.toFixed(2)}`;
}

/** Below the step of three decimals, so 1/3 and 2/3 pass as fractions and a step never does. */
const STORED_TOLERANCE = 0.0007;

/**
 * Dishdown (#196): a quantity as text that is stored and read again. The display
 * text when it reads back as the same number ("1 1/2", "0.7"), else up to three
 * decimals: `formatQuantity` rounds 11.96 kg to "12" and 0.008 lb to "0". From 1 g,
 * 1 mg or 1 ml it is two: with three, "1.125 g" would read back as 1125 g in pt-PT (#197).
 */
export function formatStoredQuantity(qty: number | null, unit = ""): string {
	const text = formatQuantity(qty, unit);
	if (qty === null || !text) return text;
	// The app's own text: no words, and a point for the decimals, as in English.
	const read = parseLeadingQuantity(text, { numerals: undefined, locale: "en", unitAfter: () => "" }).quantity;
	if (read !== null && Math.abs(read - qty) <= STORED_TOLERANCE) return text;
	const step = THOUSANDS_UNITS.has(unit) && Math.abs(qty) >= 1 ? 100 : 1000;
	return String(Math.round(qty * step) / step);
}
