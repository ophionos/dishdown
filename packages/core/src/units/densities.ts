/**
 * Dishdown (#130): the density of common ingredients, for the whole app. It
 * turns a volume into grams for the nutrition estimate and the pantry, and for
 * the unit display ("1 cup flour" → 125 g).
 *
 * Each value is the gram weight of one US cup from the household measures of
 * USDA SR Legacy (April 2018, `food_portion.csv`), with the food's NDB number.
 * Water is 1 g/ml by definition. Keys are the name part of the grocery key, as
 * the parser names the food in each locale (it keeps plurals and variety words).
 * "pão ralado" is missing: the parser drops "ralado" as a preparation word, so
 * the key would be "pão".
 *
 * `weighed` says how a metric cook measures the food: flour and sugar on a
 * scale, milk and oil in a jug. Only a weighed food changes from a volume into
 * grams on screen; every density counts for the estimate and the pantry.
 *
 * The household's gram weights in `nutrition/mapping.json` (unit "ml") override
 * the value for their key.
 */
import { ingredientKey } from "../parser/ingredient-clean.ts";
import { VOLUME_ML } from "./measures.ts";

export interface DensityEntry {
	/** The food's names as the parser gives them, pt-PT and en. */
	keys: readonly string[];
	/** Grams in one US cup. */
	gramsPerCup: number;
	/** Where the value comes from. */
	source: string;
	/** Measured by weight in a metric kitchen. */
	weighed: boolean;
}

export const DENSITIES: readonly DensityEntry[] = [
	{ keys: ["farinha", "farinha de trigo", "flour", "all-purpose flour", "plain flour"], gramsPerCup: 125, source: "USDA SR Legacy 20081", weighed: true },
	{ keys: ["farinha integral", "whole wheat flour", "wholemeal flour"], gramsPerCup: 120, source: "USDA SR Legacy 20080", weighed: true },
	{ keys: ["açúcar", "açúcar branco", "sugar", "granulated sugar", "white sugar"], gramsPerCup: 200, source: "USDA SR Legacy 19335", weighed: true },
	{ keys: ["açúcar mascavado", "brown sugar"], gramsPerCup: 220, source: "USDA SR Legacy 19334 (packed)", weighed: true },
	{ keys: ["açúcar em pó", "powdered sugar", "icing sugar"], gramsPerCup: 120, source: "USDA SR Legacy 19336 (unsifted)", weighed: true },
	{ keys: ["manteiga", "butter"], gramsPerCup: 227, source: "USDA SR Legacy 01001", weighed: true },
	{ keys: ["arroz", "rice"], gramsPerCup: 185, source: "USDA SR Legacy 20044", weighed: true },
	{ keys: ["flocos de aveia", "aveia", "oats", "rolled oats"], gramsPerCup: 81, source: "USDA SR Legacy 08120", weighed: true },
	{ keys: ["cacau em pó", "cacau", "cocoa powder", "cocoa"], gramsPerCup: 86, source: "USDA SR Legacy 19165", weighed: true },
	{ keys: ["amido de milho", "maizena", "cornstarch", "cornflour"], gramsPerCup: 128, source: "USDA SR Legacy 20027", weighed: true },
	{ keys: ["breadcrumbs"], gramsPerCup: 108, source: "USDA SR Legacy 18079", weighed: true },
	{ keys: ["sal", "salt"], gramsPerCup: 292, source: "USDA SR Legacy 02047", weighed: true },
	{ keys: ["mel", "honey"], gramsPerCup: 339, source: "USDA SR Legacy 19296", weighed: true },
	{ keys: ["leite", "milk"], gramsPerCup: 244, source: "USDA SR Legacy 01077", weighed: false },
	{ keys: ["natas", "cream", "heavy cream"], gramsPerCup: 238, source: "USDA SR Legacy 01053", weighed: false },
	{ keys: ["azeite", "óleo", "olive oil", "oil"], gramsPerCup: 216, source: "USDA SR Legacy 04053", weighed: false },
	{ keys: ["água", "water"], gramsPerCup: VOLUME_ML.cup!, source: "1 g/ml", weighed: false },
];

/** The name part of the grocery key: "  Farinha " → "farinha". */
export function foodKey(name: string): string {
	const key = ingredientKey(name, "");
	return key.slice(0, key.lastIndexOf("|"));
}

/** A food's density in g/ml, and whether a metric cook weighs it. */
export interface Density {
	gPerMl: number;
	weighed: boolean;
}

/** A gram weight the household gave (mapping.json); only unit "ml" is a density. */
export interface DensityOverride {
	key: string;
	unit: string;
	grams: number;
}

const BUILTIN = new Map<string, Density>();
for (const d of DENSITIES) {
	for (const k of d.keys) BUILTIN.set(foodKey(k), { gPerMl: d.gramsPerCup / VOLUME_ML.cup!, weighed: d.weighed });
}

/**
 * The density of a food by its name, or null when neither the household nor
 * the table has one. A household "ml" weight wins over the table; a food only
 * the household knows counts as not weighed.
 */
export function densityOf(name: string, overrides: readonly DensityOverride[] = []): Density | null {
	const key = foodKey(name);
	const builtin = BUILTIN.get(key) ?? null;
	for (const o of overrides) {
		if (o.unit.toLowerCase() === "ml" && o.grams > 0 && foodKey(o.key) === key) {
			return { gPerMl: o.grams, weighed: builtin?.weighed ?? false };
		}
	}
	return builtin;
}
