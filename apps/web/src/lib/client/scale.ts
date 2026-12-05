/**
 * Pure helpers for the servings scaler on the recipe page: the `?scale=` URL
 * parameter, the −/+ steps and the scaled text of one ingredient line.
 *
 * Terms: `scale` is the reader's choice (the URL parameter, default 1). The
 * note's frontmatter `multiplier` is the author's default. The amounts shown
 * use `effective = multiplier * scale`.
 */
import {
	decimalSeparatorFor,
	displayAmount,
	formatScaledIngredient,
	localiseDecimals,
	scaledAmountText,
	scaleNameAmounts,
	scaleNumbers,
	type AmountUnits,
	type ParsedIngredient
} from '@dishdown/core';
import { MAX_SCALE, MIN_SCALE } from '#lib/scale-range.ts';

export { MIN_SCALE, MAX_SCALE };
export const SCALE_PRESETS = [0.5, 1, 2] as const;
/** The −/+ steps when the recipe has no servings count. */
export const SCALE_LADDER = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16, 20] as const;

function round3(n: number): number {
	return Math.round(n * 1000) / 1000;
}

function clampScale(n: number): number {
	return round3(Math.min(MAX_SCALE, Math.max(MIN_SCALE, n)));
}

/**
 * The `?scale=` value as a number. Accepts "2", "0.5", "1,5" and "1/2".
 * Missing, malformed, zero or negative values give 1. Others are clamped to
 * MIN_SCALE..MAX_SCALE.
 */
export function parseScaleParam(value: string | null | undefined): number {
	if (value == null) return 1;
	const text = value.trim();
	let n: number;
	const fraction = /^(\d+(?:[.,]\d+)?)\/(\d+(?:[.,]\d+)?)$/.exec(text);
	if (fraction) {
		n = Number(fraction[1]!.replace(',', '.')) / Number(fraction[2]!.replace(',', '.'));
	} else if (/^\d+(?:[.,]\d+)?$/.test(text) || /^[.,]\d+$/.test(text)) {
		n = Number(text.replace(',', '.'));
	} else {
		return 1;
	}
	if (!Number.isFinite(n) || n <= 0) return 1;
	return clampScale(n);
}

/** The URL value for a scale, or null when the parameter should be left out (scale 1). */
export function formatScaleParam(scale: number): string | null {
	const s = clampScale(scale);
	return s === 1 ? null : String(s);
}

/** A URL with `?scale=` set to the given scale (removed at 1). Other parameters and the hash stay. */
export function withScaleParam(url: URL | string, scale: number): URL {
	const next = new URL(url);
	const value = formatScaleParam(scale);
	if (value === null) next.searchParams.delete('scale');
	else next.searchParams.set('scale', value);
	return next;
}

/**
 * The next scale for the −/+ buttons. With a servings count, one step is one
 * serving of the displayed count; the count never drops below 1. Without
 * one, the scale moves along SCALE_LADDER.
 */
export function stepScale(
	scale: number,
	direction: 1 | -1,
	baseServings: number | null,
	multiplier: number
): number {
	const m = multiplier > 0 ? multiplier : 1;
	if (baseServings && baseServings > 0) {
		const shown = baseServings * m * scale;
		// Step to the next whole serving count: 2.5 goes to 3 or 2.
		const target = direction > 0 ? Math.floor(shown + 1e-9) + 1 : Math.ceil(shown - 1e-9) - 1;
		if (target < 1) return scale;
		return clampScale(target / (baseServings * m));
	}
	if (direction > 0) {
		const next = SCALE_LADDER.find((s) => s > scale + 1e-9);
		return next ?? scale;
	}
	const lower = [...SCALE_LADDER].reverse().find((s) => s < scale - 1e-9);
	return lower ?? scale;
}

export function canStep(scale: number, direction: 1 | -1, baseServings: number | null, multiplier: number): boolean {
	return stepScale(scale, direction, baseServings, multiplier) !== scale;
}

/** A number for display with at most two decimals, in the recipe locale's decimal separator. */
export function formatNumber(n: number, locale: string): string {
	const text = String(Math.round(n * 100) / 100);
	return localiseDecimals(text, decimalSeparatorFor(locale));
}

/** "×2", "×0,5" (pt-PT). */
export function formatScaleLabel(scale: number, locale: string): string {
	return `×${formatNumber(scale, locale)}`;
}

export interface ScaledLineParts {
	/** The scaled amount with its unit, for example "1,5 kg" or "2–3 dente". */
	amount: string;
	/** The rest of the line: joiner, name and note, for example "de alho (picado)". */
	rest: string;
}

/**
 * The scaled text of a parsed line, split into the amount and the rest, or
 * null when the line must stay as the author wrote it: at an effective
 * multiplier of 1, or when the line has no quantity.
 *
 * With `units` (#130, the device's system and the food's density) the amount
 * is converted after scaling, so a line that converts has parts even at an
 * effective multiplier of 1. Without `units`, or as written, nothing changes.
 *
 * The text comes from core's formatScaledIngredient (without #tags), so the
 * page and the Markdown rescaler agree. Ranges use an en dash for display.
 */
export function scaledLineParts(
	parsed: ParsedIngredient | null,
	effective: number,
	joiner: string,
	locale: string,
	units?: AmountUnits
): ScaledLineParts | null {
	if (!parsed || !(effective > 0)) return null;
	const converts =
		units !== undefined &&
		units.system !== 'as-written' &&
		parsed.quantity != null &&
		displayAmount({ ...scaleNumbers(parsed, effective), unit: parsed.unit }, units.system, { locale, density: units.density }) !== null;
	if (effective === 1 && !converts) return null;
	const withUnits = units ? { units } : {};
	const rangeSeparator = '–';
	const sep = decimalSeparatorFor(locale);
	if (parsed.quantity == null) {
		// Only a second amount can change ("sal e 2 folhas de louro", #1).
		const name = scaleNameAmounts(parsed.name, effective, { locale, rangeSeparator, decimalSeparator: sep });
		if (name === parsed.name) return null;
		return { amount: '', rest: formatScaledIngredient(parsed, effective, { joiner, rangeSeparator, includeTags: false, locale, decimalSeparator: sep }) };
	}
	const full = formatScaledIngredient(parsed, effective, { joiner, rangeSeparator, includeTags: false, locale, decimalSeparator: sep, ...withUnits });
	const prefix = scaledAmountText(parsed, effective, { rangeSeparator, locale, ...withUnits });
	if (prefix && full.startsWith(prefix)) {
		return {
			amount: localiseDecimals(prefix, sep),
			rest: full.slice(prefix.length).trim()
		};
	}
	return { amount: '', rest: localiseDecimals(full, sep) };
}
