import { describe, it, expect } from "vitest";
import { isStapleLine, stapleKeys } from "../../src/grocery/staples";
import { recipeContributionLines } from "../../src/grocery/grocery-list";
import { ingredientParserOptions, parseIngredientLine } from "../../src/parser/ingredient-parse";
import { DEFAULT_SETTINGS } from "../../src/settings/settings-defaults";

const pt = ingredientParserOptions({ ...DEFAULT_SETTINGS, recipeLocale: "pt-PT" });
const en = ingredientParserOptions({ ...DEFAULT_SETTINGS, recipeLocale: "en" });

function ptLine(text: string) {
	const p = parseIngredientLine(text, pt);
	if (!p) throw new Error(`no parse: ${text}`);
	return p;
}

function enLine(text: string) {
	const p = parseIngredientLine(text, en);
	if (!p) throw new Error(`no parse: ${text}`);
	return p;
}

describe("isStapleLine", () => {
	it("finds salt, pepper and water in pt-PT, with or without an amount", () => {
		for (const text of ["Sal q.b.", "1 c. chá de sal", "Pimenta preta q.b.", "750 ml de água a ferver", "Água"]) {
			expect(isStapleLine(ptLine(text), "pt-PT"), text).toBe(true);
		}
	});

	it("finds any q.b. line in pt-PT", () => {
		expect(isStapleLine(ptLine("Azeite q.b."), "pt-PT")).toBe(true);
		expect(isStapleLine(ptLine("Salsa picada q.b."), "pt-PT")).toBe(true);
	});

	it("leaves shopping alone in pt-PT", () => {
		for (const text of ["1 cebola (picada)", "Salsa", "1 l de água com gás", "Salsicha", "250 g de arroz carolino", "Azeitonas pretas"]) {
			expect(isStapleLine(ptLine(text), "pt-PT"), text).toBe(false);
		}
	});

	it("finds salt, pepper, water and 'to taste' in English", () => {
		for (const text of ["Salt, to taste", "1 tsp salt", "Black pepper", "2 cups water", "Olive oil, as needed"]) {
			expect(isStapleLine(enLine(text), "en"), text).toBe(true);
		}
		for (const text of ["2 onions", "Sparkling water", "Sesame oil"]) {
			expect(isStapleLine(enLine(text), "en"), text).toBe(false);
		}
	});

	it("finds oil with an amount (#131)", () => {
		for (const text of ["2 c. sopa de azeite", "1 fio de azeite", "100 ml de óleo", "Azeite virgem extra"]) {
			expect(isStapleLine(ptLine(text), "pt-PT"), text).toBe(true);
		}
		for (const text of ["1 tbsp olive oil", "2 tbsp vegetable oil", "Oil"]) {
			expect(isStapleLine(enLine(text), "en"), text).toBe(true);
		}
	});

	it("throws for an unknown locale", () => {
		expect(() => isStapleLine(ptLine("Sal q.b."), "fr")).toThrow(/staples/);
	});
});

describe("stapleKeys", () => {
	it("gives the keys that recipeContributionLines uses", () => {
		const lines = ["1 cebola", "Sal q.b.", "750 ml de água a ferver", "4 ovos"].map((l) => parseIngredientLine(l, pt));
		const keys = stapleKeys(lines, "pt-PT");
		const contribution = recipeContributionLines(lines, 1, { locale: "pt-PT" });
		expect(contribution.filter((c) => keys.has(c.key)).map((c) => c.name.toLowerCase())).toEqual(["sal", "água a ferver"]);
	});
});
