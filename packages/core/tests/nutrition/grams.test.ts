// Dishdown (#44): grams of an ingredient line, from mass units directly or from
// gram weights per piece, per count unit and per millilitre.
import { describe, it, expect } from "vitest";
import { BUILTIN_GRAM_WEIGHTS, gramsOf, type GramWeight } from "../../src/nutrition/grams";
import { parseIngredientLine } from "../../src/parser/ingredient-parse";
import { parseRecipeFile } from "../../src/parser/recipe-ingredients";
import { DEFAULT_SETTINGS } from "../../src/settings/settings-defaults";
import { densityOf } from "../../src/units/densities";
import { VOLUME_ML } from "../../src/units/measures";

const W = BUILTIN_GRAM_WEIGHTS;
/** g/ml from the one density table (#130). */
const d = (food: string): number => densityOf(food)!.gPerMl;

function pt(line: string) {
	const p = parseIngredientLine(line, { locale: "pt-PT" });
	if (!p) throw new Error(`no parse: ${line}`);
	return p;
}

function en(line: string) {
	const p = parseIngredientLine(line, { locale: "en" });
	if (!p) throw new Error(`no parse: ${line}`);
	return p;
}

describe("gramsOf", () => {
	it("converts mass units directly, with no weight needed", () => {
		expect(gramsOf(pt("- *250 g* de queijo"), [])).toBe(250);
		expect(gramsOf(pt("- *1,5 kg* de bacalhau"), [])).toBe(1500);
		expect(gramsOf(pt("- *500 mg* de açafrão"), [])).toBe(0.5);
		expect(gramsOf(en("- 4 oz cheese"), [])).toBeCloseTo(113.4, 1);
		expect(gramsOf(en("- 1 lb beef"), [])).toBeCloseTo(453.6, 1);
	});

	it("converts a volume with the food's density, and gives null without one", () => {
		expect(gramsOf(pt("- *2 dl* de leite"), W)).toBeCloseTo(200 * d("leite"), 6);
		expect(gramsOf(pt("- *1 l* de água"), W)).toBe(1000);
		expect(gramsOf(pt("- *2 dl* de caldo"), W)).toBeNull();
	});

	it("knows the spoon and cup volumes in both locales", () => {
		expect(gramsOf(pt("- *2 c. sopa* de azeite"), W)).toBeCloseTo(30 * d("azeite"), 6);
		expect(gramsOf(pt("- *1 colher de chá* de sal"), W)).toBeCloseTo(5 * d("sal"), 6);
		expect(gramsOf(pt("- *2 colheres de sobremesa* de mel"), W)).toBeCloseTo(20 * d("mel"), 6);
		expect(gramsOf(pt("- *1 chávena* de farinha"), W)).toBeCloseTo(240 * d("farinha"), 6);
		expect(gramsOf(en("- 2 tbsp butter"), W)).toBeCloseTo(30 * d("butter"), 6);
		expect(gramsOf(en("- 1 tsp salt"), W)).toBeCloseTo(5 * d("salt"), 6);
		expect(gramsOf(en("- 1 cup rice"), W)).toBeCloseTo(185, 6);
		expect(gramsOf(pt("- *2 c. café* de sal"), W)).toBeCloseTo(5 * d("sal"), 6);
		expect(gramsOf(pt("- *1 colher de café* de açúcar"), W)).toBeCloseTo(2.5 * d("açúcar"), 6);
	});

	it("knows the US volumes with the parser's spellings", () => {
		const cases: [string, string, number][] = [
			["- 1 fl oz milk", "fl oz", VOLUME_ML["fl oz"]! * d("milk")],
			["- 1 fluid ounce water", "fl oz", VOLUME_ML["fl oz"]!],
			["- 1 pint milk", "pt", VOLUME_ML.pt! * d("milk")],
			["- 1 quart water", "qt", VOLUME_ML.qt!],
			["- 1 gallon water", "gal", VOLUME_ML.gal!],
		];
		for (const [line, unit, grams] of cases) {
			const p = en(line);
			expect(p.unit).toBe(unit);
			expect(gramsOf(p, W)).toBeCloseTo(grams, 6);
		}
	});

	it("counts a dozen as 12 pieces", () => {
		const p = pt("- *1 dúzia* de ovos");
		expect([p.name, p.unit]).toEqual(["ovos", "dúzia"]);
		expect(gramsOf(p, W)).toBe(660);
		expect(gramsOf(pt("- *meia dúzia* de ovos"), W)).toBe(330);
		const e = en("- 1 dozen eggs");
		expect([e.name, e.unit]).toEqual(["eggs", "dozen"]);
		expect(gramsOf(e, W)).toBe(660);
		expect(gramsOf(pt("- *1 dúzia* de amêijoas"), W)).toBeNull();
	});

	it("leaves a glass unconverted", () => {
		expect(gramsOf(pt("- *1 copo* de leite"), W)).toBeNull();
	});

	it("needs a weight for a count and its unit", () => {
		expect(gramsOf(pt("- *2* ovos"), W)).toBe(110);
		expect(gramsOf(pt("- *2 dentes* de alho"), W)).toBe(10);
		expect(gramsOf(pt("- *1 lata* de atum"), W)).toBeNull();
		expect(gramsOf(pt("- *1* courgette"), W)).toBeNull();
	});

	it("gives null without an amount", () => {
		expect(gramsOf(pt("- sal q.b."), W)).toBeNull();
		expect(gramsOf(en("- salt to taste"), W)).toBeNull();
	});

	it("takes the first matching weight, so user weights override the builtin ones", () => {
		const user: GramWeight[] = [
			{ key: "Ovos", unit: "", grams: 60 },
			{ key: "farinha", unit: "c. sopa", grams: 8 },
			{ key: "natas", unit: "ml", grams: 1.01 },
		];
		const weights = [...user, ...W];
		expect(gramsOf(pt("- *2* ovos"), weights)).toBe(120);
		expect(gramsOf(pt("- *2 c. sopa* de farinha"), weights)).toBe(16);
		expect(gramsOf(pt("- *1 chávena* de farinha"), weights)).toBeCloseTo(240 * d("farinha"), 6);
		expect(gramsOf(pt("- *1 dl* de natas"), weights)).toBeCloseTo(101, 6);
	});

	it("matches the name part of the key, so case and spaces do not matter", () => {
		expect(gramsOf({ name: "  Ovos ", quantity: 1, unit: "" }, W)).toBe(55);
	});
});

describe("BUILTIN_GRAM_WEIGHTS", () => {
	// Each builtin key is checked against the name and unit the parser gives a real line.
	const PT_LINES: [string, number][] = [
		["- *1* ovo", 55],
		["- *2* ovos", 110],
		["- *1 dente* de alho", 5],
		["- *1* cebola", 150],
		["- *2* cebolas", 300],
		["- *1 c. sopa* de azeite", 15 * d("azeite")],
		["- *1 c. sopa* de óleo", 15 * d("óleo")],
		["- *1 dl* de leite", 100 * d("leite")],
		["- *1 dl* de água", 100],
		["- *1 c. sopa* de açúcar", 15 * d("açúcar")],
		["- *1 dl* de farinha", 100 * d("farinha")],
		["- *1 dl* de arroz", 100 * d("arroz")],
		["- *1 c. sopa* de manteiga", 15 * d("manteiga")],
		["- *1 c. chá* de sal", 5 * d("sal")],
		["- *1 c. sopa* de mel", 15 * d("mel")],
		["- *1* limão", 100],
		["- *2* limões", 200],
		["- *1* tomate", 120],
		["- *2* tomates", 240],
		["- *1* batata", 150],
		["- *2* batatas", 300],
		["- *1* cenoura", 70],
		["- *2* cenouras", 140],
	];
	const EN_LINES: [string, number][] = [
		["- 1 egg", 55],
		["- 2 eggs", 110],
		["- 2 cloves garlic", 10],
		["- 2 garlic cloves", 10],
		["- 1 garlic clove", 5],
		["- 1 onion", 150],
		["- 2 onions", 300],
		["- 1 tbsp olive oil", 15 * d("olive oil")],
		["- 1 tbsp oil", 15 * d("oil")],
		["- 1 cup milk", 244],
		["- 1 cup water", VOLUME_ML.cup!],
		["- 1 tbsp sugar", 15 * d("sugar")],
		["- 1 cup flour", 125],
		["- 1 cup rice", 185],
		["- 1 tbsp butter", 15 * d("butter")],
		["- 1 tsp salt", 5 * d("salt")],
		["- 1 tbsp honey", 15 * d("honey")],
		["- 1 lemon", 100],
		["- 2 lemons", 200],
		["- 1 tomato", 120],
		["- 2 tomatoes", 240],
		["- 1 potato", 150],
		["- 2 potatoes", 300],
		["- 1 carrot", 70],
		["- 2 carrots", 140],
	];

	it.each(PT_LINES)("pt-PT %s", (line, grams) => {
		expect(gramsOf(pt(line), W)).toBeCloseTo(grams, 6);
	});

	it.each(EN_LINES)("en %s", (line, grams) => {
		expect(gramsOf(en(line), W)).toBeCloseTo(grams, 6);
	});

	it("reads the same grams from a CRLF note", () => {
		const note = "---\r\nservings: 2\r\n---\r\n## Ingredientes\r\n\r\n- *2* ovos\r\n- *2 dentes* de alho\r\n- *1 c. sopa* de azeite\r\n";
		const settings = { ...DEFAULT_SETTINGS, ingredientsHeading: "Ingredientes", recipeLocale: "pt-PT" };
		const lines = parseRecipeFile("Receitas/Teste.md", note, settings);
		expect(lines.map((l) => [l.name, l.unit])).toEqual([["ovos", ""], ["alho", "dente"], ["azeite", "c. sopa"]]);
		expect(lines.map((l) => gramsOf(l, W))).toEqual([110, 10, expect.closeTo(15 * d("azeite"), 6)]);
	});

	it("has every builtin entry with a positive weight and no duplicate key and unit", () => {
		const seen = new Set<string>();
		for (const w of W) {
			expect(w.grams).toBeGreaterThan(0);
			const id = `${w.key}|${w.unit}`;
			expect(seen.has(id)).toBe(false);
			seen.add(id);
		}
	});
});
