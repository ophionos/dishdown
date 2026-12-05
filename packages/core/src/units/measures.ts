/**
 * Dishdown (#130): the size of every mass and volume unit the parser gives, in
 * one table for the whole app. The nutrition estimate (`gramsOf`), the pantry
 * (`applyPantry`) and the unit display read it, so an amount has one size
 * everywhere. Keys are the parser's canonical units (pt-PT and en).
 */

export type MeasureKind = "mass" | "volume";

/** Grams per canonical mass unit. */
export const MASS_G: Readonly<Record<string, number>> = {
	mg: 0.001,
	g: 1,
	kg: 1000,
	oz: 28.349523125,
	lb: 453.59237,
};

/**
 * Millilitres per canonical volume unit. `cup` is the US customary cup, the
 * cup the household measures of USDA SR Legacy use. `chávena` is the
 * Portuguese cup. `copo` (a glass) has no size and is never converted.
 */
export const VOLUME_ML: Readonly<Record<string, number>> = {
	ml: 1,
	cl: 10,
	dl: 100,
	l: 1000,
	"c. sopa": 15,
	"c. sobremesa": 10,
	"c. chá": 5,
	"c. café": 2.5,
	tbsp: 15,
	tsp: 5,
	cup: 236.5882365,
	chávena: 240,
	"fl oz": 29.5735295625,
	pt: 473.176473,
	qt: 946.352946,
	gal: 3785.411784,
};

/** Spoons are used in both systems, so the display never converts them. */
export const SPOON_UNITS: ReadonlySet<string> = new Set(["c. sopa", "c. sobremesa", "c. chá", "c. café", "tbsp", "tsp"]);

/** Units of the metric system. Anything else that converts is US customary (or a Portuguese cup). */
export const METRIC_UNITS: ReadonlySet<string> = new Set(["mg", "g", "kg", "ml", "cl", "dl", "l"]);

export interface Measure {
	kind: MeasureKind;
	/** Grams for a mass unit, millilitres for a volume unit. */
	size: number;
}

/** The kind and size of a canonical unit, or null for a count or an unknown unit. */
export function measureOf(unit: string): Measure | null {
	const u = unit.toLowerCase();
	const g = MASS_G[u];
	if (g !== undefined) return { kind: "mass", size: g };
	const ml = VOLUME_ML[u];
	if (ml !== undefined) return { kind: "volume", size: ml };
	return null;
}
