// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import { describe, it, expect } from "vitest";
import {
	BASE_IMPORT_LABELS,
	parseLabelList,
	resolveImportLabels,
} from "../../src/importer/import-labels";

describe("parseLabelList", () => {
	it("splits on commas and trims", () => {
		expect(parseLabelList(" ingredientes , o que precisa ")).toEqual(["ingredientes", "o que precisa"]);
	});

	it("drops empty entries", () => {
		// An empty word compiles into an alternation branch matching everywhere,
		// so a trailing comma must not survive into the vocabulary.
		expect(parseLabelList("ingredientes,,")).toEqual(["ingredientes"]);
		expect(parseLabelList("   ")).toEqual([]);
	});
});

describe("resolveImportLabels", () => {
	it("falls back to the base vocabulary for an unknown locale", () => {
		expect(resolveImportLabels("xx-XX")).toEqual(BASE_IMPORT_LABELS);
	});

	it("layers user words ahead of locale ahead of base", () => {
		const resolved = resolveImportLabels("pt-PT", { ingredientsSection: ["lista de compras"] });

		expect(resolved.ingredientsSection[0]).toBe("lista de compras");
		expect(resolved.ingredientsSection).toContain("ingredientes");
		expect(resolved.ingredientsSection).toContain("ingredients");
	});

	it("removes duplicates that differ only by accent", () => {
		const resolved = resolveImportLabels("pt-PT", { instructionsSection: ["preparacao"] });
		const folded = resolved.instructionsSection.filter((w) => w === "preparacao" || w === "preparação");

		expect(folded).toHaveLength(1);
	});

	it("fills every field even when the locale supplies none", () => {
		const resolved = resolveImportLabels("en");
		for (const [field, words] of Object.entries(resolved)) {
			expect(words.length, `${field} is empty`).toBeGreaterThan(0);
		}
	});
});

// Dishdown: no importer words in the settings yet; the override layer is tested directly.
describe("resolveImportLabels overrides", () => {
	it("adds extra words without losing the locale's own", () => {
		const resolved = resolveImportLabels("pt-PT", { instructionsSection: ["vamos cozinhar"] });

		expect(resolved.instructionsSection).toContain("vamos cozinhar");
		expect(resolved.instructionsSection).toContain("preparação");
	});
});
