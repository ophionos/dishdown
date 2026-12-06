// Dishdown (#130): the density table. Each key is checked against the name the
// parser gives a real line, so a key that no line can reach fails here.
import { describe, expect, it } from "vitest";
import { DENSITIES, densityOf, foodKey } from "../../src/units/densities";
import { VOLUME_ML } from "../../src/units/measures";
import { parseIngredientLine } from "../../src/parser/ingredient-parse";

const PT_KEYS = [
	"farinha", "farinha de trigo", "farinha integral", "açúcar", "açúcar branco", "açúcar mascavado", "açúcar em pó",
	"manteiga", "arroz", "flocos de aveia", "aveia", "cacau em pó", "cacau", "amido de milho", "maizena",
	"sal", "mel", "leite", "natas", "azeite", "óleo", "água",
];
const EN_KEYS = [
	"flour", "all-purpose flour", "plain flour", "whole wheat flour", "wholemeal flour", "sugar", "granulated sugar",
	"white sugar", "brown sugar", "powdered sugar", "icing sugar", "butter", "rice", "oats", "rolled oats",
	"cocoa powder", "cocoa", "cornstarch", "cornflour", "breadcrumbs", "salt", "honey", "milk", "cream", "heavy cream",
	"olive oil", "oil", "water",
];

describe("DENSITIES", () => {
	it("lists every key once, in one of the two locale lists", () => {
		const keys = DENSITIES.flatMap((d) => d.keys);
		expect(new Set(keys).size).toBe(keys.length);
		expect([...keys].sort()).toEqual([...PT_KEYS, ...EN_KEYS].sort());
	});

	it("cites a source and has a positive weight for each food", () => {
		for (const d of DENSITIES) {
			expect(d.source).not.toBe("");
			expect(d.gramsPerCup).toBeGreaterThan(0);
		}
	});

	it.each(PT_KEYS)("pt-PT key %s is the name the parser gives", (key) => {
		const p = parseIngredientLine(`- *1 chávena* de ${key}`, { locale: "pt-PT" });
		expect([foodKey(p!.name), p!.unit]).toEqual([key, "chávena"]);
	});

	it.each(EN_KEYS)("en key %s is the name the parser gives", (key) => {
		const p = parseIngredientLine(`- 1 cup ${key}`, { locale: "en" });
		expect([foodKey(p!.name), p!.unit]).toEqual([key, "cup"]);
	});
});

describe("densityOf", () => {
	it("gives the table's grams per US cup as g/ml", () => {
		expect(densityOf("flour")!.gPerMl * VOLUME_ML.cup!).toBeCloseTo(125, 9);
		expect(densityOf("Farinha ")).toEqual(densityOf("farinha"));
		expect(densityOf("flour")!.weighed).toBe(true);
		expect(densityOf("leite")!.weighed).toBe(false);
		expect(densityOf("courgette")).toBeNull();
	});

	it("takes the household's ml weight over the table, and ignores other units", () => {
		const overrides = [
			{ key: "Farinha", unit: "ml", grams: 0.6 },
			{ key: "farinha", unit: "c. sopa", grams: 8 },
			{ key: "polvilho", unit: "ML", grams: 0.7 },
		];
		expect(densityOf("farinha", overrides)).toEqual({ gPerMl: 0.6, weighed: true });
		expect(densityOf("polvilho", overrides)).toEqual({ gPerMl: 0.7, weighed: false });
		expect(densityOf("açúcar", overrides)!.gPerMl * VOLUME_ML.cup!).toBeCloseTo(200, 9);
	});
});
