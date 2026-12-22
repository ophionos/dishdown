import { describe, it, expect } from "vitest";
import { readSavedNutrition } from "../../src/parser/nutrition-fields";
import { DEFAULT_SETTINGS } from "../../src/settings/settings-defaults";

const settings = { ...DEFAULT_SETTINGS, recipeLocale: "en" };

describe("readSavedNutrition", () => {
	it("reads flat keys", () => {
		expect(readSavedNutrition({ calories: 420, protein: 30, fat: 12, carbs: 50 }, settings)).toEqual({
			calories: 420,
			protein: 30,
			fat: 12,
			carbs: 50,
		});
	});

	it("reads a nested nutrition object", () => {
		const fm = { nutrition: { calories: 300, protein: 20, fat: 10, carbs: 40 } };
		expect(readSavedNutrition(fm, settings)).toEqual({ calories: 300, protein: 20, fat: 10, carbs: 40 });
	});

	it("tries the aliases after the configured key", () => {
		expect(readSavedNutrition({ kcal: 100, "total fat": 5, carbohydrates: 9 }, settings)).toEqual({
			calories: 100,
			protein: null,
			fat: 5,
			carbs: 9,
		});
	});

	it("prefers a configured key that differs from the default", () => {
		const custom = { ...settings, caloriesProperty: "energy" };
		expect(readSavedNutrition({ energy: 500, calories: 100 }, custom).calories).toBe(500);
		expect(readSavedNutrition({ calories: 100 }, custom).calories).toBe(100);
	});

	it("reads string numbers", () => {
		expect(readSavedNutrition({ calories: "250", protein: "12.5" }, settings)).toMatchObject({ calories: 250, protein: 12.5 });
	});

	it("reads a decimal comma and a thousands comma (#226)", () => {
		const fm = { calories: "1,200", protein: "12,5", fat: "0,125 g", carbs: "1.234,5" };
		expect(readSavedNutrition(fm, settings)).toEqual({ calories: 1200, protein: 12.5, fat: 0.125, carbs: 1234.5 });
		expect(readSavedNutrition({ nutrition: { protein: "12,5 g" } }, settings).protein).toBe(12.5);
	});

	it("gives null for missing values", () => {
		expect(readSavedNutrition({}, settings)).toEqual({ calories: null, protein: null, fat: null, carbs: null });
		expect(readSavedNutrition({ calories: "n/a", nutrition: [1] }, settings).calories).toBeNull();
	});
});
