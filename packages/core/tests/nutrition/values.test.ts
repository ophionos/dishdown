// Dishdown (#44): nutrient values from the source tables, and the one energy definition.
import { describe, it, expect } from "vitest";
import { energyFromMacros, parseNutrientValue, roundStored } from "../../src/nutrition/values";

describe("parseNutrientValue", () => {
	it("reads a decimal comma and a decimal point", () => {
		expect(parseNutrientValue("4,41")).toBe(4.41);
		expect(parseNutrientValue("4.41")).toBe(4.41);
		expect(parseNutrientValue(" 12 ")).toBe(12);
		expect(parseNutrientValue("0")).toBe(0);
	});

	it("reads float noise from a spreadsheet as the number it stands for", () => {
		expect(parseNutrientValue("17.399999999999999")).toBe(17.4);
		expect(parseNutrientValue("2.2999999999999998")).toBe(2.3);
	});

	it("gives null for unknown values: a dash, an empty cell, text", () => {
		expect(parseNutrientValue("-")).toBeNull();
		expect(parseNutrientValue("")).toBeNull();
		expect(parseNutrientValue("   ")).toBeNull();
		expect(parseNutrientValue("n.d.")).toBeNull();
	});

	it("counts traces and values below a limit as 0", () => {
		expect(parseNutrientValue("traces")).toBe(0);
		expect(parseNutrientValue("Traces")).toBe(0);
		expect(parseNutrientValue("< 0,2")).toBe(0);
		expect(parseNutrientValue("<0.1")).toBe(0);
	});
});

describe("energyFromMacros", () => {
	it("uses the EU 1169/2011 factors: 4 carbs, 4 protein, 9 fat, 2 fibre", () => {
		expect(energyFromMacros({ protein: 5, fat: 2, carbs: 10, fibre: 3 })).toBe(84);
	});

	it("counts an unknown fibre as 0", () => {
		expect(energyFromMacros({ protein: 5, fat: 2, carbs: 10, fibre: null })).toBe(78);
	});

	it("is unknown when protein, fat or carbs is unknown", () => {
		expect(energyFromMacros({ protein: null, fat: 2, carbs: 10, fibre: 3 })).toBeNull();
		expect(energyFromMacros({ protein: 5, fat: null, carbs: 10, fibre: 3 })).toBeNull();
		expect(energyFromMacros({ protein: 5, fat: 2, carbs: null, fibre: 3 })).toBeNull();
	});
});

describe("roundStored", () => {
	it("keeps at most 3 decimals", () => {
		expect(roundStored(1.23456)).toBe(1.235);
		expect(roundStored(0.00434)).toBe(0.004);
		expect(roundStored(351.66)).toBe(351.66);
		expect(roundStored(17.399999999999999)).toBe(17.4);
	});
});
