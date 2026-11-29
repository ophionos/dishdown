import { describe, expect, it } from "vitest";
import { convertUsIngredient, convertUsRecipe, convertUsTemperatures } from "../../src/importer/us-units";
import type { ExtractedRecipe } from "../../src/importer/recipe-extract-types";
import { parseIngredientLine } from "../../src/parser/ingredient-parse";
import { BASE_LOCALE_ID } from "../../src/parser/locales";

describe("convertUsIngredient", () => {
	it("converts cups and fluid ounces to ml, and keeps the original amount after the name", () => {
		expect(convertUsIngredient("1 cup flour")).toBe("240 ml flour (1 cup)");
		expect(convertUsIngredient("2 cups whole milk, warm")).toBe("470 ml whole milk, warm (2 cups)");
		expect(convertUsIngredient("1/2 cup sugar")).toBe("120 ml sugar (1/2 cup)");
		expect(convertUsIngredient("1 1/2 Cups water")).toBe("350 ml water (1 1/2 Cups)");
		expect(convertUsIngredient("¾ cup oil")).toBe("180 ml oil (¾ cup)");
		expect(convertUsIngredient("1½ cups rice")).toBe("350 ml rice (1½ cups)");
		expect(convertUsIngredient("4 fl oz cream")).toBe("120 ml cream (4 fl oz)");
		expect(convertUsIngredient("8 fluid ounces stock")).toBe("240 ml stock (8 fluid ounces)");
	});

	it("converts ounces and pounds to g", () => {
		expect(convertUsIngredient("8 oz cream cheese")).toBe("230 g cream cheese (8 oz)");
		expect(convertUsIngredient("1 lb ground beef")).toBe("450 g ground beef (1 lb)");
		expect(convertUsIngredient("2.5 pounds potatoes")).toBe("1150 g potatoes (2.5 pounds)");
		expect(convertUsIngredient("1 ounce chocolate")).toBe("28 g chocolate (1 ounce)");
		expect(convertUsIngredient("3 lbs. chicken thighs")).toBe("1350 g chicken thighs (3 lbs.)");
	});

	it("converts a range", () => {
		expect(convertUsIngredient("1-2 cups broth")).toBe("240-470 ml broth (1-2 cups)");
		expect(convertUsIngredient("2 to 3 lb pork")).toBe("910-1350 g pork (2 to 3 lb)");
	});

	it("uses a metric amount that the line already gives", () => {
		expect(convertUsIngredient("1 cup (120 g) flour")).toBe("120 g flour (1 cup)");
		expect(convertUsIngredient("1 cup / 240 ml milk")).toBe("240 ml milk (1 cup)");
		expect(convertUsIngredient("2 cups (250g) all-purpose flour, sifted")).toBe("250g all-purpose flour, sifted (2 cups)");
	});

	it("keeps a list marker in front, and a CRLF line ending", () => {
		expect(convertUsIngredient("- 1 cup flour")).toBe("- 240 ml flour (1 cup)");
		expect(convertUsIngredient("1 cup flour\r")).toBe("240 ml flour (1 cup)\r");
		expect(convertUsIngredient("2 tbsp butter\r")).toBe("2 tbsp butter\r");
	});

	it("leaves other lines as they are", () => {
		for (const line of [
			"2 tbsp butter",
			"1 tsp salt",
			"200 g farinha",
			"3 eggs",
			"1 cupcake liner",
			"2 (8 oz) packages cream cheese",
			"salt and pepper",
			"1 cup",
			"",
		]) {
			expect(convertUsIngredient(line)).toBe(line);
		}
	});
});

describe("convertUsTemperatures", () => {
	it("converts °F to °C, rounded to 5, and keeps the original", () => {
		expect(convertUsTemperatures("Preheat the oven to 350°F.")).toBe("Preheat the oven to 175 °C (350 °F).");
		expect(convertUsTemperatures("Bake at 425 °F for 20 minutes")).toBe("Bake at 220 °C (425 °F) for 20 minutes");
		expect(convertUsTemperatures("Heat to 375 degrees F, then 400 degrees Fahrenheit")).toBe(
			"Heat to 190 °C (375 °F), then 205 °C (400 °F)",
		);
		expect(convertUsTemperatures("Roast at 450 F until brown")).toBe("Roast at 230 °C (450 °F) until brown");
		expect(convertUsTemperatures("Fry at 350ºF")).toBe("Fry at 175 °C (350 °F)");
	});

	it("leaves text that already gives °C, and other numbers with F", () => {
		expect(convertUsTemperatures("Preheat to 350°F (175°C).")).toBe("Preheat to 350°F (175°C).");
		expect(convertUsTemperatures("Bake at 180 °C")).toBe("Bake at 180 °C");
		expect(convertUsTemperatures("Use 2 F-size eggs")).toBe("Use 2 F-size eggs");
		expect(convertUsTemperatures("Step 12 F")).toBe("Step 12 F");
	});
});

describe("convertUsRecipe", () => {
	it("converts the ingredients, and the temperatures in steps and notes", () => {
		const recipe: ExtractedRecipe = {
			title: "Cake at 350°F",
			description: "",
			heroImage: null,
			servings: null,
			prepTime: null,
			cookTime: null,
			totalTime: null,
			ingredientGroups: [{ name: "Batter", items: ["1 cup flour", "2 tbsp butter"] }],
			instructionGroups: [{ name: null, items: ["Preheat the oven to 350°F."] }],
			notesGroups: [{ name: null, items: ["Keeps at 40 °F for a week."] }],
			sourceUrl: "",
			calories: null,
			protein: null,
			fat: null,
			carbs: null,
		};
		const out = convertUsRecipe(recipe);
		expect(out.ingredientGroups).toEqual([{ name: "Batter", items: ["240 ml flour (1 cup)", "2 tbsp butter"] }]);
		expect(out.instructionGroups[0]!.items).toEqual(["Preheat the oven to 175 °C (350 °F)."]);
		expect(out.notesGroups[0]!.items).toEqual(["Keeps at 5 °C (40 °F) for a week."]);
		expect(out.title).toBe("Cake at 350°F");
	});
});

describe("a converted line in the parser", () => {
	it("reads the metric amount, and the original as a note, in both locales", () => {
		for (const locale of [BASE_LOCALE_ID, "pt-PT"]) {
			expect(parseIngredientLine("240 ml flour (1 cup)", { locale })).toMatchObject({ quantity: 240, unit: "ml", name: "flour" });
			expect(parseIngredientLine("230 g queijo creme (8 oz)", { locale })).toMatchObject({ quantity: 230, unit: "g", name: "queijo creme" });
		}
		expect(parseIngredientLine("240 ml flour (1 cup)", { locale: BASE_LOCALE_ID })?.note).toContain("1 cup");
	});
});
