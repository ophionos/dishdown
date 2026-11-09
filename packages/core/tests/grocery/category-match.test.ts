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

	it("prefers a tag match over the dictionary for 'tag-then-dictionary'", () => {
		expect(categorize("chicken breast", { locale: "en", tags: ["produce"], overrides: [], source: "tag-then-dictionary" })).toBe("Produce");
	});
});
