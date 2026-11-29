/**
 * Tags in the edit form (#45): `FieldEdits.tags` is the whole new list. The
 * write goes through fieldEditKeyChanges + setFrontmatterKeys like every other
 * field, so only the `tags` (and `tag`) lines change.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/settings/settings-defaults";
import { fieldEditKeyChanges, normaliseTag } from "../../src/recipe-edit/apply-frontmatter-edits";
import { loadRecipeForEdit } from "../../src/recipe-edit/load-recipe-for-edit";
import { setFrontmatterKeys } from "../../src/note-write/frontmatter-write";
import { parseFrontmatter } from "../../src/frontmatter";

const s = { ...DEFAULT_SETTINGS, recipeLocale: "pt-PT" };

function writeTags(raw: string, tags: string[]): string {
	const fm = parseFrontmatter(raw.replace(/\r\n/g, "\n")).data;
	const changes = fieldEditKeyChanges(fm, s, { tags });
	return Object.keys(changes).length === 0 ? raw : setFrontmatterKeys(raw, changes);
}

describe("normaliseTag", () => {
	it("drops leading # and spaces around the tag", () => {
		expect(normaliseTag("  #Sopa ")).toBe("Sopa");
		expect(normaliseTag("##Sopa")).toBe("Sopa");
	});

	it("gives null for an empty tag or one with a space or a comma", () => {
		expect(normaliseTag("#")).toBeNull();
		expect(normaliseTag("   ")).toBeNull();
		expect(normaliseTag("sopa fria")).toBeNull();
		expect(normaliseTag("a,b")).toBeNull();
	});

	it("keeps nested tags and non-ASCII letters", () => {
		expect(normaliseTag("cozinha/portuguesa")).toBe("cozinha/portuguesa");
		expect(normaliseTag("Peixe-espada")).toBe("Peixe-espada");
		expect(normaliseTag("Sobremesa_rápida")).toBe("Sobremesa_rápida");
	});
});

describe("tag edits", () => {
	const NOTE = "---\ntags:\n  - Food\n  - Fish\nservings: \"2\"\n---\n# Salada\n";

	it("adds a tag as a block list item and leaves the other keys alone", () => {
		expect(writeTags(NOTE, ["Food", "Fish", "Verão"])).toBe(
			"---\ntags:\n  - Food\n  - Fish\n  - Verão\nservings: \"2\"\n---\n# Salada\n",
		);
	});

	it("removes a tag", () => {
		expect(writeTags(NOTE, ["Fish"])).toBe("---\ntags:\n  - Fish\nservings: \"2\"\n---\n# Salada\n");
	});

	it("removes the tags key when no tag is left", () => {
		expect(writeTags(NOTE, [])).toBe("---\nservings: \"2\"\n---\n# Salada\n");
	});

	it("gives no change for the same tags", () => {
		expect(fieldEditKeyChanges(parseFrontmatter(NOTE).data, s, { tags: ["Food", "Fish"] })).toEqual({});
	});

	it("keeps the spelling of a tag that was there (#Food stays quoted with #)", () => {
		const raw = '---\ntags:\n  - "#Food"\n  - Fish\n---\n# T\n';
		expect(writeTags(raw, ["Food", "Fish", "Sopa"])).toBe('---\ntags:\n  - "#Food"\n  - Fish\n  - Sopa\n---\n# T\n');
	});

	it("gives no change when only the # differs", () => {
		const raw = '---\ntags:\n  - "#Food"\n---\n# T\n';
		expect(fieldEditKeyChanges(parseFrontmatter(raw).data, s, { tags: ["Food"] })).toEqual({});
	});

	it("writes new tags without #, and drops empty and repeated ones (case does not count, as in Obsidian)", () => {
		const raw = "---\ntags:\n  - Food\n---\n# T\n";
		expect(writeTags(raw, ["Food", "#Sopa", "sopa", "Sopa", "  ", "food"])).toBe("---\ntags:\n  - Food\n  - Sopa\n---\n# T\n");
	});

	it("turns a tags string into a list", () => {
		const raw = "---\ntags: Food, Fish\n---\n# T\n";
		expect(writeTags(raw, ["Food", "Fish", "Sopa"])).toBe("---\ntags:\n  - Food\n  - Fish\n  - Sopa\n---\n# T\n");
	});

	it("merges a tag key into tags", () => {
		const raw = "---\ntag: Fish\nservings: 2\n---\n# T\n";
		expect(writeTags(raw, ["Fish", "Sopa"])).toBe("---\nservings: 2\ntags:\n  - Fish\n  - Sopa\n---\n# T\n");
	});

	it("adds a frontmatter block to a note without one", () => {
		expect(writeTags("# T\n\nText\n", ["Sopa"])).toBe("---\ntags:\n  - Sopa\n---\n# T\n\nText\n");
	});

	it("keeps CRLF line endings", () => {
		const raw = "---\r\ntags:\r\n  - Food\r\ncreated: 2026-08-02 13:00\r\n---\r\n# T\r\n";
		expect(writeTags(raw, ["Food", "Fish"])).toBe("---\r\ntags:\r\n  - Food\r\n  - Fish\r\ncreated: 2026-08-02 13:00\r\n---\r\n# T\r\n");
	});
});

describe("loadRecipeForEdit tags", () => {
	it("reads tags and tag without #", () => {
		const raw = '---\ntags:\n  - "#Food"\n  - Fish\ntag: Sopa\n---\n# T\n';
		expect(loadRecipeForEdit(raw, parseFrontmatter(raw).data, s).tags).toEqual(["Food", "Fish", "Sopa"]);
	});

	it("gives an empty list for a note without tags", () => {
		expect(loadRecipeForEdit("# T\n", {}, s).tags).toEqual([]);
	});
});
