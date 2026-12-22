// #97: new notes and imports write the shape in docs/architecture.md § "Recipe note shape".
import { describe, expect, it } from "vitest";
import { buildRecipeNote } from "../../src/importer/note-template-render";
import { emphasiseAmount } from "../../src/importer/amount-emphasis";
import { ingredientParserOptions } from "../../src/parser/ingredient-parse";
import { DEFAULT_SETTINGS } from "../../src/settings/settings-defaults";
import type { ExtractedRecipe } from "../../src/importer/recipe-extract-types";

const PT = { ...DEFAULT_SETTINGS, recipeLocale: "pt-PT" };
const PT_OPTIONS = ingredientParserOptions(PT);

function recipe(overrides: Partial<ExtractedRecipe> = {}): ExtractedRecipe {
	return {
		title: "Bolachas de aveia",
		description: "",
		heroImage: null,
		servings: null,
		prepTime: null,
		cookTime: null,
		totalTime: null,
		ingredientGroups: [{ name: null, items: ["200 g de flocos de aveia", "100 g de manteiga"] }],
		instructionGroups: [{ name: null, items: ["Misture.", "Leve ao forno."] }],
		notesGroups: [],
		sourceUrl: "",
		calories: null,
		protein: null,
		fat: null,
		carbs: null,
		...overrides,
	};
}

const frontmatterOf = (note: string) => note.slice(0, note.indexOf("\n---\n", 3) + 5);

describe("buildRecipeNote: the documented note shape (RecipeMD)", () => {
	it("writes the keys in the documented order, with the configured names and a quoted servings", () => {
		const full = recipe({
			heroImage: "images/bolachas.jpg",
			servings: "4",
			prepTime: 10,
			cookTime: 20,
			totalTime: 30,
			sourceUrl: "https://example.com/bolachas",
			calories: 300,
			protein: 20,
			fat: 10,
			carbs: 40,
		});
		const note = buildRecipeNote(full, PT, { useRecipeMd: true, today: "2026-11-30", created: "2026-11-30 00:50", tags: ["Dessert"] });
		expect(frontmatterOf(note)).toBe(
			[
				"---",
				"tags:",
				"  - Dessert",
				"source: https://example.com/bolachas",
				"image: images/bolachas.jpg",
				'servings: "4"',
				"prepTime: 10",
				"cookTime: 20",
				"totalTime: 30",
				"created: 2026-11-30 00:50",
				"carbs: 40",
				"fat: 10",
				"protein: 20",
				"calories: 300",
				"---",
				"",
			].join("\n"),
		);
	});

	it("leaves out every key without a value", () => {
		const note = buildRecipeNote(recipe(), PT, { useRecipeMd: true, today: "2026-11-30", created: "2026-11-30 00:50", tags: ["Dessert"] });
		expect(frontmatterOf(note)).toBe("---\ntags:\n  - Dessert\ncreated: 2026-11-30 00:50\n---\n");
	});

	it("leaves out tags and created when there are none", () => {
		const note = buildRecipeNote(recipe({ sourceUrl: "https://example.com" }), PT, { useRecipeMd: true, today: "2026-11-30" });
		expect(frontmatterOf(note)).toBe("---\nsource: https://example.com\n---\n");
	});

	it("uses the configured property names", () => {
		const settings = { ...PT, prepTimeProperty: "prep", imageProperty: "cover", servingsProperty: "yield" };
		const note = buildRecipeNote(recipe({ prepTime: 5, heroImage: "x.jpg", servings: "2" }), settings, { useRecipeMd: true, today: "2026-11-30" });
		expect(note).toContain("\nprep: 5\n");
		expect(note).toContain("\ncover: x.jpg\n");
		expect(note).toContain('\nyield: "2"\n');
		expect(note).not.toMatch(/^prepTime:/m);
	});

	it("drops repeated tags without regard to case, and a leading #", () => {
		const note = buildRecipeNote(recipe(), PT, { useRecipeMd: true, today: "2026-11-30", tags: ["Dessert", "dessert", "Vegan"] });
		expect(frontmatterOf(note)).toBe("---\ntags:\n  - Dessert\n  - Vegan\n---\n");
	});

	it("writes the amounts in RecipeMD emphasis", () => {
		const note = buildRecipeNote(recipe({ ingredientGroups: [{ name: null, items: ["200 g de flocos de aveia", "2 ovos", "Sal q.b."] }] }), PT, {
			useRecipeMd: true,
			today: "2026-11-30",
		});
		expect(note).toContain("\n- *200 g* de flocos de aveia\n- *2* ovos\n- Sal q.b.\n");
	});

	it("writes no blank block for an empty description", () => {
		const note = buildRecipeNote(recipe(), PT, { useRecipeMd: true, today: "2026-11-30", created: "2026-11-30 00:50" });
		expect(note).toContain("---\n\n# Bolachas de aveia\n\n---\n\n- *200 g*");
		const withText = buildRecipeNote(recipe({ description: "Estaladiças." }), PT, { useRecipeMd: true, today: "2026-11-30" });
		expect(withText).toContain("# Bolachas de aveia\n\nEstaladiças.\n\n---\n");
		const heading = buildRecipeNote(recipe(), PT, { today: "2026-11-30", created: "2026-11-30 00:50" });
		expect(heading).toContain("---\n\n## Ingredients\n");
	});

	it("keeps plain amounts in the heading template", () => {
		const note = buildRecipeNote(recipe(), PT, { today: "2026-11-30" });
		expect(note).toContain("\n- 200 g de flocos de aveia\n");
	});
});

describe("emphasiseAmount", () => {
	const cases: [string, string][] = [
		["200 g de flocos de aveia", "*200 g* de flocos de aveia"],
		["2 batatas médias", "*2* batatas médias"],
		["1,5 l de água", "*1,5 l* de água"],
		["1 c. sopa de azeite", "*1 c. sopa* de azeite"],
		["125-150 g de farinha", "*125-150 g* de farinha"],
		["½ limão", "*½* limão"],
		["Sal q.b.", "Sal q.b."],
		["q.b. de pimenta", "q.b. de pimenta"],
		["uma cebola", "uma cebola"],
		["*100 g* manteiga", "*100 g* manteiga"],
		["", ""],
	];
	for (const [input, expected] of cases) {
		it(`"${input}"`, () => {
			expect(emphasiseAmount(input, PT_OPTIONS)).toBe(expected);
		});
	}

	it("keeps the two halves byte-identical, also a trailing CR", () => {
		expect(emphasiseAmount("200 g  farinha\r", PT_OPTIONS)).toBe("*200 g*  farinha\r");
		expect(emphasiseAmount("2 a 3 dentes de alho", PT_OPTIONS)).toBe("*2 a 3 dentes* de alho");
		expect(emphasiseAmount("1.000 g de farinha", PT_OPTIONS)).toBe("*1.000 g* de farinha");
		expect(emphasiseAmount("200 g\r", PT_OPTIONS)).toBe("200 g\r");
	});

	it("reads the same after the change", () => {
		expect(emphasiseAmount("3 lbs, trimmed beef", ingredientParserOptions({ ...DEFAULT_SETTINGS, recipeLocale: "en" }))).toBe(
			"*3 lbs*, trimmed beef",
		);
	});
});
