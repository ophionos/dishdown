/**
 * Dishdown (#44): one row of a source table to a NutritionFood, with the one
 * nutrient definition:
 *
 * - energy recalculated from the macros (EU 1169/2011 factors), never read;
 * - available carbohydrate (USDA: by difference minus fibre);
 * - protein N × 6.25 (CIQUAL: the "crude" column, not the Jones factors);
 * - salt as given, else sodium × 2.5.
 *
 * INSA and CIQUAL rows come as records by header text. Headers are matched by
 * a normalised prefix (no accents, no case, whitespace and "/" as one space),
 * because the files put line breaks and trailing spaces in them.
 */
import type { NutrientValues, NutritionFood } from "./types.ts";
import { energyFromMacros, parseNutrientValue, roundStored } from "./values.ts";

export type NutritionSourceId = "insa" | "ciqual" | "usda-sr";

/** A row as header text → cell text. */
export type SourceRow = Readonly<Record<string, string>>;

export function normaliseHeader(header: string): string {
	return fold(header).replace(/[\s/]+/g, " ").trim();
}

function fold(text: string): string {
	return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function words(text: string): string[] {
	return fold(text).split(/[^\p{L}\p{N}]+/u).filter((w) => w);
}

/** The cell under the first header that starts with `prefix` (normalised), or "". */
function cell(row: SourceRow, prefix: string): string {
	for (const header of Object.keys(row)) {
		if (normaliseHeader(header).startsWith(prefix)) return row[header] ?? "";
	}
	return "";
}

function clean(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

const COOKED_WORDS = new Set([
	"cooked", "boiled", "fried", "roasted", "baked", "grilled", "steamed", "braised", "stewed",
	"sauteed", "broiled", "poached", "toasted", "microwaved", "simmered", "scrambled", "blanched",
]);

const INSA_RAW_WORDS = new Set(["cru", "crua", "crus", "cruas"]);

/** Raw or cooked from the food's name; null when the name does not say. */
export function rawFromName(name: string, source: NutritionSourceId): boolean | null {
	const w = words(name);
	if (source === "insa") return w.some((x) => INSA_RAW_WORDS.has(x)) ? true : null;
	if (w.includes("raw")) return true;
	return w.some((x) => COOKED_WORDS.has(x)) ? false : null;
}

/** Salt as given, else from sodium in mg. */
function saltOf(salt: number | null, sodiumMg: number | null): number | null {
	if (salt !== null) return salt;
	return sodiumMg === null ? null : (sodiumMg * 2.5) / 1000;
}

function values(v: Omit<NutrientValues, "energyKcal">): NutrientValues {
	const r = (n: number | null) => (n === null ? null : roundStored(n));
	const energy = energyFromMacros(v);
	return { energyKcal: r(energy), protein: r(v.protein), fat: r(v.fat), carbs: r(v.carbs), fibre: r(v.fibre), salt: r(v.salt) };
}

/** A row of the INSA table (Portuguese headers, decimal points, empty = unknown). */
export function normaliseInsaRow(row: SourceRow): NutritionFood | null {
	const id = clean(cell(row, "cod"));
	const name = clean(cell(row, "nome do alimento"));
	if (!id || !name) return null;
	const num = (prefix: string) => parseNutrientValue(cell(row, prefix));
	return {
		id,
		name,
		group: clean(cell(row, "nivel 1")),
		raw: rawFromName(name, "insa"),
		per100g: values({
			protein: num("proteinas ["),
			fat: num("lipidos ["),
			carbs: num("hidratos de carbono ["),
			fibre: num("fibra ["),
			salt: saltOf(num("sal ["), num("sodio [")),
		}),
	};
}

/** A row of the CIQUAL table (English headers, decimal commas, "-" = unknown). */
export function normaliseCiqualRow(row: SourceRow): NutritionFood | null {
	const id = clean(cell(row, "alim_code"));
	const name = clean(cell(row, "alim_nom_eng"));
	if (!id || !name) return null;
	const num = (prefix: string) => parseNutrientValue(cell(row, prefix));
	const groupOf = (prefix: string) => {
		const g = clean(cell(row, prefix));
		return g === "-" ? "" : g;
	};
	return {
		id,
		name,
		group: groupOf("alim_ssgrp_nom_eng") || groupOf("alim_grp_nom_eng"),
		raw: rawFromName(name, "ciqual"),
		per100g: values({
			protein: num("protein, crude, n x 6.25"),
			fat: num("fat ("),
			carbs: num("carbohydrate ("),
			fibre: num("fibres ("),
			salt: saltOf(num("salt ("), num("sodium (")),
		}),
	};
}

/** USDA FoodData Central nutrient ids used here. */
export const USDA_NUTRIENTS = { protein: 1003, fat: 1004, carbsByDifference: 1005, fibre: 1079, sodium: 1093 } as const;

export interface UsdaSrFoodInput {
	fdcId: string;
	description: string;
	/** The food category's description. */
	category: string;
	/** nutrient_id → amount per 100 g; a missing id is unknown. */
	amounts: ReadonlyMap<number, number>;
}

/** A food of USDA SR Legacy, with its nutrient amounts joined in. */
export function normaliseUsdaSrFood(input: UsdaSrFoodInput): NutritionFood | null {
	const id = clean(input.fdcId);
	const name = clean(input.description);
	if (!id || !name) return null;
	const get = (nutrientId: number) => input.amounts.get(nutrientId) ?? null;
	const byDifference = get(USDA_NUTRIENTS.carbsByDifference);
	const fibre = get(USDA_NUTRIENTS.fibre);
	const carbs = byDifference === null ? null : Math.max(0, byDifference - (fibre ?? 0));
	return {
		id,
		name,
		group: clean(input.category),
		raw: rawFromName(name, "usda-sr"),
		per100g: values({
			protein: get(USDA_NUTRIENTS.protein),
			fat: get(USDA_NUTRIENTS.fat),
			carbs,
			fibre,
			salt: saltOf(null, get(USDA_NUTRIENTS.sodium)),
		}),
	};
}
