// Dishdown (#33): the household's pantry.md, matched against the shopping list.
import { densityOf } from "../../src/units/densities";
import { describe, it, expect } from "vitest";
import {
	appendPantryLine,
	applyPantry,
	parsePantry,
	PantryWriteError,
	removePantryLine,
	removePantryLineByText,
	findPantryLine,
	type PantryLine,
} from "../../src/grocery/pantry";
import type { GroceryItem } from "../../src/types";
import { ingredientKey } from "../../src/parser/ingredient-clean";
import type { IngredientParserOptions } from "../../src/parser/ingredient-parse";

const PT: IngredientParserOptions = { locale: "pt-PT" };

const NOTE = [
	"# Despensa",
	"",
	"## Armário",
	"- Azeite",
	"- Sal",
	"- *1 kg* arroz",
	"",
	"## Congelador",
	"- *500 g* ervilhas",
	"",
	"Notas soltas, não são itens.",
	"",
].join("\n");

function item(name: string, unit: string, quantity: number | null): GroceryItem {
	return { key: ingredientKey(name, unit), name, unit, quantity, category: "", sources: [], checked: false, checkedBy: null };
}

describe("parsePantry", () => {
	it("reads the list items with the locale, keeping their line index and text", () => {
		const lines = parsePantry(NOTE, PT);
		expect(lines.map((l) => [l.index, l.text, l.parsed.name, l.parsed.quantity, l.parsed.unit])).toEqual([
			[3, "- Azeite", "azeite", null, ""],
			[4, "- Sal", "sal", null, ""],
			[5, "- *1 kg* arroz", "arroz", 1, "kg"],
			[8, "- *500 g* ervilhas", "ervilhas", 500, "g"],
		]);
	});

	it("reads a CRLF note and keeps the CR out of the text", () => {
		const lines = parsePantry(NOTE.replace(/\n/g, "\r\n"), PT);
		expect(lines.map((l) => [l.index, l.text])).toEqual([
			[3, "- Azeite"],
			[4, "- Sal"],
			[5, "- *1 kg* arroz"],
			[8, "- *500 g* ervilhas"],
		]);
	});

	it("skips lines inside a code fence and frontmatter", () => {
		const text = ["---", "tags:", "  - casa", "---", "- Sal", "```", "- Açúcar", "```", "- Farinha"].join("\n");
		expect(parsePantry(text, PT).map((l) => l.parsed.name)).toEqual(["sal", "farinha"]);
	});

	it("gives nothing for an empty note", () => {
		expect(parsePantry("", PT)).toEqual([]);
	});
});

describe("applyPantry", () => {
	const pantry = parsePantry(NOTE, PT);
	const apply = (items: GroceryItem[], buyAnyway: string[] = []) => applyPantry(items, pantry, new Set(buyAnyway), []);

	it("covers a line when the pantry has it with no amount, in any unit", () => {
		const [a] = apply([item("azeite", "c. sopa", 3)]);
		expect(a!.pantry).toEqual({ state: "covered", toBuy: null, unitWarning: false, buyAnyway: false, lines: [3] });
	});

	it("leaves a line the pantry does not have untouched", () => {
		const [a] = apply([item("cebola", "", 2)]);
		expect(a).not.toHaveProperty("pantry");
	});

	it("subtracts an amount and converts kg to g", () => {
		const [a, b] = apply([item("arroz", "g", 500), item("arroz", "g", 1500)]);
		expect(a!.pantry).toMatchObject({ state: "covered", toBuy: null, unitWarning: false });
		expect(b!.pantry).toMatchObject({ state: "partial", toBuy: 500, unitWarning: false, lines: [5] });
	});

	it("converts within volume too", () => {
		const text = "- *1 l* leite\n- *2 dl* natas\n";
		const lines = parsePantry(text, PT);
		const [a, b] = applyPantry([item("leite", "ml", 1500), item("natas", "ml", 200)], lines, new Set(), []);
		expect(a!.pantry).toMatchObject({ state: "partial", toBuy: 500 });
		expect(b!.pantry).toMatchObject({ state: "covered" });
	});

	it("converts spoons and US units with the one conversion (#130)", () => {
		const lines = parsePantry("- *1 l* leite\n- *1 lb* manteiga\n", PT);
		const [a, b] = applyPantry([item("leite", "c. sopa", 10), item("manteiga", "g", 500)], lines, new Set(), []);
		expect(a!.pantry).toMatchObject({ state: "covered", unitWarning: false });
		expect(b!.pantry).toMatchObject({ state: "partial", toBuy: 46.408, unitWarning: false });
	});

	it("crosses volume and mass with the food's density, the household's first (#130)", () => {
		const lines = parsePantry("- *1 kg* farinha\r\n- *100 g* polvilho\r\n", PT);
		const items = [item("farinha", "chávena", 10), item("polvilho", "chávena", 1)];
		const [a, b] = applyPantry(items, lines, new Set(), []);
		// 10 chávenas of flour are 1268 g with the table's density: 268 g short, in chávenas.
		expect(a!.pantry!.state).toBe("partial");
		expect(a!.pantry!.toBuy).toBeCloseTo(10 - 1000 / (240 * densityOf("farinha")!.gPerMl), 3);
		expect(b!.pantry).toMatchObject({ state: "covered", unitWarning: true });
		const [, c] = applyPantry(items, lines, new Set(), [{ key: "polvilho", unit: "ml", grams: 0.5 }]);
		expect(c!.pantry).toMatchObject({ state: "partial", toBuy: 0.167, unitWarning: false });
	});

	it("covers with a warning when the units do not convert", () => {
		const [a] = apply([item("ervilhas", "lata", 2)]);
		expect(a!.pantry).toEqual({ state: "covered", toBuy: null, unitWarning: true, buyAnyway: false, lines: [8] });
	});

	it("covers a list line with no amount when the pantry has any of it", () => {
		const [a] = apply([item("arroz", "", null)]);
		expect(a!.pantry).toMatchObject({ state: "covered", unitWarning: false });
	});

	it("adds up several pantry lines with one name", () => {
		const lines = parsePantry("## Armário\n- *1 kg* arroz\n## Cave\n- *500 g* arroz\n", PT);
		const [a] = applyPantry([item("arroz", "g", 2000)], lines, new Set(), []);
		expect(a!.pantry).toMatchObject({ state: "partial", toBuy: 500, lines: [1, 3] });
	});

	it("matches by the name part of the key, so a qualifier the parser moves to the note does not matter", () => {
		const lines = parsePantry("- Cebola (picada)\n", PT);
		const [a] = applyPantry([item("cebola", "", 1)], lines, new Set(), []);
		expect(a!.pantry).toMatchObject({ state: "covered", lines: [0] });
	});

	it("marks buy anyway and keeps the match", () => {
		const [a] = apply([item("sal", "", null)], [ingredientKey("sal", "")]);
		expect(a!.pantry).toMatchObject({ state: "covered", buyAnyway: true });
	});

	it("does not change the item's own fields", () => {
		const input = item("arroz", "g", 1500);
		const [a] = apply([input]);
		expect({ ...a, pantry: undefined }).toEqual({ ...input, pantry: undefined });
		expect(input).not.toHaveProperty("pantry");
	});

	it("works on lines from a CRLF pantry", () => {
		const lines: PantryLine[] = parsePantry(NOTE.replace(/\n/g, "\r\n"), PT);
		const [a] = applyPantry([item("arroz", "g", 1500)], lines, new Set(), []);
		expect(a!.pantry).toMatchObject({ state: "partial", toBuy: 500 });
	});
});

describe("appendPantryLine", () => {
	it("appends a staple line at the end and keeps every other byte", () => {
		expect(appendPantryLine(NOTE, "Tomate pelado", "Despensa")).toBe(`${NOTE}- Tomate pelado\n`);
	});

	it("adds the missing final line break first", () => {
		expect(appendPantryLine("# Despensa\n\n- Sal", "Azeite", "Despensa")).toBe("# Despensa\n\n- Sal\n- Azeite\n");
	});

	it("keeps CRLF in a CRLF note", () => {
		const crlf = "# Despensa\r\n\r\n- Sal\r\n";
		expect(appendPantryLine(crlf, "Azeite", "Despensa")).toBe("# Despensa\r\n\r\n- Sal\r\n- Azeite\r\n");
		expect(appendPantryLine("# Despensa\r\n- Sal", "Azeite", "Despensa")).toBe("# Despensa\r\n- Sal\r\n- Azeite\r\n");
	});

	it("creates the note from nothing", () => {
		expect(appendPantryLine("", "Sal", "Despensa")).toBe("# Despensa\n\n- Sal\n");
	});

	it("refuses to write into an unclosed code fence", () => {
		expect(() => appendPantryLine("- Sal\n```\ncódigo\n", "Azeite", "Despensa")).toThrow(PantryWriteError);
	});

	it("refuses a name with a line break", () => {
		expect(() => appendPantryLine(NOTE, "Sal\n- Açúcar", "Despensa")).toThrow(PantryWriteError);
	});
});

describe("removePantryLine", () => {
	it("removes only the named line, with its line break", () => {
		expect(removePantryLine(NOTE, 4, "- Sal")).toBe(NOTE.replace("- Sal\n", ""));
	});

	it("keeps CRLF and removes a last line with no line break", () => {
		const crlf = NOTE.replace(/\n/g, "\r\n");
		expect(removePantryLine(crlf, 4, "- Sal")).toBe(crlf.replace("- Sal\r\n", ""));
		expect(removePantryLine("- Sal\r\n- Azeite", 1, "- Azeite")).toBe("- Sal\r\n");
	});

	it("answers a conflict when the line changed since it was read", () => {
		expect(() => removePantryLine(NOTE, 4, "- Pimenta")).toThrow(PantryWriteError);
		expect(() => removePantryLine(NOTE, 99, "- Sal")).toThrow(PantryWriteError);
	});

	it("refuses a line inside a code fence", () => {
		expect(() => removePantryLine("```\n- Sal\n```\n", 1, "- Sal")).toThrow(PantryWriteError);
	});
});

describe("findPantryLine and removePantryLineByText (#136)", () => {
	const lines = ["# Despensa", "", "- Sal", "- Azeite", "- Sal", "", "```", "- Mel", "```", "- Mel"];
	const note = lines.join("\n") + "\n";

	it("finds the line at its index first, else the nearest line with the same text", () => {
		expect(findPantryLine(note, 2, "- Sal")).toBe(2);
		expect(findPantryLine(note, 3, "- Sal")).toBe(2);
		expect(findPantryLine(note, 5, "- Sal")).toBe(4);
		expect(findPantryLine(note, 99, "- Sal")).toBe(4);
		expect(findPantryLine(note, 0, "- Pimenta")).toBe(-1);
	});

	it("never matches inside a code block or the frontmatter", () => {
		expect(findPantryLine(note, 7, "- Mel")).toBe(9);
		expect(findPantryLine("---\nx: - Sal\n---\n- Sal\n", 1, "x: - Sal")).toBe(-1);
	});

	it("removes the moved line when an outside editor added lines above it", () => {
		const moved = "# Despensa\n\n- Pão\n- Leite\n- Sal\n- Azeite\n";
		// The page read "- Sal" at index 2; two lines were added above it since.
		expect(removePantryLineByText(moved, 2, "- Sal")).toBe("# Despensa\n\n- Pão\n- Leite\n- Azeite\n");
	});

	it("keeps CRLF", () => {
		const crlf = "# Despensa\r\n\r\n- Pão\r\n- Sal\r\n- Azeite";
		expect(removePantryLineByText(crlf, 2, "- Sal")).toBe("# Despensa\r\n\r\n- Pão\r\n- Azeite");
	});

	it("is a conflict when no line has the text any more, and fenced at the index stays fenced", () => {
		expect(() => removePantryLineByText(note, 2, "- *1 kg* Sal")).toThrow(/changed/);
		expect(() => removePantryLineByText(note, 7, "- Mel")).toThrow(/code block/);
	});
});
