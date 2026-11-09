// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import { describe, it, expect } from "vitest";
import { stripFrontmatter } from "../../src/parser/recipe-frontmatter-strip";

describe("stripFrontmatter", () => {
	it("removes a YAML frontmatter block", () => {
		const contents = "---\ntitle: Test\n---\n\n# Body\n";
		expect(stripFrontmatter(contents)).toBe("\n# Body\n");
	});

	it("returns content unchanged when it doesn't start with ---", () => {
		expect(stripFrontmatter("# Body\n")).toBe("# Body\n");
	});

	it("returns content unchanged when there is no closing delimiter", () => {
		const contents = "---\ntitle: Test\n# Body\n";
		expect(stripFrontmatter(contents)).toBe(contents);
	});

	it("handles a frontmatter block with no trailing content", () => {
		expect(stripFrontmatter("---\ntitle: Test\n---")).toBe("");
	});
});

// Dishdown: CRLF cases (CLAUDE.md trap). 26 of the 67 corpus recipes are CRLF.
describe("stripFrontmatter on CRLF text", () => {
	it("removes the block and the closing line's whole CRLF ending", () => {
		const contents = "---\r\ntitle: Test\r\n---\r\n\r\n# Body\r\n";
		expect(stripFrontmatter(contents)).toBe("\r\n# Body\r\n");
	});

	it("keeps a CRLF note without a closing delimiter unchanged", () => {
		const contents = "---\r\ntitle: Test\r\n# Body\r\n";
		expect(stripFrontmatter(contents)).toBe(contents);
	});
});
