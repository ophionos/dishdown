// Dishdown (#44): candidate foods for an ingredient name. No network.
import { describe, it, expect } from "vitest";
import { nutritionCandidates } from "../../src/nutrition/match";
import type { NutritionFood, NutritionTable } from "../../src/nutrition/types";

const EMPTY = { energyKcal: null, protein: null, fat: null, carbs: null, fibre: null, salt: null };

function food(id: string, name: string, raw: boolean | null): NutritionFood {
	return { id, name, group: "", raw, per100g: EMPTY };
}

const TABLE: NutritionTable = {
	format: 1,
	source: "test",
	title: "Test",
	version: "1",
	language: "pt-PT",
	attribution: "",
	foods: [
		food("1", "Arroz cozido simples", null),
		food("2", "Bolo de arroz", null),
		food("3", "Arroz agulha cru", true),
		food("4", "Arroz carolino cru", true),
		food("5", "Açúcar branco", null),
		food("6", "Pão de forma", null),
		food("7", "Cenoura cozida", false),
		food("8", "Cenoura crua", true),
		food("9", "Leite meio-gordo UHT", null),
		food("10", "Leite", null),
	],
};

const names = (query: string, limit?: number) => nutritionCandidates(query, TABLE, limit).map((f) => f.name);

describe("nutritionCandidates", () => {
	it("ranks matches at the start of the name first, then raw entries", () => {
		expect(names("arroz")).toEqual(["Arroz agulha cru", "Arroz carolino cru", "Arroz cozido simples", "Bolo de arroz"]);
		expect(names("cenoura")).toEqual(["Cenoura crua", "Cenoura cozida"]);
	});

	it("ranks fewer extra words first", () => {
		expect(names("leite")).toEqual(["Leite", "Leite meio-gordo UHT"]);
	});

	it("ranks raw entries above fewer extra words, and raw words are not extra words", () => {
		const table: NutritionTable = { ...TABLE, foods: [food("a", "Arroz doce", null), food("b", "Arroz agulha cru", true), food("c", "Arroz carolino cru", true)] };
		expect(nutritionCandidates("arroz", table).map((f) => f.name)).toEqual(["Arroz agulha cru", "Arroz carolino cru", "Arroz doce"]);
		const raw: NutritionTable = { ...TABLE, foods: [food("d", "Carrot, baby, raw", true), food("e", "Carrot, raw", true)] };
		expect(nutritionCandidates("carrot", raw).map((f) => f.name)).toEqual(["Carrot, raw", "Carrot, baby, raw"]);
	});

	it("finds the singular of a plural ingredient name (the parser keeps plurals)", () => {
		const table: NutritionTable = {
			...TABLE,
			foods: [
				food("1", "Pudim de leite e ovos", null),
				food("2", "Ovo de galinha inteiro, cru", true),
				food("3", "Limão, polpa", null),
				food("4", "Potato, flesh and skin, raw", true),
				food("5", "Tomate maduro cru", true),
			],
		};
		const names = (q: string) => nutritionCandidates(q, table).map((f) => f.name);
		expect(names("ovos")[0]).toBe("Ovo de galinha inteiro, cru");
		expect(names("ovos")).toContain("Pudim de leite e ovos");
		expect(names("limões")).toEqual(["Limão, polpa"]);
		expect(names("potatoes")).toEqual(["Potato, flesh and skin, raw"]);
		expect(names("tomates")).toEqual(["Tomate maduro cru"]);
	});

	it("ignores case and accents", () => {
		expect(names("acucar")).toEqual(["Açúcar branco"]);
		expect(names("AÇÚCAR")).toEqual(["Açúcar branco"]);
		expect(names("pao")).toEqual(["Pão de forma"]);
	});

	it("matches the start of a word only, and needs every token", () => {
		expect(names("ar")).toEqual(["Arroz agulha cru", "Arroz carolino cru", "Arroz cozido simples", "Bolo de arroz"]);
		expect(names("roz")).toEqual([]);
		expect(names("arroz cru")).toEqual(["Arroz agulha cru", "Arroz carolino cru"]);
		expect(names("gordo leite")).toEqual(["Leite meio-gordo UHT"]);
		expect(names("arroz batata")).toEqual([]);
	});

	it("keeps to the limit and gives nothing for an empty query", () => {
		expect(names("arroz", 2)).toEqual(["Arroz agulha cru", "Arroz carolino cru"]);
		expect(names("  ")).toEqual([]);
		expect(names("- ,")).toEqual([]);
	});
});
