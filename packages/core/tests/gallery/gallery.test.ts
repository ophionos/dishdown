// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
// The fieldFilters cases come from the plugin's tests/ui/gallery-view/gallery-filters.test.ts;
// the sort, facet and buildGalleryItem cases are Dishdown's.
import { describe, it, expect } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/settings/settings-defaults";
import type { RecipeBoxSettings } from "../../src/settings/settings-types";
import { DEFAULT_GALLERY_STATE, type GalleryFilterState, type GalleryItem } from "../../src/gallery/gallery-types";
import { buildGalleryItem, parseCreatedValue } from "../../src/gallery/gallery-item";
import { sortGalleryItems } from "../../src/gallery/gallery-sort";
import {
	distinctFolders,
	distinctTags,
	filterGalleryItems,
	matchesGalleryFilters,
} from "../../src/gallery/gallery-filters";
import { parseFrontmatter, frontmatterTags } from "../../src/frontmatter";

const SETTINGS: RecipeBoxSettings = { ...DEFAULT_SETTINGS, recipeLocale: "pt-PT" };
const NO_ALLERGENS = { myAllergens: [] as string[] };

function item(path: string, frontmatter: Record<string, unknown> = {}, modified = 0): GalleryItem {
	const title = path.split("/").pop()!.replace(/\.md$/, "");
	return buildGalleryItem({ path, title, tags: frontmatterTags(frontmatter), frontmatter, modified }, SETTINGS);
}

const baseState: GalleryFilterState = { ...DEFAULT_GALLERY_STATE };

describe("matchesGalleryFilters — fieldFilters", () => {
	it("matches when fieldFilters is empty", () => {
		expect(matchesGalleryFilters(item("Recipes/test.md"), { ...baseState, fieldFilters: [] }, NO_ALLERGENS)).toBe(true);
	});

	it("passes and fails a single property filter", () => {
		const state: GalleryFilterState = {
			...baseState,
			fieldFilters: [{ field: "season", operator: "eq", value: "summer" }],
		};
		expect(matchesGalleryFilters(item("a.md", { season: "summer" }), state, NO_ALLERGENS)).toBe(true);
		expect(matchesGalleryFilters(item("a.md", { season: "winter" }), state, NO_ALLERGENS)).toBe(false);
	});

	it("matches an array-valued property against any of its elements ('one-of')", () => {
		const state: GalleryFilterState = {
			...baseState,
			fieldFilters: [{ field: "cuisine", operator: "one-of", value: ["italian", "french"] }],
		};
		expect(matchesGalleryFilters(item("a.md", { cuisine: ["italian", "greek"] }), state, NO_ALLERGENS)).toBe(true);
		expect(matchesGalleryFilters(item("a.md", { cuisine: ["greek"] }), state, NO_ALLERGENS)).toBe(false);
	});

	it("ANDs a property filter with the fixed facets (favoriteOnly)", () => {
		const state: GalleryFilterState = {
			...baseState,
			favoriteOnly: true,
			fieldFilters: [{ field: "season", operator: "eq", value: "summer" }],
		};
		expect(matchesGalleryFilters(item("a.md", { season: "summer", favorite: true }), state, NO_ALLERGENS)).toBe(true);
		expect(matchesGalleryFilters(item("a.md", { season: "summer", favorite: false }), state, NO_ALLERGENS)).toBe(false);
	});
});

describe("matchesGalleryFilters — fixed facets", () => {
	it("searches the title without case or accents", () => {
		const bras = item("Bacalhau à Brás.md");
		expect(matchesGalleryFilters(bras, { ...baseState, search: "bras" }, NO_ALLERGENS)).toBe(true);
		expect(matchesGalleryFilters(bras, { ...baseState, search: "BRÁS" }, NO_ALLERGENS)).toBe(true);
		expect(matchesGalleryFilters(bras, { ...baseState, search: "frango" }, NO_ALLERGENS)).toBe(false);
	});

	it("matches a folder recursively", () => {
		const nested = item("Sobremesas/Bolos/Bolo de laranja.md");
		expect(nested.folder).toBe("Sobremesas/Bolos");
		expect(matchesGalleryFilters(nested, { ...baseState, folder: "Sobremesas" }, NO_ALLERGENS)).toBe(true);
		expect(matchesGalleryFilters(nested, { ...baseState, folder: "Sobre" }, NO_ALLERGENS)).toBe(false);
	});

	it("matches a hash-prefixed frontmatter tag by its bare name", () => {
		const tagged = item("a.md", { tags: ["#Food", "Fish"] });
		expect(matchesGalleryFilters(tagged, { ...baseState, tag: "Food" }, NO_ALLERGENS)).toBe(true);
	});

	it("excludes the household's allergens, the minimum rating and cooked recipes", () => {
		const nuts = item("a.md", { allergens: ["Nuts"], rating: 4, cookedCount: 2 });
		expect(matchesGalleryFilters(nuts, { ...baseState, excludeAllergens: true }, { myAllergens: ["nuts"] })).toBe(false);
		expect(matchesGalleryFilters(nuts, { ...baseState, minRating: 5 }, NO_ALLERGENS)).toBe(false);
		expect(matchesGalleryFilters(nuts, { ...baseState, minRating: 4 }, NO_ALLERGENS)).toBe(true);
		expect(matchesGalleryFilters(nuts, { ...baseState, neverCooked: true }, NO_ALLERGENS)).toBe(false);
	});

	it("filterGalleryItems keeps the input order", () => {
		const items = [item("b.md", { favorite: true }), item("a.md"), item("c.md", { favorite: true })];
		const result = filterGalleryItems(items, { ...baseState, favoriteOnly: true }, NO_ALLERGENS);
		expect(result.map((i) => i.title)).toEqual(["b", "c"]);
	});
});

describe("sortGalleryItems", () => {
	const items = [
		item("Caril.md", { rating: 3, cookedCount: 1, lastMade: "2026-10-01", created: "2026-01-05 10:00" }, 300),
		item("Arroz.md", { rating: 5, created: "2026-03-01" }, 100),
		item("Bifanas.md", { rating: 3, cookedCount: 4, lastMade: "2026-11-01" }, 200),
	];
	const opts = { cookHistoryEnabled: true };
	const titles = (list: GalleryItem[]) => list.map((i) => i.title);

	it("sorts by title in both directions without changing the input", () => {
		expect(titles(sortGalleryItems(items, "title", "asc", opts))).toEqual(["Arroz", "Bifanas", "Caril"]);
		expect(titles(sortGalleryItems(items, "title", "desc", opts))).toEqual(["Caril", "Bifanas", "Arroz"]);
		expect(titles(items)).toEqual(["Caril", "Arroz", "Bifanas"]);
	});

	it("sorts by rating with the title as the tie-break", () => {
		expect(titles(sortGalleryItems(items, "rating", "desc", opts))).toEqual(["Arroz", "Bifanas", "Caril"]);
	});

	it("puts never-cooked recipes last in both directions", () => {
		expect(titles(sortGalleryItems(items, "last-cooked", "desc", opts))).toEqual(["Bifanas", "Caril", "Arroz"]);
		expect(titles(sortGalleryItems(items, "last-cooked", "asc", opts))).toEqual(["Caril", "Bifanas", "Arroz"]);
	});

	it("uses frontmatter created for date-added, else the modification time", () => {
		// Bifanas has no created value, so its mtime (200 ms after the epoch) is oldest.
		expect(titles(sortGalleryItems(items, "date-added", "asc", opts))).toEqual(["Bifanas", "Caril", "Arroz"]);
		expect(titles(sortGalleryItems(items, "date-modified", "asc", opts))).toEqual(["Arroz", "Bifanas", "Caril"]);
	});

	it("falls back from last-cooked to date-added without cook history", () => {
		expect(sortGalleryItems(items, "last-cooked", "asc", { cookHistoryEnabled: false })).toEqual(
			sortGalleryItems(items, "date-added", "asc", opts),
		);
	});

	it("sorts by times cooked", () => {
		expect(titles(sortGalleryItems(items, "times-cooked", "desc", opts))).toEqual(["Bifanas", "Caril", "Arroz"]);
	});
});

describe("buildGalleryItem", () => {
	it("reads the same item from a CRLF note as from its LF twin", () => {
		const lf = '---\ntags:\n  - "#Food"\n  - Fish\nrating: 4\ncreated: 2026-08-09 23:30\ntotalTime: 35\n---\n# X\n';
		const crlf = lf.replace(/\n/g, "\r\n");
		const build = (text: string) => {
			const fm = parseFrontmatter(text).data;
			return buildGalleryItem({ path: "Peixe/X.md", title: "X", tags: frontmatterTags(fm), frontmatter: fm, modified: 1 }, SETTINGS);
		};
		expect(build(crlf)).toEqual(build(lf));
		const built = build(crlf);
		expect(built.tags).toEqual(["Food", "Fish"]);
		expect(built.rating).toBe(4);
		expect(built.meta.times.total).toBe(35);
		expect(built.created).toBe(new Date(2026, 7, 9, 23, 30).getTime());
	});

	it("parses created dates and rejects junk", () => {
		expect(parseCreatedValue("2026-08-09")).toBe(new Date(2026, 7, 9).getTime());
		expect(parseCreatedValue("yesterday")).toBeNull();
		expect(parseCreatedValue(42)).toBeNull();
	});

	it("lists distinct folders and tags", () => {
		const items = [item("A/x.md", { tags: ["Food", "Meat"] }), item("y.md", { tags: ["Food"] }), item("A/B/z.md")];
		expect(distinctFolders(items)).toEqual(["A", "A/B"]);
		expect(distinctTags(items)).toEqual(["Food", "Meat"]);
	});
});
