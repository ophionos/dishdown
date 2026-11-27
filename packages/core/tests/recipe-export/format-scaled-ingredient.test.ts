// Dishdown tests for the client-side scaling helper.
import { describe, it, expect } from "vitest";
import type { IngredientParserOptions } from "../../src/parser/ingredient-parse";
import { parseIngredientLine } from "../../src/parser/ingredient-parse";
import {
	formatScaledIngredient,
	ingredientJoiner,
	rescaleIngredientLine,
} from "../../src/recipe-export/rescale-ingredient-line";

const PT: IngredientParserOptions = { locale: "pt-PT" };
const EN: IngredientParserOptions = { locale: "en" };

function scaled(raw: string, multiplier: number, options: IngredientParserOptions): string {
	const parsed = parseIngredientLine(raw, options);
	if (!parsed) throw new Error(`no parse: ${raw}`);
	return formatScaledIngredient(parsed, multiplier, { joiner: ingredientJoiner(raw, parsed, options), locale: options.locale });
}

describe("formatScaledIngredient", () => {
	it("scales and keeps the pt-PT preposition when the joiner is passed", () => {
		expect(scaled("- 2 dentes de alho", 2, PT)).toBe("4 dentes de alho");
		expect(scaled("- *200 g* de farinha", 1.5, PT)).toBe("300 g de farinha");
	});

	it("drops the preposition when no joiner is passed", () => {
		const parsed = parseIngredientLine("- 2 dentes de alho", PT)!;
		expect(formatScaledIngredient(parsed, 2, { locale: "pt-PT" })).toBe("4 dentes alho");
	});

	it("shows the unit in the number of the scaled amount", () => {
		expect(scaled("- 2 dentes de alho", 0.5, PT)).toBe("1 dente de alho");
		expect(scaled("- 1 dente de alho", 3, PT)).toBe("3 dentes de alho");
		expect(scaled("- 1 chávena de leite", 0.5, PT)).toBe("1/2 chávena de leite");
		expect(scaled("- 1 embalagem de natas", 2, PT)).toBe("2 embalagens de natas");
		// The upper bound of a range decides.
		expect(scaled("- 1-2 folhas de louro", 1, PT)).toBe("1-2 folhas de louro");
		// Abbreviations have no plural.
		expect(scaled("- 1 c. sopa de azeite", 2, PT)).toBe("2 c. sopa de azeite");
		expect(scaled("- 1 cup sugar", 2, EN)).toBe("2 cups sugar");
		expect(scaled("- 2 cups sugar", 0.5, EN)).toBe("1 cup sugar");
		expect(scaled("- 1 loaf bread", 2, EN)).toBe("2 loaves bread");
		expect(scaled("- 1 tsp salt", 2, EN)).toBe("2 tsp salt");
	});

	it("formats fractions and ranges through the core formatters", () => {
		expect(scaled("- 1 cup sugar", 0.5, EN)).toBe("1/2 cup sugar");
		expect(scaled("- 2-3 bananas", 2, EN)).toBe("4-6 bananas");
		const parsed = parseIngredientLine("- 2-3 bananas", EN)!;
		expect(formatScaledIngredient(parsed, 1, { rangeSeparator: "–", locale: "en" })).toBe("2–3 bananas");
	});

	it("can leave the tags out for display", () => {
		const parsed = parseIngredientLine("- 2 cups flour (sifted) #pantry", EN)!;
		expect(formatScaledIngredient(parsed, 2, { includeTags: false, locale: "en" })).toBe("4 cups flour (sifted)");
	});

	it("is the same text rescaleIngredientLine writes after the marker", () => {
		for (const raw of ["- 2 dentes de alho", "- 1 pão de ló", "- *200 g* fiambre", "- 3 ovos (batidos)"]) {
			const parsed = parseIngredientLine(raw, PT)!;
			const text = formatScaledIngredient(parsed, 3, { joiner: ingredientJoiner(raw, parsed, PT), locale: "pt-PT" });
			expect(rescaleIngredientLine(raw, 3, PT)).toBe(`- ${text}`);
		}
	});

	it("gives the same result for a CRLF line as for its LF twin", () => {
		const lf = "- 2 dentes de alho";
		const crlf = `${lf}\r`;
		expect(scaled(crlf, 2, PT)).toBe(scaled(lf, 2, PT));
		expect(scaled(crlf, 2, PT)).not.toContain("\r");
	});
});
