// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import { describe, it, expect } from "vitest";
import { parseIngredientLine } from "../../src/parser/ingredient-parse";
import { scaleAmount, scaleNumbers } from "../../src/parser/ingredient-amount";
import { rescaleIngredientLine } from "../../src/recipe-export/rescale-ingredient-line";
import type { IngredientParserOptions } from "../../src/parser/ingredient-parse";
import { BASE_LOCALE_ID } from "../../src/parser/locales";

// Dishdown: the locale is required on every parse entry point.
const EN: IngredientParserOptions = { locale: BASE_LOCALE_ID };

function amountOf(line: string, multiplier: number) {
	const parsed = parseIngredientLine(line, EN);
	if (!parsed) throw new Error("did not parse");
	return scaleAmount(parsed, multiplier);
}

describe("scaleAmount", () => {
	it("scales both ends of a range", () => {
		expect(amountOf("2-3 bananas", 2).text).toBe("4–6");
		expect(amountOf("1/2 - 3/4 tsp sea salt", 2).text).toBe("1–1 1/2");
	});

	it("scales a second measure with the same multiplier", () => {
		expect(amountOf("125 g / 4 oz rice sticks", 2).alt).toEqual({ text: "8", unit: "oz" });
	});

	it("shows scaled metric amounts as decimals, in both measures", () => {
		expect(amountOf("125 g / 4 oz rice sticks", 1 / 3).text).toBe("41.7");
		expect(amountOf("8 cups|1892 ml water", 1 / 3).alt).toEqual({ text: "631", unit: "ml" });
		expect(amountOf("1 1/2 kg flour", 1).text).toBe("1.5");
		expect(amountOf("12.5 g yeast", 1).text).toBe("12.5");
		expect(amountOf("1.25 kg potatoes", 1).text).toBe("1.25");
		expect(amountOf("0.25 l stock", 1).text).toBe("0.25");
	});

	it("shows one number when a scaled range collapses", () => {
		expect(amountOf("1-1.01 tsp salt", 1).text).toBe("1");
	});
});

describe("rescaleIngredientLine with ranges and second measures", () => {
	it("keeps ranges and second measures intact when rescaling", () => {
		expect(rescaleIngredientLine("- 2-3 bananas", 2, EN)).toBe("- 4-6 bananas");
		expect(rescaleIngredientLine("- 125 g / 4 oz rice sticks", 2, EN)).toBe("- 250 g / 8 oz rice sticks");
		expect(rescaleIngredientLine("- 1 ½ cups panko", 2, EN)).toBe("- 3 cups panko");
	});

	it("round-trips: a rescaled line parses back to the same amounts", () => {
		const once = rescaleIngredientLine("- 3 to 4 large eggs", 2, EN);
		expect(parseIngredientLine(once, EN)).toMatchObject({ quantity: 8, quantityMin: 6 });
	});
});

describe("second measure ranges", () => {
	it("parses and rescales a range in both measures", () => {
		expect(parseIngredientLine("125-150 g / 4-5 oz rice", EN)).toMatchObject({
			quantity: 150, quantityMin: 125, alt: { quantity: 5, quantityMin: 4, unit: "oz" },
		});
		expect(rescaleIngredientLine("- 125-150 g / 4-5 oz rice", 2, EN)).toBe("- 250-300 g / 8-10 oz rice");
	});
});

describe("scaleNumbers", () => {
	it("scales every numeric field together", () => {
		const parsed = parseIngredientLine("2-3 g / 4-5 oz salt", EN);
		if (!parsed) throw new Error("did not parse");
		expect(scaleNumbers(parsed, 2)).toEqual({ quantity: 6, quantityMin: 4, alt: { quantity: 10, quantityMin: 8, unit: "oz" } });
	});

	it("omits optional fields for a plain ingredient", () => {
		const parsed = parseIngredientLine("2 cups flour", EN);
		if (!parsed) throw new Error("did not parse");
		expect(scaleNumbers(parsed, 2)).toEqual({ quantity: 4 });
	});
});

// Dishdown: CRLF case (CLAUDE.md trap). This documents the plugin's behaviour
// as it is, not a chosen contract. A rebuilt line (multiplier != 1) loses the
// trailing "\r", while multiplier 1 returns the input unchanged with its "\r".
// The line ending is inconsistent: the writer port (DESIGN.md §6) must pass
// lines without their ending, or fix this, and then update this test.
describe("rescaleIngredientLine on a line from a CRLF note (known inconsistency)", () => {
	it("drops the trailing CR when it rebuilds the line, and keeps it at multiplier 1", () => {
		expect(rescaleIngredientLine("- 2-3 bananas\r", 2, EN)).toBe("- 4-6 bananas");
		expect(rescaleIngredientLine("- 2-3 bananas\r", 1, EN)).toBe("- 2-3 bananas\r");
	});
});
