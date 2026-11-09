// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import { describe, it, expect } from "vitest";
import { findHeadingIndex } from "../../src/parser/recipe-heading-search";

describe("findHeadingIndex", () => {
	it("finds a heading by exact name and reports its level", () => {
		const lines = ["Intro", "## Ingredients", "- flour"];
		expect(findHeadingIndex(lines, "Ingredients")).toEqual({ index: 1, level: 2 });
	});

	it("matches case-insensitively and trims whitespace", () => {
		const lines = ["## ingredients "];
		expect(findHeadingIndex(lines, "  Ingredients  ")).toEqual({ index: 0, level: 2 });
	});

	it("ignores trailing hashes (closed ATX headings)", () => {
		const lines = ["## Ingredients ##"];
		expect(findHeadingIndex(lines, "Ingredients")).toEqual({ index: 0, level: 2 });
	});

	it("returns index -1 and level 0 when not found", () => {
		expect(findHeadingIndex(["no headings here"], "Ingredients")).toEqual({ index: -1, level: 0 });
	});

	it("does not match a heading name occurring as plain text", () => {
		expect(findHeadingIndex(["Ingredients"], "Ingredients")).toEqual({ index: -1, level: 0 });
	});
});

// Dishdown: CRLF case (CLAUDE.md trap). A CRLF note split on "\n" leaves a
// trailing "\r" on every line, and `$` without /m does not match before it.
describe("findHeadingIndex on CRLF lines", () => {
	it("finds a heading whose line still ends in CR", () => {
		const lines = "Intro\r\n## Ingredients\r\n- flour\r\n".split("\n");
		expect(findHeadingIndex(lines, "Ingredients")).toEqual({ index: 1, level: 2 });
	});

	it("finds a closed ATX heading whose line ends in CR", () => {
		expect(findHeadingIndex(["## Ingredients ##\r"], "Ingredients")).toEqual({ index: 0, level: 2 });
	});
});
