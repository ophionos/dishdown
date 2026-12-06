// Dishdown (#130): the amount formatters in the reader's units.
import { describe, expect, it } from "vitest";
import { parseIngredientLine } from "../../src/parser/ingredient-parse";
import { formatScaledIngredient, scaledAmountText } from "../../src/recipe-export/rescale-ingredient-line";
import { formatGroceryAmount } from "../../src/grocery/grocery-list";
import { densityOf } from "../../src/units/densities";

function parse(line: string, locale: string) {
	const p = parseIngredientLine(line, { locale });
	if (!p) throw new Error(`no parse: ${line}`);
	return p;
}

describe("scaledAmountText with units", () => {
	it("converts after scaling, so the unit fits the size", () => {
		const p = parse("- 1 lb beef", "en");
		expect(scaledAmountText(p, 1, { locale: "en", units: { system: "metric", density: null } })).toBe("455 g");
		expect(scaledAmountText(p, 3, { locale: "en", units: { system: "metric", density: null } })).toBe("1.35 kg");
	});

	it("weighs a weighed food and keeps a poured one in millilitres", () => {
		const flour = parse("- 2 cups flour", "en");
		expect(scaledAmountText(flour, 1, { locale: "en", units: { system: "metric", density: densityOf("flour") } })).toBe("250 g");
		const milk = parse("- 1-2 cups milk", "en");
		expect(scaledAmountText(milk, 1, { locale: "en", rangeSeparator: "–", units: { system: "metric", density: densityOf("milk") } })).toBe("235–475 ml");
	});

	it("gives a pt-PT recipe its own cup in US mode, with the plural", () => {
		const p = parse("- *300 g* de farinha", "pt-PT");
		expect(scaledAmountText(p, 1, { locale: "pt-PT", units: { system: "us", density: densityOf("farinha") } })).toBe("2 1/3 chávenas");
	});

	it("is the written amount as written, and for spoons and counts", () => {
		const p = parse("- 2 cups flour", "en");
		expect(scaledAmountText(p, 1, { locale: "en", units: { system: "as-written", density: densityOf("flour") } })).toBe("2 cups");
		expect(scaledAmountText(parse("- 2 tbsp flour", "en"), 1, { locale: "en", units: { system: "metric", density: densityOf("flour") } })).toBe("2 tbsp");
		expect(scaledAmountText(parse("- *2 dentes* de alho", "pt-PT"), 2, { locale: "pt-PT", units: { system: "us", density: null } })).toBe("4 dentes");
	});

	it("drops the second measure once the amount is converted", () => {
		const p = parse("- 250 g / 8 oz cheese", "en");
		expect(p.alt?.unit).toBe("oz");
		expect(scaledAmountText(p, 1, { locale: "en", units: { system: "us", density: null } })).toBe("8 oz");
		expect(scaledAmountText(p, 1, { locale: "en", units: { system: "metric", density: null } })).toBe("250 g / 8 oz");
	});

	it("keeps the joiner and the name in the whole line", () => {
		const p = parse("- *200 g* de farinha\r", "pt-PT");
		const line = formatScaledIngredient(p, 1, { locale: "pt-PT", joiner: "de", units: { system: "us", density: densityOf("farinha") } });
		expect(line).toBe("1 1/2 chávenas de farinha");
	});
});

describe("formatGroceryAmount with units", () => {
	it("shows a list amount in the reader's units, with the locale's decimal mark", () => {
		expect(formatGroceryAmount(3, "lb", "pt-PT", { system: "metric", density: null })).toBe("1,35 kg");
		expect(formatGroceryAmount(500, "g", "en", { system: "us", density: null })).toBe("1 lb");
		expect(formatGroceryAmount(500, "g", "en", { system: "as-written", density: null })).toBe("500 g");
		expect(formatGroceryAmount(null, "cup", "en", { system: "metric", density: null })).toBe("");
	});
});
