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
import { ingredientKey } from "../parser/ingredient-clean.ts";

export interface GramWeight {
	/** The ingredient name, as the parser gives it ("ovos", "alho", "olive oil"). */
	key: string;
	/** "" for one piece, a count unit ("dente", "clove", "lata"), or "ml" for g/ml. */
	unit: string;
	/** Grams per piece, per unit, or per millilitre. */
	grams: number;
}

/** Grams per canonical mass unit of the parser. */
const MASS_G: Readonly<Record<string, number>> = { mg: 0.001, g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 };

/** Millilitres per canonical volume unit of the parser (pt-PT and en). */
const VOLUME_ML: Readonly<Record<string, number>> = {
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
	cup: 240,
	chávena: 240,
	"fl oz": 29.5735,
	pt: 473.176,
	qt: 946.353,
	gal: 3785.41,
};

/** Count units that stand for a number of pieces ("1 dúzia de ovos" is 12 ovos). */
const PIECES: Readonly<Record<string, number>> = { dúzia: 12, dozen: 12 };

/** The name part of the grocery key: "  Ovos " → "ovos". */
export function nutritionKey(name: string): string {
	const key = ingredientKey(name, "");
	return key.slice(0, key.lastIndexOf("|"));
}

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
	// Density, g/ml.
	...each(["azeite", "óleo", "olive oil", "oil"], "ml", 0.92),
	...each(["leite", "milk"], "ml", 1.03),
	...each(["água", "water"], "ml", 1),
	...each(["açúcar", "sugar"], "ml", 0.85),
	...each(["farinha", "flour"], "ml", 0.53),
	...each(["arroz", "rice"], "ml", 0.85),
	...each(["manteiga", "butter"], "ml", 0.96),
	...each(["sal", "salt"], "ml", 1.2),
	...each(["mel", "honey"], "ml", 1.42),
];
