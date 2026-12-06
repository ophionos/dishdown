/**
 * Dishdown (#130): one conversion for the whole app.
 *
 * - `convertQuantity` changes an amount from one unit to another: within mass,
 *   within volume, and between the two with a density. The nutrition estimate
 *   and the pantry use it.
 * - `displayAmount` gives an amount in the reader's units (metric or US) for
 *   the recipe page, cook mode, print and the shopping list. It never changes a
 *   note: the edit form shows the stored text.
 * - `displayTemperatures` changes °F and °C in step text.
 *
 * Display rules: spoons (tbsp, c. sopa, ...) stay as written in both systems; a
 * count, `copo` and an unknown unit stay too. In metric, a US volume of a
 * weighed food (flour, sugar, butter) becomes grams and any other volume
 * becomes millilitres. In US, grams of a weighed food become cups and other
 * grams become ounces or pounds. A second measure in the target system is used
 * as written.
 */
import { MASS_G, METRIC_UNITS, SPOON_UNITS, VOLUME_ML, measureOf } from "./measures.ts";
import type { Density } from "./densities.ts";

/** A device setting: "as-written" shows the note's own units. */
export type UnitSystem = "as-written" | "metric" | "us";

export const UNIT_SYSTEMS: readonly UnitSystem[] = ["as-written", "metric", "us"];

/** The setting from a stored value; anything unknown is "as-written", so an update changes nothing. */
export function parseUnitSystem(value: unknown): UnitSystem {
	return value === "metric" || value === "us" ? value : "as-written";
}

/** `quantity` of `from` in units of `to`, or null when they do not convert. */
export function convertQuantity(quantity: number, from: string, to: string, density: Density | null): number | null {
	const a = from.toLowerCase();
	const b = to.toLowerCase();
	if (a === b) return quantity;
	const ma = measureOf(a);
	const mb = measureOf(b);
	if (!ma || !mb) return null;
	const base = quantity * ma.size;
	if (ma.kind === mb.kind) return base / mb.size;
	if (!density || !(density.gPerMl > 0)) return null;
	// Mass to volume divides by the density; volume to mass multiplies.
	return ma.kind === "mass" ? base / density.gPerMl / mb.size : (base * density.gPerMl) / mb.size;
}

export interface DisplayAmountInput {
	quantity: number | null;
	quantityMin?: number;
	unit: string;
	alt?: { quantity: number; quantityMin?: number; unit: string };
}

export interface ConvertedAmount {
	quantity: number;
	quantityMin?: number;
	unit: string;
}

export interface DisplayOptions {
	/** The recipe locale: a US cup in a pt-PT recipe is a "chávena". */
	locale: string;
	/** The food's density, from `densityOf` on the server. */
	density: Density | null;
}

const US_UNITS: ReadonlySet<string> = new Set(["oz", "lb", "cup", "fl oz", "pt", "qt", "gal"]);

/** The units a US amount is shown in, per recipe locale. */
const US_VOLUME: Readonly<Record<string, { cup: string; tbsp: string; tsp: string }>> = {
	en: { cup: "cup", tbsp: "tbsp", tsp: "tsp" },
	"pt-PT": { cup: "chávena", tbsp: "c. sopa", tsp: "c. chá" },
};

/** Below 100: whole; below 1000: to 5 (125 g stays 125 g); then to 50. At least 1. */
export function roundMetric(value: number): number {
	const step = value < 100 ? 1 : value < 1000 ? 5 : 50;
	return Math.max(1, Math.round(value / step) * step);
}

/**
 * Whole from 10 up; below, the nearest quarter, or for a cup or a spoon the
 * nearest quarter or third ("1 1/3 cups", never "3 1/3 lb"). At least 1/8.
 */
export function roundUs(value: number, thirds = true): number {
	if (value >= 10) return Math.round(value);
	const quarter = Math.round(value * 4) / 4;
	const third = Math.round(value * 3) / 3;
	const best = thirds && Math.abs(value - third) < Math.abs(value - quarter) ? third : quarter;
	return best > 0 ? best : 0.125;
}

/** Grams or millilitres as g/kg or ml/l. */
function metric(base: number, kind: "mass" | "volume"): { unit: string; scale: number } {
	const big = roundMetric(base) >= 1000;
	if (kind === "mass") return big ? { unit: "kg", scale: 1000 } : { unit: "g", scale: 1 };
	return big ? { unit: "l", scale: 1000 } : { unit: "ml", scale: 1 };
}

function metricValue(base: number, scale: number): number {
	const r = roundMetric(base);
	return scale === 1 ? r : r / scale;
}

/** Millilitres as teaspoons, tablespoons or cups. */
function usVolume(ml: number, locale: string): { unit: string; size: number } {
	const names = US_VOLUME[locale] ?? US_VOLUME.en!;
	if (ml < 14) return { unit: names.tsp, size: VOLUME_ML[names.tsp]! };
	if (ml < 59) return { unit: names.tbsp, size: VOLUME_ML[names.tbsp]! };
	return { unit: names.cup, size: VOLUME_ML[names.cup]! };
}

/** Grams as ounces below a pound, pounds above. */
function usMass(g: number): { unit: string; size: number } {
	return g < MASS_G.lb! * 0.995 ? { unit: "oz", size: MASS_G.oz! } : { unit: "lb", size: MASS_G.lb! };
}

/**
 * The amount in the reader's system, or null to show it as written. Give the
 * amount already scaled: the unit is chosen for its size (g or kg).
 */
export function displayAmount(amount: DisplayAmountInput, system: UnitSystem, options: DisplayOptions): ConvertedAmount | null {
	if (system === "as-written" || amount.quantity === null || !(amount.quantity > 0)) return null;
	const unit = amount.unit.toLowerCase();
	if (SPOON_UNITS.has(unit)) return null;
	const measure = measureOf(unit);
	if (!measure) return null;
	const inTarget = (u: string) => (system === "metric" ? METRIC_UNITS.has(u) : US_UNITS.has(u));
	if (inTarget(unit)) return null;
	// "1 cup / 125 g flour": the author's own second measure.
	const alt = amount.alt;
	if (alt && inTarget(alt.unit.toLowerCase())) {
		return alt.quantityMin === undefined ? { quantity: alt.quantity, unit: alt.unit } : { quantity: alt.quantity, quantityMin: alt.quantityMin, unit: alt.unit };
	}
	// A Portuguese cup in US mode is already a cup.
	if (system === "us" && unit === "chávena") return null;

	const density = options.density;
	const pick = (q: number): number => q * measure.size;
	const high = pick(amount.quantity);
	const low = amount.quantityMin === undefined ? undefined : pick(amount.quantityMin);

	if (system === "metric") {
		// A volume of a weighed food is weighed; anything else keeps its kind.
		const toMass = measure.kind === "volume" && density?.weighed === true && density.gPerMl > 0;
		const factor = toMass ? density!.gPerMl : 1;
		const kind = toMass ? "mass" : measure.kind;
		const target = metric(high * factor, kind);
		const result: ConvertedAmount = { quantity: metricValue(high * factor, target.scale), unit: target.unit };
		if (low !== undefined) result.quantityMin = metricValue(low * factor, target.scale);
		return result;
	}

	// US: milligrams stay (a pinch of saffron is not an ounce).
	if (unit === "mg") return null;
	const toVolume = measure.kind === "mass" && density?.weighed === true && density.gPerMl > 0;
	if (measure.kind === "volume" || toVolume) {
		const ml = toVolume ? high / density!.gPerMl : high;
		const lowMl = low === undefined ? undefined : toVolume ? low / density!.gPerMl : low;
		const target = usVolume(ml, options.locale);
		const result: ConvertedAmount = { quantity: roundUs(ml / target.size), unit: target.unit };
		if (lowMl !== undefined) result.quantityMin = roundUs(lowMl / target.size);
		return result;
	}
	const target = usMass(high);
	const result: ConvertedAmount = { quantity: roundUs(high / target.size, false), unit: target.unit };
	if (low !== undefined) result.quantityMin = roundUs(low / target.size, false);
	return result;
}

const DEGREE = "(?:°|º)";
const FAHRENHEIT = new RegExp(`(\\d{2,3})\\s*(?:${DEGREE}\\s*F(?:ahrenheit)?|degrees?\\s*F(?:ahrenheit)?)(?![\\p{L}\\d])`, "giu");
const CELSIUS = new RegExp(`(\\d{2,3})\\s*(?:${DEGREE}\\s*C(?:elsius)?|degrees?\\s*C(?:elsius)?|graus(?:\\s*(?:C|Celsius))?)(?![\\p{L}\\d])`, "giu");
/**
 * "180º" with no scale after it: Celsius in a pt-PT recipe only. Three digits,
 * so an ordinal ("10º passo") is never a temperature.
 */
const BARE_DEGREE = new RegExp(`(?<![\\d])(\\d{3})\\s*${DEGREE}(?!\\s*[CF](?![\\p{L}]))(?![\\p{L}\\d])`, "gu");

/** °F to °C: to 5. */
function toCelsius(f: number): number {
	return Math.round(((f - 32) * 5) / 9 / 5) * 5;
}

/** °C to °F: oven temperatures to 25, lower ones to 5. */
function toFahrenheit(c: number): number {
	const f = (c * 9) / 5 + 32;
	return f >= 250 ? Math.round(f / 25) * 25 : Math.round(f / 5) * 5;
}

/**
 * Step text with its temperatures in the reader's system. Text that already
 * gives the target scale ("180 °C (350 °F)") stays as it is. Works on HTML
 * too: a temperature is plain text in it.
 */
export function displayTemperatures(text: string, system: UnitSystem, locale: string): string {
	if (system === "as-written") return text;
	const celsius = new RegExp(CELSIUS.source, "iu").test(text) || (locale === "pt-PT" && new RegExp(BARE_DEGREE.source, "u").test(text));
	const fahrenheit = new RegExp(FAHRENHEIT.source, "iu").test(text);
	if (system === "metric") {
		if (celsius || !fahrenheit) return text;
		return text.replace(FAHRENHEIT, (_w, f: string) => `${toCelsius(Number(f))} °C`);
	}
	if (fahrenheit || !celsius) return text;
	let out = text.replace(CELSIUS, (_w, c: string) => `${toFahrenheit(Number(c))} °F`);
	if (locale === "pt-PT") out = out.replace(BARE_DEGREE, (_w, c: string) => `${toFahrenheit(Number(c))} °F`);
	return out;
}
