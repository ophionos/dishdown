// Dishdown (#44): the nutrition estimate of a recipe's lines.
import { describe, it, expect } from "vitest";
import { estimateNutrition } from "../../src/nutrition/estimate";
import { BUILTIN_GRAM_WEIGHTS } from "../../src/nutrition/grams";
import type { NutritionFood } from "../../src/nutrition/types";
import { parseIngredientLine } from "../../src/parser/ingredient-parse";
import type { ParsedIngredient } from "../../src/types";

function pt(line: string): ParsedIngredient {
	const p = parseIngredientLine(line, { locale: "pt-PT" });
	if (!p) throw new Error(`no parse: ${line}`);
	return p;
}

function food(id: string, name: string, per100g: NutritionFood["per100g"]): NutritionFood {
	return { id, name, group: "", raw: null, per100g };
}

const FOODS: Record<string, { source: string; food: NutritionFood }> = {
	ovos: { source: "insa", food: food("1", "Ovo cru", { energyKcal: 140, protein: 12, fat: 10, carbs: 0, fibre: 0, salt: 0.4 }) },
	arroz: { source: "insa", food: food("2", "Arroz agulha cru", { energyKcal: 350, protein: 7, fat: 1, carbs: 78, fibre: 1, salt: null }) },
	azeite: { source: "ciqual", food: food("3", "Olive oil", { energyKcal: 900, protein: 0, fat: 100, carbs: 0, fibre: null, salt: 0 }) },
	atum: { source: "insa", food: food("4", "Atum em óleo", { energyKcal: 200, protein: 25, fat: 10, carbs: 0, fibre: 0, salt: 1 }) },
};

const match = (key: string) => FOODS[key] ?? null;

// A fixed olive oil density, so these sums do not move with the density table (#130).
const WEIGHTS = [{ key: "azeite", unit: "ml", grams: 0.92 }, ...BUILTIN_GRAM_WEIGHTS];

const LINES = [
	{ parsed: pt("- *2* ovos"), factor: 1 },
	{ parsed: pt("- *100 g* de arroz"), factor: 1 },
	{ parsed: pt("- *1 c. sopa* de azeite"), factor: 2 },
	{ parsed: pt("- sal q.b."), factor: 1 },
	{ parsed: pt("- *1 lata* de atum"), factor: 1 },
	{ parsed: pt("- *100 g* de queijo da serra"), factor: 1 },
];

describe("estimateNutrition", () => {
	const result = estimateNutrition({ lines: LINES, match, weights: WEIGHTS, servings: 2 });

	it("gives each line its status, grams, source and food", () => {
		expect(result.lines).toEqual([
			{ text: "- *2* ovos", key: "ovos", grams: 110, source: "insa", food: { id: "1", name: "Ovo cru" }, status: "counted" },
			{ text: "- *100 g* de arroz", key: "arroz", grams: 100, source: "insa", food: { id: "2", name: "Arroz agulha cru" }, status: "counted" },
			{ text: "- *1 c. sopa* de azeite", key: "azeite", grams: 27.6, source: "ciqual", food: { id: "3", name: "Olive oil" }, status: "counted" },
			{ text: "- sal q.b.", key: "sal", grams: null, source: null, food: null, status: "noAmount" },
			{ text: "- *1 lata* de atum", key: "atum", grams: null, source: "insa", food: { id: "4", name: "Atum em óleo" }, status: "noGrams" },
			{ text: "- *100 g* de queijo da serra", key: "queijo da serra", grams: 100, source: null, food: null, status: "noMatch" },
		]);
	});

	it("adds up the counted lines, scaled by the line factor, and rounds the totals", () => {
		// 110 g egg + 100 g rice + 2 x 1 c. sopa olive oil (27.6 g).
		expect(result.total).toEqual({ energyKcal: 752, protein: 20.2, fat: 39.6, carbs: 78, fibre: 1, salt: 0.4 });
	});

	it("divides by the servings", () => {
		expect(result.perServing).toEqual({ energyKcal: 376, protein: 10.1, fat: 19.8, carbs: 39, fibre: 0.5, salt: 0.2 });
	});

	it("lists the nutrients some counted line does not have", () => {
		expect(result.incomplete).toEqual(["fibre", "salt"]);
	});

	it("lists the sources of the counted lines once each", () => {
		expect(result.sources).toEqual(["insa", "ciqual"]);
	});

	it("has no per-serving values without servings", () => {
		expect(estimateNutrition({ lines: LINES, match, weights: WEIGHTS, servings: null }).perServing).toBeNull();
		expect(estimateNutrition({ lines: LINES, match, weights: WEIGHTS, servings: 0 }).perServing).toBeNull();
	});

	it("gives a null total for a nutrient no counted line has, and an empty estimate for no counted lines", () => {
		const salty = estimateNutrition({ lines: [LINES[1]!], match, weights: WEIGHTS, servings: 1 });
		expect(salty.total.salt).toBeNull();
		expect(salty.incomplete).toEqual(["salt"]);
		const none = estimateNutrition({ lines: [LINES[3]!, LINES[5]!], match, weights: WEIGHTS, servings: 2 });
		expect(none.total).toEqual({ energyKcal: null, protein: null, fat: null, carbs: null, fibre: null, salt: null });
		expect(none.perServing).toEqual({ energyKcal: null, protein: null, fat: null, carbs: null, fibre: null, salt: null });
		expect(none.incomplete).toEqual([]);
		expect(none.sources).toEqual([]);
	});

	it("passes the name part of the grocery key to match", () => {
		const keys: string[] = [];
		estimateNutrition({
			lines: [{ parsed: pt("- *2 dentes* de Alho"), factor: 1 }],
			match: (key) => {
				keys.push(key);
				return null;
			},
			weights: [],
			servings: null,
		});
		expect(keys).toEqual(["alho"]);
	});

	it("reads lines from a CRLF note the same way", () => {
		const text = "- *2* ovos\r\n- *100 g* de arroz\r\n";
		const lines = text.split("\n").filter((l) => l.trim()).map((l) => ({ parsed: pt(l), factor: 1 }));
		const crlf = estimateNutrition({ lines, match, weights: WEIGHTS, servings: null });
		expect(crlf.lines.map((l) => [l.key, l.grams, l.status])).toEqual([
			["ovos", 110, "counted"],
			["arroz", 100, "counted"],
		]);
	});
});
