// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import { describe, it, expect } from "vitest";
import { parseUnitMappings } from "../../src/parser/unit-aliases";
import { parseIngredientLine } from "../../src/parser/ingredient-parse";

describe("parseUnitMappings", () => {
	it("reads upstream's alias, alias -> unit lines", () => {
		expect(parseUnitMappings("saqueta, saquetas -> saqueta\nc. sopa -> tbsp")).toEqual({
			saqueta: "saqueta",
			saquetas: "saqueta",
			"c. sopa": "tbsp",
		});
	});

	it("keeps an empty unit, which consumes the alias without contributing a unit", () => {
		expect(parseUnitMappings("pitada ->")).toEqual({ pitada: "" });
	});

	it("ignores lines without an arrow", () => {
		expect(parseUnitMappings("saqueta\n -> tbsp")).toEqual({});
	});

	it("wins over the recipe language's own table", () => {
		const parsed = parseIngredientLine("- 2 colheres de sopa azeite", {
			locale: "pt-PT",
			customSynonyms: "colher de sopa, colheres de sopa -> tbsp",
		});
		expect(parsed).toMatchObject({ quantity: 2, unit: "tbsp", name: "azeite" });
	});
});

// Dishdown: the plugin's describe("migrateUnitAliases") (3 tests) is not
// ported. It tested src/lifecycle, which converts the fork's old `unitAliases`
// setting in an Obsidian data.json. Dishdown never had that setting.

// Dishdown: CRLF case (CLAUDE.md trap). A mapping list saved with CRLF endings
// must not leave "\r" on a canonical unit.
describe("parseUnitMappings on CRLF text", () => {
	it("reads the same mappings as the LF text", () => {
		expect(parseUnitMappings("saqueta, saquetas -> saqueta\r\nc. sopa -> tbsp\r\n")).toEqual({
			saqueta: "saqueta",
			saquetas: "saqueta",
			"c. sopa": "tbsp",
		});
	});
});
