// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import { describe, it, expect } from "vitest";
import { parseLeadingQuantity } from "../../src/parser/quantity-parse";
import { getVocabulary } from "../../src/parser/vocabulary";
import { BASE_LOCALE_ID } from "../../src/parser/locales";

// Dishdown: the numeral table is a required argument. English has none.
// What a caller passes, for the plain metric words of these tests.
const unitAfter = (rest: string) => /^\S+/.exec(rest)?.[0] ?? "";
const EN = { numerals: getVocabulary(BASE_LOCALE_ID).numerals, locale: BASE_LOCALE_ID, unitAfter };
const PT = { numerals: getVocabulary("pt-PT").numerals, locale: "pt-PT", unitAfter };

describe("parseLeadingQuantity", () => {
	it("parses a plain integer", () => {
		expect(parseLeadingQuantity("2 cups flour", EN)).toEqual({ quantity: 2, rest: "cups flour" });
	});

	it("parses a plain decimal", () => {
		expect(parseLeadingQuantity("1.5 cups flour", EN)).toEqual({ quantity: 1.5, rest: "cups flour" });
	});

	it("parses 'a'/'an' as quantity 1", () => {
		expect(parseLeadingQuantity("a pinch of salt", EN)).toEqual({ quantity: 1, rest: "pinch of salt" });
		expect(parseLeadingQuantity("an onion", EN)).toEqual({ quantity: 1, rest: "onion" });
	});

	it("parses a simple ASCII fraction", () => {
		expect(parseLeadingQuantity("1/2 cup sugar", EN)).toEqual({ quantity: 0.5, rest: "cup sugar" });
	});

	it("parses a mixed ASCII number", () => {
		expect(parseLeadingQuantity("1 1/2 cups sugar", EN)).toEqual({ quantity: 1.5, rest: "cups sugar" });
	});

	it("parses a standalone unicode fraction", () => {
		expect(parseLeadingQuantity("½ cup butter", EN)).toEqual({ quantity: 0.5, rest: "cup butter" });
	});

	it("parses a whole number with an attached unicode fraction", () => {
		expect(parseLeadingQuantity("2½ cups rice", EN)).toEqual({ quantity: 2.5, rest: "cups rice" });
	});

	it("returns null quantity when there is no leading number", () => {
		expect(parseLeadingQuantity("salt to taste", EN)).toEqual({ quantity: null, rest: "salt to taste" });
	});

	it("handles a bad ASCII fraction (zero denominator) by falling through", () => {
		const result = parseLeadingQuantity("1/0 cup water", EN);
		expect(result.quantity).not.toBe(Infinity);
	});
});

describe("decimal notation", () => {
	it("accepts a leading decimal point", () => {
		expect(parseLeadingQuantity(".5 teaspoon salt", EN)).toEqual({ quantity: 0.5, rest: "teaspoon salt" });
	});

	it("accepts a comma as the decimal divider", () => {
		expect(parseLeadingQuantity("1,5 kg potatoes", EN)).toEqual({ quantity: 1.5, rest: "kg potatoes" });
		expect(parseLeadingQuantity(",5 kg potatoes", EN)).toEqual({ quantity: 0.5, rest: "kg potatoes" });
	});

	it("leaves a comma that follows the amount as text", () => {
		expect(parseLeadingQuantity("2, peeled onions", EN)).toEqual({ quantity: 2, rest: ", peeled onions" });
	});
});

describe("parseLeadingQuantity ranges and spaced mixed numbers", () => {
	it("parses a whole number, a space, and a unicode fraction", () => {
		expect(parseLeadingQuantity("1 ½ cups panko", EN)).toEqual({ quantity: 1.5, rest: "cups panko" });
	});

	it("reports the upper bound as quantity and the lower bound as min", () => {
		expect(parseLeadingQuantity("2-3 bananas", EN)).toEqual({ quantity: 3, min: 2, rest: "bananas" });
		expect(parseLeadingQuantity("3 to 4 large eggs", EN)).toEqual({ quantity: 4, min: 3, rest: "large eggs" });
		expect(parseLeadingQuantity("1/2 - 3/4 tsp sea salt", EN)).toEqual({ quantity: 0.75, min: 0.5, rest: "tsp sea salt" });
		expect(parseLeadingQuantity("2–3 bananas", EN)).toEqual({ quantity: 3, min: 2, rest: "bananas" });
		expect(parseLeadingQuantity("1 ½ - 2 cups milk", EN)).toEqual({ quantity: 2, min: 1.5, rest: "cups milk" });
	});

	it("collapses an equal pair to a single number", () => {
		expect(parseLeadingQuantity("2-2 bananas", EN)).toEqual({ quantity: 2, rest: "bananas" });
	});

	it("does not read hyphenated names, descending pairs, or chained numbers as ranges", () => {
		expect(parseLeadingQuantity("2-inch piece ginger", EN)).toEqual({ quantity: 2, rest: "-inch piece ginger" });
		expect(parseLeadingQuantity("5-1 thing", EN).min).toBeUndefined();
		expect(parseLeadingQuantity("1-2-3 sauce", EN).min).toBeUndefined();
		expect(parseLeadingQuantity("2 tomatoes", EN)).toEqual({ quantity: 2, rest: "tomatoes" });
		expect(parseLeadingQuantity("1 to taste", EN)).toEqual({ quantity: 1, rest: "to taste" });
	});

	it("keeps a following digit as part of the name", () => {
		expect(parseLeadingQuantity("2-3 12 oz cans tomatoes", EN)).toEqual({ quantity: 3, min: 2, rest: "12 oz cans tomatoes" });
	});
});

describe("parseLeadingQuantity: the range word of the locale (#198)", () => {
	it("reads \"a\" between two numbers as a range in pt-PT", () => {
		expect(parseLeadingQuantity("2 a 3 dentes de alho", PT)).toEqual({ quantity: 3, min: 2, rest: "dentes de alho" });
		expect(parseLeadingQuantity("2 A 3 dentes", PT)).toEqual({ quantity: 3, min: 2, rest: "dentes" });
		expect(parseLeadingQuantity("1/2 a 1 1/2 c. sopa", PT)).toEqual({ quantity: 1.5, min: 0.5, rest: "c. sopa" });
		expect(parseLeadingQuantity("½ a 1 limão", PT)).toEqual({ quantity: 1, min: 0.5, rest: "limão" });
		expect(parseLeadingQuantity("0,5 a 1,5 kg", PT)).toEqual({ quantity: 1.5, min: 0.5, rest: "kg" });
	});

	it("leaves \"a\" alone without a number after it, without spaces, or before a smaller number", () => {
		expect(parseLeadingQuantity("2 a gosto", PT)).toEqual({ quantity: 2, rest: "a gosto" });
		expect(parseLeadingQuantity("2a 3 dentes", PT)).toEqual({ quantity: 2, rest: "a 3 dentes" });
		expect(parseLeadingQuantity("2 a3 folhas", PT)).toEqual({ quantity: 2, rest: "a3 folhas" });
		expect(parseLeadingQuantity("5 a 1 coisa", PT)).toEqual({ quantity: 5, rest: "a 1 coisa" });
		expect(parseLeadingQuantity("2 à 3 dentes", PT)).toEqual({ quantity: 2, rest: "à 3 dentes" });
	});

	it("does not make a range from spelled-out numbers", () => {
		expect(parseLeadingQuantity("dois a 3 dentes", PT).min).toBeUndefined();
		expect(parseLeadingQuantity("2 a três dentes", PT).min).toBeUndefined();
	});

	it("does not read \"a\" as a range in English", () => {
		expect(parseLeadingQuantity("2 a 3 cloves", EN)).toEqual({ quantity: 2, rest: "a 3 cloves" });
	});
});

describe("parseLeadingQuantity: a thousands separator (#197)", () => {
	it.each([
		["1.000 g", 1000, 1],
		["1.500 ml", 1500, 1.5],
		["12.500 mg", 12500, 12.5],
		["1,000 g", 1, 1000],
		["1,500 ml", 1.5, 1500],
	])("%j is %d in pt-PT and %d in English", (text, pt, en) => {
		expect(parseLeadingQuantity(text, PT).quantity).toBe(pt);
		expect(parseLeadingQuantity(text, EN).quantity).toBe(en);
	});

	it("reads it in both bounds of a range", () => {
		expect(parseLeadingQuantity("1.000-1.500 g de farinha", PT)).toEqual({ quantity: 1500, min: 1000, rest: "g de farinha" });
		expect(parseLeadingQuantity("500 a 1.000 g de farinha", PT)).toEqual({ quantity: 1000, min: 500, rest: "g de farinha" });
	});

	it.each([
		["1.500 kg", 1.5],
		["1.500 l", 1.5],
		["1.500 sementes", 1.5],
		["0.125 g", 0.125],
		["1.50 g", 1.5],
		["1.5 g", 1.5],
		["1000.125 g", 1000.125],
		["1.0005 g", 1.0005],
	])("keeps %j as the decimal %d in pt-PT", (text, expected) => {
		expect(parseLeadingQuantity(text, PT).quantity).toBe(expected);
	});
});
