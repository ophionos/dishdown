/**
 * Dishdown (#44): the grams of an ingredient line, for a nutrition estimate.
 *
 * Mass units convert directly. A volume converts to millilitres and needs the
 * food's density (a weight with unit "ml", in g/ml). A count ("2 ovos", or
 * "2 dentes de alho") needs a weight for that name and unit. A weight for the
 * exact unit is tried first, so "1 c. sopa of farinha = 8 g" can be given
 * instead of a density. "dúzia" and "dozen" are 12 pieces. Weights are matched by the name part of the grocery
 * key; the first match wins, so callers pass `[...user, ...BUILTIN_GRAM_WEIGHTS]`.
 */
import type { ParsedIngredient } from "../types.ts";
import { MASS_G, VOLUME_ML } from "../units/measures.ts";
import { DENSITIES, foodKey } from "../units/densities.ts";

export interface GramWeight {
	/** The ingredient name, as the parser gives it ("ovos", "alho", "olive oil"). */
	key: string;
	/** "" for one piece, a count unit ("dente", "clove", "lata"), or "ml" for g/ml. */
	unit: string;
	/** Grams per piece, per unit, or per millilitre. */
	grams: number;
}

/** Count units that stand for a number of pieces ("1 dúzia de ovos" is 12 ovos). */
const PIECES: Readonly<Record<string, number>> = { dúzia: 12, dozen: 12 };

/** The name part of the grocery key: "  Ovos " → "ovos". */
export const nutritionKey = foodKey;

function findWeight(key: string, unit: string, weights: readonly GramWeight[]): number | null {
	for (const w of weights) {
		if (w.unit.toLowerCase() === unit && nutritionKey(w.key) === key && w.grams > 0) return w.grams;
	}
	return null;
}

/** Grams of the line, or null when the amount or a needed weight is missing. */
export function gramsOf(line: Pick<ParsedIngredient, "name" | "quantity" | "unit">, weights: readonly GramWeight[]): number | null {
	const q = line.quantity;
	if (q === null || !Number.isFinite(q) || q <= 0) return null;
	const unit = line.unit.toLowerCase();
	const mass = MASS_G[unit];
	if (mass !== undefined) return q * mass;
	const key = nutritionKey(line.name);
	const exact = findWeight(key, unit, weights);
	if (exact !== null) return q * exact;
	const pieces = PIECES[unit];
	if (pieces !== undefined) {
		const piece = findWeight(key, "", weights);
		return piece === null ? null : q * pieces * piece;
	}
	const ml = VOLUME_ML[unit];
	if (ml === undefined) return null;
	const density = findWeight(key, "ml", weights);
	return density === null ? null : q * ml * density;
}

function each(keys: readonly string[], unit: string, grams: number): GramWeight[] {
	return keys.map((key) => ({ key, unit, grams }));
}

/**
 * Typical weights for common ingredients, pt-PT and en, as the parser names
 * them (it keeps plurals, so both forms are listed).
 */
export const BUILTIN_GRAM_WEIGHTS: readonly GramWeight[] = [
	// One piece.
	...each(["ovo", "ovos", "egg", "eggs"], "", 55),
	...each(["cebola", "cebolas", "onion", "onions"], "", 150),
	...each(["limão", "limões", "lemon", "lemons"], "", 100),
	...each(["tomate", "tomates", "tomato", "tomatoes"], "", 120),
	...each(["batata", "batatas", "potato", "potatoes"], "", 150),
	...each(["cenoura", "cenouras", "carrot", "carrots"], "", 70),
	// One count unit.
	{ key: "alho", unit: "dente", grams: 5 },
	{ key: "garlic", unit: "clove", grams: 5 },
	// "2 garlic cloves" has no unit: the parser names it "garlic cloves".
	...each(["garlic clove", "garlic cloves"], "", 5),
	// Density, g/ml: the one table in units/densities.ts.
	...DENSITIES.flatMap((d) => each(d.keys, "ml", d.gramsPerCup / VOLUME_ML.cup!)),
];
