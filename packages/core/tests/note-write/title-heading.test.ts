import { describe, expect, it } from "vitest";
import { renameTitleHeading } from "../../src/note-write/title-heading";

const FM = "---\ntags:\n  - Vegan\n---\n";

describe("renameTitleHeading", () => {
	it("rewrites the # heading that matches the old title, and nothing else", () => {
		const text = `${FM}# Sopa de legumes\n\nUma sopa.\n\n---\n\n- *1* cenoura\n`;
		expect(renameTitleHeading(text, "Sopa de legumes", "Sopa da avó")).toBe(
			`${FM}# Sopa da avó\n\nUma sopa.\n\n---\n\n- *1* cenoura\n`,
		);
	});

	it("keeps CRLF line endings", () => {
		const text = `${FM}# Sopa de legumes\n\nUma sopa.\n`.replace(/\n/g, "\r\n");
		expect(renameTitleHeading(text, "Sopa de legumes", "Sopa da avó")).toBe(
			`${FM}# Sopa da avó\n\nUma sopa.\n`.replace(/\n/g, "\r\n"),
		);
	});

	it("matches without regard to case, as the page does", () => {
		const text = `${FM}# SOPA DE LEGUMES\n`;
		expect(renameTitleHeading(text, "Sopa de legumes", "Sopa De Legumes")).toBe(`${FM}# Sopa De Legumes\n`);
	});

	it("keeps the closing hashes and the spacing of the heading", () => {
		expect(renameTitleHeading("#  Sopa de legumes ##\n", "Sopa de legumes", "Caldo")).toBe("#  Caldo ##\n");
	});

	it("leaves a heading that does not match the old title", () => {
		const text = `${FM}# A minha sopa\n\nTexto.\n`;
		expect(renameTitleHeading(text, "Sopa de legumes", "Caldo")).toBe(text);
	});

	it("leaves a matching heading of a deeper level, which the page does not hide", () => {
		const text = `${FM}## Sopa de legumes\n`;
		expect(renameTitleHeading(text, "Sopa de legumes", "Caldo")).toBe(text);
	});

	it("does nothing when the first matching heading is deeper, as the page does", () => {
		const text = `${FM}## Sopa de legumes\n\n# Sopa de legumes\n`;
		expect(renameTitleHeading(text, "Sopa de legumes", "Caldo")).toBe(text);
	});

	it("never touches the frontmatter, even a YAML comment that looks like the heading", () => {
		const text = "---\n# Sopa de legumes\ntags: []\n---\n# Sopa de legumes\n";
		expect(renameTitleHeading(text, "Sopa de legumes", "Caldo")).toBe("---\n# Sopa de legumes\ntags: []\n---\n# Caldo\n");
	});

	it("does not rewrite a heading inside a code block", () => {
		const text = `${FM}\`\`\`\n# Sopa de legumes\n\`\`\`\n`;
		expect(renameTitleHeading(text, "Sopa de legumes", "Caldo")).toBe(text);
	});

	it("does not rewrite a fenced heading inside a CRLF note", () => {
		const text = `${FM}\`\`\`\n# Sopa de legumes\n\`\`\`\n`.replace(/\n/g, "\r\n");
		expect(renameTitleHeading(text, "Sopa de legumes", "Caldo")).toBe(text);
	});

	it("works on a note without frontmatter", () => {
		expect(renameTitleHeading("# Sopa de legumes\r\nTexto\r\n", "Sopa de legumes", "Caldo")).toBe("# Caldo\r\nTexto\r\n");
	});
});
