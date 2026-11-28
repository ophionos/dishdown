// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import { describe, it, expect } from "vitest";
import { readRecipeMeta, formatLocalISO, formatMinutes, matchingAllergens } from "../../src/parser/recipe-meta-read";
import { DEFAULT_SETTINGS as DEFAULTS_WITHOUT_LOCALE } from "../../src/settings/settings-defaults";
import { BASE_LOCALE_ID } from "../../src/parser/locales";
import { parseFrontmatter } from "../../src/frontmatter";

// Dishdown: DEFAULT_SETTINGS has no recipeLocale, so a caller must choose one.
const DEFAULT_SETTINGS = { ...DEFAULTS_WITHOUT_LOCALE, recipeLocale: BASE_LOCALE_ID };

// Dishdown: the reader takes the frontmatter object itself instead of
// Obsidian's CachedMetadata, so the helper now just hands it through.
function cacheWith(frontmatter: Record<string, unknown>): Record<string, unknown> {
	return frontmatter;
}

describe("formatLocalISO", () => {
	it("formats a date as YYYY-MM-DD, zero-padded", () => {
		expect(formatLocalISO(new Date(2024, 0, 5))).toBe("2024-01-05");
	});
});

describe("formatMinutes", () => {
	it("formats under an hour as '<n>m'", () => {
		expect(formatMinutes(45)).toBe("45m");
	});

	it("formats an exact hour as '<h>h'", () => {
		expect(formatMinutes(60)).toBe("1h");
	});

	it("formats hours and minutes together", () => {
		expect(formatMinutes(90)).toBe("1h 30m");
	});
});

describe("matchingAllergens", () => {
	it("returns allergens present in both lists, case-insensitively", () => {
		expect(matchingAllergens(["Peanuts", "Dairy"], ["peanuts"])).toEqual(["Peanuts"]);
	});

	it("returns an empty array when either list is empty", () => {
		expect(matchingAllergens([], ["peanuts"])).toEqual([]);
		expect(matchingAllergens(["peanuts"], [])).toEqual([]);
	});

	it("returns an empty array when there is no overlap", () => {
		expect(matchingAllergens(["dairy"], ["peanuts"])).toEqual([]);
	});
});

describe("readRecipeMeta", () => {
	it("reads diet as a normalized tag array", () => {
		const cache = cacheWith({ diet: "Vegan, Gluten-Free" });
		expect(readRecipeMeta(cache, DEFAULT_SETTINGS).diet).toEqual(["vegan", "gluten-free"]);
	});

	it("derives total time from prep + cook when total is absent", () => {
		const cache = cacheWith({ prepTime: 10, cookTime: 20 });
		expect(readRecipeMeta(cache, DEFAULT_SETTINGS).times).toEqual({ prep: 10, cook: 20, total: 30 });
	});

	// Dishdown (#3): a hand-written note can hold duration text; it used to read "1h30" as 1.
	it.each([
		["1h30", 90],
		["1h", 60],
		["1 h 30", 90],
		["1h30m", 90],
		["90 min", 90],
		["45 minutes", 45],
		["1 hora e 30 minutos", 90],
		["2 horas", 120],
		["45", 45],
		[" 45 ", 45],
	])("reads the duration text %j as %i minutes", (text, minutes) => {
		expect(readRecipeMeta(cacheWith({ totalTime: text }), DEFAULT_SETTINGS).times.total).toBe(minutes);
		expect(readRecipeMeta(cacheWith({ prepTime: text }), DEFAULT_SETTINGS).times.prep).toBe(minutes);
		expect(readRecipeMeta(cacheWith({ cookTime: text }), DEFAULT_SETTINGS).times.cook).toBe(minutes);
	});

	it("keeps a number as it is, and an empty or zero text as no time", () => {
		expect(readRecipeMeta(cacheWith({ totalTime: 50 }), DEFAULT_SETTINGS).times.total).toBe(50);
		expect(readRecipeMeta(cacheWith({ totalTime: "" }), DEFAULT_SETTINGS).times.total).toBeNull();
		expect(readRecipeMeta(cacheWith({ totalTime: "0" }), DEFAULT_SETTINGS).times.total).toBeNull();
		expect(readRecipeMeta(cacheWith({ totalTime: null }), DEFAULT_SETTINGS).times.total).toBeNull();
	});

	it("reads a number in text without a unit as minutes, as before", () => {
		expect(readRecipeMeta(cacheWith({ totalTime: "cerca de 40" }), DEFAULT_SETTINGS).times.total).toBe(40);
	});

	it("reads duration text from a CRLF note's frontmatter", () => {
		const { data } = parseFrontmatter("---\r\ntotalTime: 1h30\r\nprepTime: 20 min\r\n---\r\nBody\r\n");
		expect(readRecipeMeta(data, DEFAULT_SETTINGS).times).toEqual({ prep: 20, cook: null, total: 90 });
	});

	it("adds duration texts for a missing total", () => {
		const cache = cacheWith({ prepTime: "15 min", cookTime: "1h15" });
		expect(readRecipeMeta(cache, DEFAULT_SETTINGS).times).toEqual({ prep: 15, cook: 75, total: 90 });
	});

	it("uses an explicit total time over the derived sum", () => {
		const cache = cacheWith({ prepTime: 10, cookTime: 20, totalTime: 45 });
		expect(readRecipeMeta(cache, DEFAULT_SETTINGS).times.total).toBe(45);
	});

	it("reads favorite and cookedCount with sensible defaults", () => {
		expect(readRecipeMeta(cacheWith({}), DEFAULT_SETTINGS)).toMatchObject({ favorite: false, cookedCount: 0 });
		const cache = cacheWith({ favorite: true, cookedCount: 3 });
		expect(readRecipeMeta(cache, DEFAULT_SETTINGS)).toMatchObject({ favorite: true, cookedCount: 3 });
	});

	it("floors and clamps a fractional or negative cookedCount to a non-negative integer", () => {
		expect(readRecipeMeta(cacheWith({ cookedCount: 3.7 }), DEFAULT_SETTINGS).cookedCount).toBe(3);
		expect(readRecipeMeta(cacheWith({ cookedCount: -2 }), DEFAULT_SETTINGS).cookedCount).toBe(0);
	});

	it("reads lastMade as a trimmed string, from the configured property", () => {
		const settings = { ...DEFAULT_SETTINGS, lastMadeProperty: "lastMade" };
		const cache = cacheWith({ lastMade: "  2024-01-01  " });
		expect(readRecipeMeta(cache, settings).lastMade).toBe("2024-01-01");
	});

	it("returns null for a missing or empty lastMade", () => {
		const settings = { ...DEFAULT_SETTINGS, lastMadeProperty: "lastMade" };
		expect(readRecipeMeta(cacheWith({}), settings).lastMade).toBeNull();
		expect(readRecipeMeta(cacheWith({ lastMade: "  " }), settings).lastMade).toBeNull();
	});

	it("handles a null frontmatter with all-default values", () => {
		const meta = readRecipeMeta(null, DEFAULT_SETTINGS);
		expect(meta.diet).toEqual([]);
		expect(meta.favorite).toBe(false);
		expect(meta.cookedCount).toBe(0);
	});
});
