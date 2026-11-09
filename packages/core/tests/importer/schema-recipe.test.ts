import { describe, it, expect } from "vitest";
import { cleanSchemaText, findSchemaRecipe, schemaRecipeToExtracted } from "../../src/importer/schema-recipe";

// Shaped like Pingo Doce's JSON-LD (the one Portuguese site in the corpus with real Recipe data).
const PINGO_DOCE = {
	"@context": "https://schema.org",
	"@graph": [
		{ "@type": "WebPage", name: "Bacalhau à Brás" },
		{
			"@type": ["Recipe"],
			name: "Bacalhau &agrave; Br&aacute;s",
			description: "<p>Um cl&aacute;ssico.</p>",
			image: [{ "@type": "ImageObject", url: "https://example.pt/bras.jpg" }],
			recipeYield: ["4", "4 porções"],
			prepTime: "PT20M",
			cookTime: "PT25M",
			totalTime: "PT45M",
			recipeIngredient: ["400 g de bacalhau demolhado", " 300 g de batata palha ", ""],
			recipeInstructions: [
				{ "@type": "HowToStep", name: "Passo 1", text: "Desfie o bacalhau." },
				{ "@type": "HowToStep", name: "Passo 2", text: "Aloure a cebola\n em azeite." },
			],
			nutrition: { "@type": "NutritionInformation", calories: "520 kcal", proteinContent: "32 g", fatContent: "28.4 g" },
		},
	],
};

describe("findSchemaRecipe", () => {
	it("finds the Recipe in a @graph, an array, or under mainEntity", () => {
		expect(findSchemaRecipe(PINGO_DOCE)?.["prepTime"]).toBe("PT20M");
		expect(findSchemaRecipe([{ "@type": "Organization" }, { "@type": "Recipe", name: "X" }])?.["name"]).toBe("X");
		expect(findSchemaRecipe({ "@type": "WebPage", mainEntity: { "@type": "http://schema.org/Recipe", name: "Y" } })?.["name"]).toBe("Y");
		expect(findSchemaRecipe({ "@type": "Article" })).toBeNull();
		expect(findSchemaRecipe("Recipe")).toBeNull();
	});
});

describe("schemaRecipeToExtracted", () => {
	it("maps a Pingo Doce-like recipe", () => {
		const r = schemaRecipeToExtracted(findSchemaRecipe(PINGO_DOCE)!, "https://example.pt/r")!;
		expect(r.title).toBe("Bacalhau à Brás");
		expect(r.description).toBe("Um clássico.");
		expect(r.heroImage).toBe("https://example.pt/bras.jpg");
		expect(r.servings).toBe("4 porções");
		expect([r.prepTime, r.cookTime, r.totalTime]).toEqual([20, 25, 45]);
		expect(r.ingredientGroups).toEqual([{ name: null, items: ["400 g de bacalhau demolhado", "300 g de batata palha"] }]);
		// Only `text`, never "Passo 1"; one line per step.
		expect(r.instructionGroups).toEqual([{ name: null, items: ["Desfie o bacalhau.", "Aloure a cebola em azeite."] }]);
		expect([r.calories, r.protein, r.fat, r.carbs]).toEqual([520, 32, 28, null]);
		expect(r.sourceUrl).toBe("https://example.pt/r");
	});

	it("keeps HowToSection groups and loose steps before them", () => {
		const r = schemaRecipeToExtracted(
			{
				"@type": "Recipe",
				name: "Bolo",
				recipeInstructions: [
					"Ligue o forno.",
					{ "@type": "HowToSection", name: "Massa", itemListElement: [{ "@type": "HowToStep", text: "Bata os ovos." }, { "@type": "HowToStep", text: "Junte a farinha." }] },
					{ "@type": "HowToSection", name: "Cobertura", itemListElement: { "@type": "HowToStep", text: "Derreta o chocolate." } },
				],
			},
			"",
		)!;
		expect(r.instructionGroups).toEqual([
			{ name: null, items: ["Ligue o forno."] },
			{ name: "Massa", items: ["Bata os ovos.", "Junte a farinha."] },
			{ name: "Cobertura", items: ["Derreta o chocolate."] },
		]);
	});

	it("splits a single instructions string into lines", () => {
		const r = schemaRecipeToExtracted({ "@type": "Recipe", name: "X", recipeInstructions: "Um.<br>Dois.\r\nTrês." }, "")!;
		expect(r.instructionGroups).toEqual([{ name: null, items: ["Um.", "Dois.", "Três."] }]);
	});

	it("reads a number yield, a string image and the legacy ingredients key", () => {
		const r = schemaRecipeToExtracted({ "@type": "Recipe", name: "X", recipeYield: 6, image: "a.jpg", ingredients: ["sal"] }, "")!;
		expect(r.servings).toBe("6");
		expect(r.heroImage).toBe("a.jpg");
		expect(r.ingredientGroups[0]!.items).toEqual(["sal"]);
	});

	it("gives null without a name", () => {
		expect(schemaRecipeToExtracted({ "@type": "Recipe", recipeIngredient: ["sal"] }, "")).toBeNull();
	});
});

describe("cleanSchemaText", () => {
	it("decodes numeric entities and encoded tags", () => {
		expect(cleanSchemaText("Caf&#233; &#x26; p&atilde;o")).toBe("Café & pão");
		expect(cleanSchemaText("&lt;p&gt;Mexa&lt;/p&gt;")).toBe("Mexa");
		expect(cleanSchemaText(12)).toBe("12");
		expect(cleanSchemaText(null)).toBe("");
	});
});
