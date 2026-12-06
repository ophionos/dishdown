import { describe, it, expect } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/settings/settings-defaults";
import { DEFAULT_GALLERY_STATE } from "../../src/gallery/gallery-types";
import { buildGalleryItem } from "../../src/gallery/gallery-item";
import { filterGalleryItems } from "../../src/gallery/gallery-filters";
import { matchesSearch, parseSearch, rankBySearch, searchRank } from "../../src/gallery/gallery-search";

const SETTINGS = { ...DEFAULT_SETTINGS, recipeLocale: "pt-PT" };

function item(path: string, ingredients: string[] = [], tags: string[] = []) {
	const title = path.split("/").pop()!.replace(/\.md$/, "");
	return buildGalleryItem({ path, title, tags, ingredients, frontmatter: {}, modified: 0 }, SETTINGS);
}

const caril = item("Caril de grão.md", ["grão-de-bico cozido", "leite de coco", "cebola"], ["vegetariano"]);
const frango = item("Aves/Frango assado.md", ["frango", "batatas", "alho"]);
const sopa = item("Sopas/Sopa da avó.md", ["grão-de-bico", "couve", "frango"]);

describe("parseSearch", () => {
	it("splits at spaces, folds, and reads the ing: prefix", () => {
		expect(parseSearch("  Grão  ing:FRANGO ")).toEqual([
			{ text: "grao", ingredientOnly: false },
			{ text: "frango", ingredientOnly: true },
		]);
	});

	it("keeps a quoted phrase as one term, also after ing:", () => {
		expect(parseSearch('ing:"leite de coco" "sopa da"')).toEqual([
			{ text: "leite de coco", ingredientOnly: true },
			{ text: "sopa da", ingredientOnly: false },
		]);
	});

	it("drops empty terms and reads an unclosed quote to the end", () => {
		expect(parseSearch('ing: "" ing:"leite de')).toEqual([{ text: "leite de", ingredientOnly: true }]);
		expect(parseSearch("   ")).toEqual([]);
	});
});

describe("matchesSearch", () => {
	it("matches title, tag, folder or ingredient, without case or accents", () => {
		expect(matchesSearch(caril, parseSearch("caril"))).toBe(true);
		expect(matchesSearch(caril, parseSearch("VEGETARIANO"))).toBe(true);
		expect(matchesSearch(frango, parseSearch("aves"))).toBe(true);
		expect(matchesSearch(caril, parseSearch("coco"))).toBe(true);
		expect(matchesSearch(sopa, parseSearch("avo"))).toBe(true);
		expect(matchesSearch(frango, parseSearch("coco"))).toBe(false);
	});

	it("needs every term", () => {
		expect(matchesSearch(sopa, parseSearch("grao frango"))).toBe(true);
		expect(matchesSearch(caril, parseSearch("grao frango"))).toBe(false);
	});

	it("restricts an ing: term to the ingredients", () => {
		expect(matchesSearch(frango, parseSearch("ing:frango"))).toBe(true);
		expect(matchesSearch(item("Frango.md", ["arroz"]), parseSearch("ing:frango"))).toBe(false);
		expect(matchesSearch(caril, parseSearch("ing:vegetariano"))).toBe(false);
	});

	it("matches everything with no terms", () => {
		expect(matchesSearch(caril, [])).toBe(true);
	});
});

describe("searchRank and rankBySearch", () => {
	it("ranks title matches first and keeps the order within each rank", () => {
		const items = [sopa, caril, frango];
		expect(rankBySearch(items, "frango").map((i) => i.title)).toEqual(["Frango assado", "Sopa da avó", "Caril de grão"]);
		expect(rankBySearch(items, "").map((i) => i.title)).toEqual(["Sopa da avó", "Caril de grão", "Frango assado"]);
	});

	it("is 1 for a search of only ing: terms", () => {
		expect(searchRank(frango, parseSearch("ing:frango"))).toBe(1);
	});

	it("is 0 only when the title has every plain term", () => {
		expect(searchRank(frango, parseSearch("frango ing:alho"))).toBe(0);
		expect(searchRank(frango, parseSearch("frango batatas"))).toBe(1);
	});
});

describe("the gallery filter", () => {
	it("finds recipes by ingredient", () => {
		const found = filterGalleryItems([sopa, caril, frango], { ...DEFAULT_GALLERY_STATE, search: "grão" }, { myAllergens: [] });
		expect(found.map((i) => i.title)).toEqual(["Sopa da avó", "Caril de grão"]);
	});

	it("gives an item without ingredients an empty list", () => {
		const bare = buildGalleryItem({ path: "x.md", title: "x", tags: [], frontmatter: {}, modified: 0 }, SETTINGS);
		expect(bare.ingredients).toEqual([]);
	});
});
