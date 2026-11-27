// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import { describe, it, expect } from "vitest";
import { categorize } from "../../src/grocery/category-match";
import type { CategoryOverride } from "../../src/types";

describe("categorize", () => {
	it("uses the built-in dictionary by default", () => {
		expect(categorize("chicken breast", { locale: "en", tags: [], overrides: [], source: "dictionary" })).toBe("Meat");
	});

	it("prefers the longest dictionary keyword match", () => {
		// "chicken breast" (Meat, len 14) should beat "chicken" (Poultry-ish/Meat, len 7)
		expect(categorize("boneless chicken breast", { locale: "en", tags: [], overrides: [], source: "dictionary" })).toBe("Meat");
	});

	it("falls back to 'Other' when nothing matches", () => {
		expect(categorize("xyzzy unknown item", { locale: "en", tags: [], overrides: [], source: "dictionary" })).toBe("Other");
	});

	it("prioritizes user overrides over the dictionary, longest match wins", () => {
		const overrides: CategoryOverride[] = [
			{ match: "flour", category: "Custom Baking" },
			{ match: "almond flour", category: "Custom Nuts" },
		];
		expect(categorize("almond flour", { locale: "en", tags: [], overrides: overrides, source: "dictionary" })).toBe("Custom Nuts");
		expect(categorize("all-purpose flour", { locale: "en", tags: [], overrides: overrides, source: "dictionary" })).toBe("Custom Baking");
	});

	it("uses tag-based resolution when source is 'tag'", () => {
		expect(categorize("something", { locale: "en", tags: ["produce"], overrides: [], source: "tag" })).toBe("Produce");
	});

	it("falls back to 'Other' for 'tag' source when there are no usable tags", () => {
		expect(categorize("chicken breast", { locale: "en", tags: [], overrides: [], source: "tag" })).toBe("Other");
	});

	it("falls back to the dictionary for 'tag-then-dictionary' when there are no tags", () => {
		expect(categorize("chicken breast", { locale: "en", tags: [], overrides: [], source: "tag-then-dictionary" })).toBe("Meat");
	});

	it("files the English example ingredients on the right shelf", () => {
		const en = (name: string) => categorize(name, { locale: "en", tags: [], overrides: [], source: "dictionary" });
		// "red wine" (Alcohol) is longer than "vinegar": the vinegar needs its own phrase.
		expect(en("red wine vinegar")).toBe("Condiment");
		expect(en("white wine vinegar")).toBe("Condiment");
		// A can on the shelf, not a dairy product.
		expect(en("coconut milk")).toBe("Canned");
		expect(en("red lentils")).toBe("Grain");
		expect(en("mild curry paste")).toBe("Sauce");
		// The canned forms keep their longer phrase.
		expect(en("canned lentils")).toBe("Canned");
	});

	// Water in a recipe comes from the tap; bottled water keeps its own phrase.
	it("files plain water under Other, in both locales", () => {
		const en = (name: string) => categorize(name, { locale: "en", tags: [], overrides: [], source: "dictionary" });
		const pt = (name: string) => categorize(name, { locale: "pt-PT", tags: [], overrides: [], source: "dictionary" });
		expect(en("water")).toBe("Other");
		expect(en("boiling water")).toBe("Other");
		expect(en("sparkling water")).toBe("Beverage");
		expect(pt("água")).toBe("Outros");
		expect(pt("água a ferver")).toBe("Outros");
		expect(pt("água com gás")).toBe("Bebidas");
	});

	it("prefers a tag match over the dictionary for 'tag-then-dictionary'", () => {
		expect(categorize("chicken breast", { locale: "en", tags: ["produce"], overrides: [], source: "tag-then-dictionary" })).toBe("Produce");
	});
});
