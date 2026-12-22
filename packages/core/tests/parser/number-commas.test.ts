import { describe, it, expect } from "vitest";
import { withDotDecimals } from "../../src/parser/number-commas";

describe("withDotDecimals (#226)", () => {
	it.each([
		["12,5 g", "12.5 g"],
		["0,125 g", "0.125 g"],
		["1,25", "1.25"],
		["1,200 kcal", "1200 kcal"],
		["12,345,678", "12345678"],
		["1,234.5", "1234.5"],
		["1.234,5", "1234.5"],
	])("reads %s as %s", (text, expected) => {
		expect(withDotDecimals(text)).toBe(expected);
	});

	it("reads three decimals before the unit g as decimals: no serving has a kilogram of a nutrient", () => {
		expect(withDotDecimals("1,125 g")).toBe("1.125 g");
		expect(withDotDecimals("1,125g")).toBe("1.125g");
	});

	it("leaves text without a comma inside a number as it is", () => {
		for (const text of ["12.5g", "1.200 kcal", "300", "n/a", "10, 20", "a,b", ""]) expect(withDotDecimals(text)).toBe(text);
	});
});
