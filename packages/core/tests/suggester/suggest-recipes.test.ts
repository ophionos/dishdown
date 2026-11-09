import { describe, it, expect } from "vitest";
import { suggestRecipes, resolveActiveMode } from "../../src/suggester/suggest-recipes";
import { BUILTIN_MODES, BUILTIN_MODE_IDS } from "../../src/suggester/built-in-strategies";
import { discoverFieldTypes } from "../../src/discovery/field-discovery";
import type { SuggesterMode } from "../../src/suggester/strategy-types";

function builtin(id: string): SuggesterMode {
	return BUILTIN_MODES.find((m) => m.id === id)!;
}

const recipes = [
	{ name: "new", fm: {} as Record<string, unknown>, tags: ["Food", "Vegan"] },
	{ name: "fav-old", fm: { favorite: true, lastMade: "2026-01-10", cookedCount: 9 }, tags: ["Food", "Meat"] },
	{ name: "recent", fm: { lastMade: "2026-11-08", cookedCount: 2 }, tags: ["Food", "Meat"] },
	{ name: "old", fm: { lastMade: "2025-06-01", cookedCount: 1 }, tags: ["Food", "Fish"] },
];
const candidates = recipes.map((r) => ({ item: r.name, meta: { frontmatter: r.fm, tags: r.tags } }));
const types = discoverFieldTypes(recipes.map((r) => r.fm));
const fixed = () => 0.5;

function names(mode: SuggesterMode, n = 10): string[] {
	return suggestRecipes(candidates, mode, types, n, { random: fixed }).map((r) => r.item);
}

describe("discoverFieldTypes", () => {
	it("infers types from all observed values, array elements included", () => {
		const t = discoverFieldTypes([
			{ a: 1, d: "2026-01-01", b: true, s: "x", list: ["nuts", "dairy"] },
			{ a: 2, d: "2026-02-01", nothing: null },
		]);
		expect(t).toEqual({ a: "number", d: "date", b: "boolean", s: "string", list: "string" });
	});
});

describe("suggestRecipes with the built-in modes", () => {
	it("Find new puts the never-made recipe first", () => {
		expect(names(builtin(BUILTIN_MODE_IDS.findNew))[0]).toBe("new");
	});

	it("Rediscover puts the recipe made longest ago first and the recent one last", () => {
		const order = names(builtin(BUILTIN_MODE_IDS.rediscover));
		expect(order.indexOf("old")).toBeLessThan(order.indexOf("recent"));
		expect(order.at(-1)).toBe("recent");
	});

	it("Go-to puts the favorite first", () => {
		expect(names(builtin(BUILTIN_MODE_IDS.goTo))[0]).toBe("fav-old");
	});
});

describe("suggestRecipes", () => {
	const fishOnly: SuggesterMode = {
		id: "x",
		name: "Fish",
		isBuiltin: false,
		isDefault: false,
		filters: [{ field: "#Fish", operator: "has", value: null }],
		rules: [],
	};

	it("applies the mode's filters before scoring", () => {
		expect(names(fishOnly)).toEqual(["old"]);
	});

	it("returns at most maxResults", () => {
		expect(names(builtin(BUILTIN_MODE_IDS.findNew), 2)).toHaveLength(2);
		expect(names(builtin(BUILTIN_MODE_IDS.findNew), 0)).toEqual([]);
	});

	it("breaks equal scores with the random source", () => {
		const noRules: SuggesterMode = { ...fishOnly, filters: [] };
		let i = 0;
		const seq = [0.1, 0.9, 0.5, 0.3];
		const out = suggestRecipes(candidates, noRules, types, 4, { random: () => seq[i++]! }).map((r) => r.item);
		expect(out).toEqual(["fav-old", "recent", "old", "new"]);
	});
});

describe("resolveActiveMode", () => {
	it("prefers the default mode, then the last used, then the first", () => {
		expect(resolveActiveMode(BUILTIN_MODES)?.id).toBe(BUILTIN_MODE_IDS.findNew);
		const noDefault = BUILTIN_MODES.map((m) => ({ ...m, isDefault: false }));
		expect(resolveActiveMode(noDefault, BUILTIN_MODE_IDS.goTo)?.id).toBe(BUILTIN_MODE_IDS.goTo);
		expect(resolveActiveMode(noDefault, "gone")?.id).toBe(noDefault[0]!.id);
		expect(resolveActiveMode([])).toBeNull();
	});
});
