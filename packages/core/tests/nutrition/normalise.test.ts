// Dishdown (#44): one row of each source table to a NutritionFood with the one
// nutrient definition. The rows are hand-written in the layout of the real files
// (headers with line breaks and trailing spaces); they are not copies of the data.
import { describe, it, expect } from "vitest";
import { normaliseCiqualRow, normaliseInsaRow, normaliseUsdaSrFood, rawFromName } from "../../src/nutrition/normalise";

function ciqualRow(values: Partial<Record<keyof typeof CIQUAL_HEADERS, string>>): Record<string, string> {
	const row: Record<string, string> = {};
	for (const [k, header] of Object.entries(CIQUAL_HEADERS)) row[header] = values[k as keyof typeof CIQUAL_HEADERS] ?? "-";
	return row;
}

const CIQUAL_HEADERS = {
	group: "alim_grp_nom_eng",
	subgroup: "alim_ssgrp_nom_eng",
	code: "alim_code",
	name: "alim_nom_eng",
	kcal: "Energy,\r\nRegulation\r\nEU No\r\n1169\r\n2011 (kcal\r\n100g)",
	proteinJones: "Protein\r\n(g\r\n100g)",
	protein: "Protein,\r\ncrude, N\r\nx 6.25 (g\r\n100g)",
	carbs: "Carbohydrate\r\n(g\r\n100g)",
	fat: "Fat (g\r\n100g)",
	fibre: "Fibres\r\n(g\r\n100g)",
	salt: "Salt (g\r\n100g)",
	sodium: "Sodium\r\n(mg\r\n100g)",
} as const;

describe("normaliseCiqualRow", () => {
	it("reads N x 6.25 protein, available carbs, decimal commas and traces", () => {
		const food = normaliseCiqualRow(
			ciqualRow({
				group: "pulses",
				subgroup: "dry pulses",
				code: "90001",
				name: "Lentil, green,\nraw",
				proteinJones: "22",
				protein: "24,6",
				carbs: "45,1",
				fat: "1,9",
				fibre: "11,2",
				salt: "traces",
				sodium: "< 5",
			}),
		);
		expect(food).toEqual({
			id: "90001",
			name: "Lentil, green, raw",
			group: "dry pulses",
			raw: true,
			per100g: { energyKcal: 318.3, protein: 24.6, fat: 1.9, carbs: 45.1, fibre: 11.2, salt: 0 },
		});
	});

	it("takes salt from sodium when salt is unknown, and leaves energy unknown without fat", () => {
		const food = normaliseCiqualRow(
			ciqualRow({ group: "vegetables", subgroup: "-", code: "90002", name: "Carrot, boiled/cooked in water", protein: "0,6", carbs: "6", sodium: "40" }),
		);
		expect(food?.group).toBe("vegetables");
		expect(food?.raw).toBe(false);
		expect(food?.per100g).toEqual({ energyKcal: null, protein: 0.6, fat: null, carbs: 6, fibre: null, salt: 0.1 });
	});

	it("keeps an average row with no group", () => {
		const food = normaliseCiqualRow(ciqualRow({ group: "", subgroup: "", code: "90003", name: "Dessert (average)", protein: "4", carbs: "30", fat: "10" }));
		expect(food).toMatchObject({ id: "90003", name: "Dessert (average)", group: "", raw: null });
		expect(food?.per100g.energyKcal).toBe(226);
	});

	it("skips a row with no name or no code", () => {
		expect(normaliseCiqualRow(ciqualRow({ code: "90004", name: "" }))).toBeNull();
		expect(normaliseCiqualRow(ciqualRow({ code: "", name: "Something, raw" }))).toBeNull();
	});
});

const INSA_HEADERS = {
	code: "Cod",
	name: "Nome do alimento",
	level1: "Nível 1 ",
	level2: "Nível 2",
	kcal: "Energia\r\n[kcal] ",
	fat: "Lípidos\r\n[g]",
	carbs: "Hidratos de carbono \r\n[g]",
	salt: "Sal  \r\n[g]",
	fibre: "Fibra  \r\n[g]",
	protein: "Proteínas \r\n[g]",
	sodium: "Sódio \r\n[mg]",
} as const;

function insaRow(values: Partial<Record<keyof typeof INSA_HEADERS, string>>): Record<string, string> {
	const row: Record<string, string> = {};
	for (const [k, header] of Object.entries(INSA_HEADERS)) row[header] = values[k as keyof typeof INSA_HEADERS] ?? "";
	return row;
}

describe("normaliseInsaRow", () => {
	it("reads float noise, recalculates energy and marks a raw food", () => {
		const food = normaliseInsaRow(
			insaRow({
				code: "9001",
				name: "Feijão branco cru",
				level1: "Leguminosas",
				level2: "Leguminosas secas",
				kcal: "300",
				fat: "1.3999999999999999",
				carbs: "40.200000000000003",
				salt: "0",
				fibre: "16.5",
				protein: "21.399999999999999",
				sodium: "10",
			}),
		);
		expect(food).toEqual({
			id: "9001",
			name: "Feijão branco cru",
			group: "Leguminosas",
			raw: true,
			per100g: { energyKcal: 292, protein: 21.4, fat: 1.4, carbs: 40.2, fibre: 16.5, salt: 0 },
		});
	});

	it("treats an empty cell as unknown and takes salt from sodium", () => {
		const food = normaliseInsaRow(insaRow({ code: "9002", name: "Batata cozida", level1: "Tubérculos", carbs: "17", protein: "2", sodium: "400" }));
		expect(food?.raw).toBeNull();
		expect(food?.per100g).toEqual({ energyKcal: null, protein: 2, fat: null, carbs: 17, fibre: null, salt: 1 });
	});

	it("skips a row with no name", () => {
		expect(normaliseInsaRow(insaRow({ code: "9003" }))).toBeNull();
	});
});

describe("normaliseUsdaSrFood", () => {
	const base = { fdcId: "100001", description: "Rice, white, long-grain, raw", category: "Cereal Grains and Pasta" };

	it("uses available carbs (by difference minus fibre) and salt from sodium", () => {
		const food = normaliseUsdaSrFood({ ...base, amounts: new Map([[1003, 7.13], [1004, 0.66], [1005, 79.95], [1079, 1.3], [1093, 400]]) });
		expect(food).toEqual({
			id: "100001",
			name: "Rice, white, long-grain, raw",
			group: "Cereal Grains and Pasta",
			raw: true,
			per100g: { energyKcal: 351.66, protein: 7.13, fat: 0.66, carbs: 78.65, fibre: 1.3, salt: 1 },
		});
	});

	it("keeps carbs by difference when fibre is unknown, and never goes below 0", () => {
		expect(normaliseUsdaSrFood({ ...base, amounts: new Map([[1005, 10]]) })?.per100g.carbs).toBe(10);
		expect(normaliseUsdaSrFood({ ...base, amounts: new Map([[1005, 1], [1079, 2]]) })?.per100g.carbs).toBe(0);
	});

	it("treats a missing nutrient as unknown, not zero", () => {
		const food = normaliseUsdaSrFood({ ...base, amounts: new Map([[1003, 1], [1004, 1], [1079, 2]]) });
		expect(food?.per100g).toEqual({ energyKcal: null, protein: 1, fat: 1, carbs: null, fibre: 2, salt: null });
	});
});

describe("rawFromName", () => {
	it("INSA: cru, crua, crus, cruas as a word", () => {
		expect(rawFromName("Arroz agulha cru", "insa")).toBe(true);
		expect(rawFromName("Cenoura crua", "insa")).toBe(true);
		expect(rawFromName("Cogumelos crus", "insa")).toBe(true);
		expect(rawFromName("Ameixas cruas, com casca", "insa")).toBe(true);
		expect(rawFromName("Crumble de maçã", "insa")).toBeNull();
		expect(rawFromName("Arroz cozido simples", "insa")).toBeNull();
	});

	it("CIQUAL and USDA: raw is true, cooking words are false, else unknown", () => {
		expect(rawFromName("Carrot, raw", "ciqual")).toBe(true);
		expect(rawFromName("Potato, boiled/cooked in water", "ciqual")).toBe(false);
		expect(rawFromName("Chicken, breast, roasted", "ciqual")).toBe(false);
		expect(rawFromName("Beef, ground, raw", "usda-sr")).toBe(true);
		expect(rawFromName("Potatoes, baked, flesh", "usda-sr")).toBe(false);
		expect(rawFromName("Fish, cod, fried", "usda-sr")).toBe(false);
		expect(rawFromName("Spices, pepper, black", "usda-sr")).toBeNull();
		expect(rawFromName("Strawberry, drawn", "usda-sr")).toBeNull();
	});
});
