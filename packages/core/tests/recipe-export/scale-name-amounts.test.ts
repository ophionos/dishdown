import { describe, expect, it } from "vitest";
import { scaleNameAmounts, sumNameAmounts } from "../../src/recipe-export/scale-name-amounts";
import { formatScaledIngredient, rescaleIngredientLine } from "../../src/recipe-export/rescale-ingredient-line";
import { parseIngredientLine, ingredientParserOptions } from "../../src/parser/ingredient-parse";
import { DEFAULT_SETTINGS } from "../../src/settings/settings-defaults";

const PT = ingredientParserOptions({ ...DEFAULT_SETTINGS, recipeLocale: "pt-PT" });
const EN = ingredientParserOptions({ ...DEFAULT_SETTINGS, recipeLocale: "en" });

describe("scaleNameAmounts", () => {
	it.each([
		["ovos + 2 gemas", 2, "ovos + 4 gemas"],
		["ovos e 2 gemas", 2, "ovos e 4 gemas"],
		["ovos E 2 gemas", 3, "ovos E 6 gemas"],
		["sal e 2 folhas de louro", 2, "sal e 4 folhas de louro"],
		["farinha + 1 c. sopa de fermento", 0.5, "farinha + 1/2 c. sopa de fermento"],
		["ovos + 2-3 gemas", 2, "ovos + 4-6 gemas"],
		["ovos + 2 a 3 gemas", 2, "ovos + 4-6 gemas"],
		["farinha + 1.500 g açúcar", 2, "farinha + 3000 g açúcar"],
		["ovos + 2 gemas + 1 clara", 2, "ovos + 4 gemas + 2 clara"],
		["ovos+2 gemas", 2, "ovos+4 gemas"],
	])("pt-PT: %j × %d → %j", (name, multiplier, expected) => {
		expect(scaleNameAmounts(name, multiplier, { locale: "pt-PT" })).toBe(expected);
	});

	it("leaves text without a number after a separator as it is", () => {
		for (const name of ["sal e pimenta", "sal e pimenta q.b.", "pão de ló", "ovos + gemas", "farinha tipo 65"]) {
			expect(scaleNameAmounts(name, 2, { locale: "pt-PT" })).toBe(name);
		}
	});

	it("uses the words of the locale: 'and' in English, 'e' in Portuguese", () => {
		expect(scaleNameAmounts("eggs and 2 yolks", 2, { locale: "en" })).toBe("eggs and 4 yolks");
		expect(scaleNameAmounts("eggs e 2 yolks", 2, { locale: "en" })).toBe("eggs e 2 yolks");
		expect(scaleNameAmounts("ovos and 2 gemas", 2, { locale: "pt-PT" })).toBe("ovos and 2 gemas");
		expect(scaleNameAmounts("eggs + 2 yolks", 2, { locale: "en" })).toBe("eggs + 4 yolks");
	});

	it("writes decimals with the given separator", () => {
		expect(scaleNameAmounts("batatas + 1 kg cenouras", 0.75, { locale: "pt-PT", decimalSeparator: "," })).toBe("batatas + 0,75 kg cenouras");
		expect(scaleNameAmounts("farinha + 150 g açúcar", 0.5, { locale: "pt-PT" })).toBe("farinha + 75 g açúcar");
		// Without a metric unit, like the first amount: a fraction.
		expect(scaleNameAmounts("ovos + 3 gemas", 0.5, { locale: "pt-PT", decimalSeparator: "," })).toBe("ovos + 1 1/2 gemas");
	});

	it("changes nothing at multiplier 1", () => {
		expect(scaleNameAmounts("ovos + 1,5 gemas", 1, { locale: "pt-PT" })).toBe("ovos + 1,5 gemas");
	});
});

describe("sumNameAmounts", () => {
	const pt = { locale: "pt-PT", decimalSeparator: "," };
	it.each([
		["ovos + 4 gemas", "ovos + 2 gemas", "ovos + 6 gemas"],
		["Ovos + 4 gemas", "ovos + 2 gemas", "Ovos + 6 gemas"],
		["ovos + 2-3 gemas", "ovos + 2 gemas", "ovos + 4-5 gemas"],
		["batatas + 0,5 kg cenouras", "batatas + 0,25 kg cenouras", "batatas + 0,75 kg cenouras"],
		["ovos + 4 gemas", "ovos + 2 claras", "ovos + 4 gemas"],
		["ovos + 4 gemas", "ovos + gemas", "ovos + 4 gemas"],
		["ovos + 4 gemas + 1 clara", "ovos + 2 gemas", "ovos + 4 gemas + 1 clara"],
		["sal e pimenta", "sal e pimenta", "sal e pimenta"],
	])("%j and %j → %j", (a, b, expected) => {
		expect(sumNameAmounts(a, b, pt)).toBe(expected);
	});
});

describe("two amounts in one line", () => {
	it("formatScaledIngredient scales both", () => {
		const parsed = parseIngredientLine("6 ovos + 2 gemas", PT)!;
		expect(formatScaledIngredient(parsed, 2, { locale: "pt-PT" })).toBe("12 ovos + 4 gemas");
	});

	it("rescaleIngredientLine scales both, also in a CRLF line", () => {
		expect(rescaleIngredientLine("- 6 ovos + 2 gemas", 2, PT)).toBe("- 12 ovos + 4 gemas");
		expect(rescaleIngredientLine("- 6 ovos e 2 gemas\r", 2, PT)).toBe("- 12 ovos e 4 gemas");
		expect(rescaleIngredientLine("- 2 eggs and 1 yolk", 3, EN)).toBe("- 6 eggs and 3 yolk");
	});

	it("rescaleIngredientLine scales the second amount of a line with no first one, and keeps the rest of the text", () => {
		expect(rescaleIngredientLine("- sal e 2 folhas de louro", 2, PT)).toBe("- sal e 4 folhas de louro");
		expect(rescaleIngredientLine("- sal e 2 folhas de louro\r", 2, PT)).toBe("- sal e 4 folhas de louro\r");
		expect(rescaleIngredientLine("- sal q.b.", 2, PT)).toBe("- sal q.b.");
	});
});
