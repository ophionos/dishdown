/**
 * Dishdown (#44): a nutrition estimate of a recipe's ingredient lines. The
 * caller resolves each name to a food (the confirmed mapping and the source
 * order) and gives the gram weights. A line without an amount, without grams
 * or without a food is listed and not counted. Unknown values are not zero: a
 * total is null only when no counted line has the nutrient, and `incomplete`
 * names the nutrients that some counted line lacks.
 */
import type { ExpandedIngredient } from "../grocery/recipe-refs.ts";
import type { NutrientKey, NutrientValues, NutritionFood } from "./types.ts";
import { gramsOf, nutritionKey, type GramWeight } from "./grams.ts";
import { NUTRIENT_KEYS } from "./values.ts";

export interface NutritionMatch {
	source: string;
	food: NutritionFood;
}

export type EstimateStatus = "counted" | "noAmount" | "noGrams" | "noMatch";

export interface EstimateLine {
	/** The line as written. */
	text: string;
	/** The name part of the grocery key, as passed to `match`. */
	key: string;
	/** Grams after the line factor, to 1 decimal; null when not known. */
	grams: number | null;
	source: string | null;
	food: { id: string; name: string } | null;
	status: EstimateStatus;
}

export interface NutritionEstimate {
	total: NutrientValues;
	perServing: NutrientValues | null;
	lines: EstimateLine[];
	/** Sources of the counted lines, in first-use order, for the attribution. */
	sources: string[];
	/** Nutrients that at least one counted line does not have. */
	incomplete: NutrientKey[];
}

export interface EstimateInput {
	/** The lines with their factor, e.g. from `expandRecipeRefs`. */
	lines: readonly Pick<ExpandedIngredient, "parsed" | "factor">[];
	/** The food for the name part of a grocery key, or null. */
	match: (key: string) => NutritionMatch | null;
	weights: readonly GramWeight[];
	servings: number | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function rounded(sum: Record<NutrientKey, number | null>, divisor: number): NutrientValues {
	const r = (k: NutrientKey) => {
		const v = sum[k];
		if (v === null) return null;
		return k === "energyKcal" ? Math.round(v / divisor) : round1(v / divisor);
	};
	return { energyKcal: r("energyKcal"), protein: r("protein"), fat: r("fat"), carbs: r("carbs"), fibre: r("fibre"), salt: r("salt") };
}

export function estimateNutrition(input: EstimateInput): NutritionEstimate {
	const sum = Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, null])) as Record<NutrientKey, number | null>;
	const incomplete = new Set<NutrientKey>();
	const sources: string[] = [];
	const lines: EstimateLine[] = [];

	for (const { parsed, factor } of input.lines) {
		if (!parsed.name) continue;
		const f = factor > 0 && Number.isFinite(factor) ? factor : 1;
		const key = nutritionKey(parsed.name);
		const quantity = parsed.quantity === null ? null : parsed.quantity * f;
		const grams = gramsOf({ name: parsed.name, unit: parsed.unit, quantity }, input.weights);
		const m = input.match(key);
		const status: EstimateStatus = quantity === null ? "noAmount" : !m ? "noMatch" : grams === null ? "noGrams" : "counted";
		lines.push({
			text: parsed.raw.trim(),
			key,
			grams: grams === null ? null : round1(grams),
			source: m?.source ?? null,
			food: m ? { id: m.food.id, name: m.food.name } : null,
			status,
		});
		if (status !== "counted" || !m || grams === null) continue;
		if (!sources.includes(m.source)) sources.push(m.source);
		for (const k of NUTRIENT_KEYS) {
			const per100 = m.food.per100g[k];
			if (per100 === null) incomplete.add(k);
			else sum[k] = (sum[k] ?? 0) + (per100 * grams) / 100;
		}
	}

	const servings = input.servings;
	return {
		total: rounded(sum, 1),
		perServing: servings !== null && servings > 0 && Number.isFinite(servings) ? rounded(sum, servings) : null,
		lines,
		sources,
		incomplete: NUTRIENT_KEYS.filter((k) => incomplete.has(k)),
	};
}
