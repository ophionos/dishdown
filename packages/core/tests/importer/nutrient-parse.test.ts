// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import { describe, it, expect } from "vitest";
import { parseNutrient } from "../../src/importer/nutrient-parse";

describe("parseNutrient", () => {
	it("extracts a leading integer", () => {
		expect(parseNutrient("300 kcal")).toBe(300);
	});

	it("extracts and rounds a leading decimal", () => {
		expect(parseNutrient("12.5g")).toBe(13);
		expect(parseNutrient("12.4g")).toBe(12);
	});

	it("reads a thousands comma and a decimal comma (#226)", () => {
		expect(parseNutrient("1,200 kcal")).toBe(1200);
		expect(parseNutrient("12,5 g")).toBe(13);
		expect(parseNutrient("about 12,4 g")).toBe(12);
	});

	it("returns null when there is no leading number", () => {
		expect(parseNutrient("n/a")).toBeNull();
		expect(parseNutrient("")).toBeNull();
	});
});
