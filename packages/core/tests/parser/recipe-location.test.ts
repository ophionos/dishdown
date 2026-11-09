// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import { describe, it, expect } from "vitest";
import { fileInRecipeFolders, isRecipeSelected } from "../../src/parser/recipe-location";

// Dishdown: the functions take a path string and a frontmatter object instead
// of Obsidian's TFile and CachedMetadata.
function file(path: string): string {
	return path;
}

describe("fileInRecipeFolders", () => {
	it("matches everything when no folders are configured", () => {
		expect(fileInRecipeFolders(file("Anywhere/Note.md"), [])).toBe(true);
	});

	it("matches a file directly under a configured folder", () => {
		expect(fileInRecipeFolders(file("Recipes/Pasta.md"), ["Recipes"])).toBe(true);
	});

	it("matches a file nested deeper under a configured folder", () => {
		expect(fileInRecipeFolders(file("Recipes/Italian/Pasta.md"), ["Recipes"])).toBe(true);
	});

	it("tolerates a trailing slash on the configured folder", () => {
		expect(fileInRecipeFolders(file("Recipes/Pasta.md"), ["Recipes/"])).toBe(true);
	});

	it("does not match a sibling folder with a shared prefix", () => {
		expect(fileInRecipeFolders(file("RecipesArchive/Pasta.md"), ["Recipes"])).toBe(false);
	});

	it("does not match a file outside all configured folders", () => {
		expect(fileInRecipeFolders(file("Notes/Pasta.md"), ["Recipes"])).toBe(false);
	});
});

describe("isRecipeSelected", () => {
	it("reads a true boolean frontmatter value", () => {
		const frontmatter = { selected: true };
		expect(isRecipeSelected(frontmatter, "selected")).toBe(true);
	});

	it("loosely coerces string/number truthy values", () => {
		expect(isRecipeSelected({ selected: "yes" }, "selected")).toBe(true);
		expect(isRecipeSelected({ selected: 1 }, "selected")).toBe(true);
	});

	it("returns false when the property is absent or the frontmatter is null", () => {
		expect(isRecipeSelected({}, "selected")).toBe(false);
		expect(isRecipeSelected(null, "selected")).toBe(false);
	});
});
