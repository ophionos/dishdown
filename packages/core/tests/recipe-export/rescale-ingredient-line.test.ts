// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import type { IngredientParserOptions } from "../../src/parser/ingredient-parse";
import { describe, it, expect } from "vitest";
import { rescaleIngredientLine } from "../../src/recipe-export/rescale-ingredient-line";

const PT: IngredientParserOptions = { locale: "pt-PT" };
// Dishdown: the locale is required, so English is asked for by name.
const EN: IngredientParserOptions = { locale: "en" };

describe("rescaleIngredientLine", () => {
	it("returns the raw line unchanged when the multiplier is 1", () => {
		expect(rescaleIngredientLine("- 2 cups flour", 1, EN)).toBe("- 2 cups flour");
	});

	it("scales the quantity and reformats the line", () => {
		expect(rescaleIngredientLine("- 2 cups flour", 2, EN)).toBe("- 4 cups flour");
	});

	it("preserves a checked/unchecked checkbox marker", () => {
		expect(rescaleIngredientLine("- [x] 2 cups flour", 2, EN)).toBe("- [x] 4 cups flour");
		expect(rescaleIngredientLine("- [ ] 2 cups flour", 2, EN)).toBe("- [ ] 4 cups flour");
	});

	it("preserves a numbered list marker", () => {
		expect(rescaleIngredientLine("1. 2 cups flour", 2, EN)).toBe("1. 4 cups flour");
	});

	it("re-appends the inline note and tags after scaling", () => {
		expect(rescaleIngredientLine("- 2 cups flour (sifted) #pantry", 2, EN)).toBe("- 4 cups flour (sifted) #pantry");
	});

	it("returns the raw line unchanged when it doesn't parse into a named ingredient", () => {
		expect(rescaleIngredientLine("- ", 2, EN)).toBe("- ");
	});

	it("formats a fractional scaled quantity via formatQuantity", () => {
		expect(rescaleIngredientLine("- 1 cup sugar", 0.5, EN)).toBe("- 1/2 cup sugar");
	});

	// The multiplier has nothing to act on without a quantity, so rebuilding the
	// line could only lose text. It used to reformat anyway, which turned
	// "- sal q.b." into "- sal (q.b.)" once qualifiers moved into the note, and
	// cost English the trailing period in "- salt to taste."
	it("returns a line with no quantity unchanged", () => {
		expect(rescaleIngredientLine("- sal q.b.", 2, PT)).toBe("- sal q.b.");
		expect(rescaleIngredientLine("- salt to taste.", 2, EN)).toBe("- salt to taste.");
	});

	// The parser strips the preposition joining a unit to its ingredient. English
	// survives that ("4 cups flour"), Portuguese does not: "4 dente alho" is not a
	// sentence.
	it("restores the locale preposition between unit and ingredient", () => {
		expect(rescaleIngredientLine("- 2 dentes de alho", 2, PT)).toBe("- 4 dentes de alho");
		expect(rescaleIngredientLine("- 200 g de farinha", 2, PT)).toBe("- 400 g de farinha");
	});

	// A "de" inside the ingredient's own name is not a joiner, and with no unit
	// there is no joint for one to sit in.
	it("does not invent a preposition where the parser removed none", () => {
		expect(rescaleIngredientLine("- 1 pão de ló", 2, PT)).toBe("- 2 pão de ló");
		expect(rescaleIngredientLine("- 2 cups of flour", 2, EN)).toBe("- 4 cups flour");
	});
});

// Dishdown: CRLF case (CLAUDE.md trap). A CRLF note split on "\n" hands each
// line over with a trailing "\r". This records what the ported function does
// with it today; the writer (DESIGN.md §11 step 6) must keep the line ending.
describe("rescaleIngredientLine on a CRLF line", () => {
	it("scales the same as the LF line", () => {
		expect(rescaleIngredientLine("- 2 dentes de alho\r", 2, PT).replace(/\r$/, "")).toBe("- 4 dentes de alho");
	});

	it("passes an unscaled CRLF line through byte for byte", () => {
		expect(rescaleIngredientLine("- 2 dentes de alho\r", 1, PT)).toBe("- 2 dentes de alho\r");
		expect(rescaleIngredientLine("- sal q.b.\r", 2, PT)).toBe("- sal q.b.\r");
	});

	it("drops the trailing \r when it rebuilds a scaled line", () => {
		expect(rescaleIngredientLine("- 2 dentes de alho\r", 2, PT)).toBe("- 4 dentes de alho");
	});
});
