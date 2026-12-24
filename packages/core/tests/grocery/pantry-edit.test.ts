// Dishdown (#114): the pantry page's view of pantry.md and its line edits.
import { describe, it, expect } from "vitest";
import {
	addPantryGroup,
	findPantryGroup,
	insertPantryItem,
	movePantryItem,
	pantryGroups,
	pantryItemText,
	renamePantryGroup,
	setPantryItem,
} from "../../src/grocery/pantry-edit";
import { PantryWriteError } from "../../src/grocery/pantry";
import type { IngredientParserOptions } from "../../src/parser/ingredient-parse";

const PT: IngredientParserOptions = { locale: "pt-PT" };

const NOTE = [
	"# Despensa",
	"",
	"- Pão",
	"",
	"## Armário",
	"- Azeite",
	"- *1 kg* arroz",
	"* 2 latas atum",
	"",
	"## Congelador",
	"- *500 g* ervilhas",
	"",
].join("\n");

const crlf = (s: string): string => s.replace(/\n/g, "\r\n");

function code(run: () => unknown): string {
	try {
		run();
	} catch (e) {
		if (e instanceof PantryWriteError) return e.code;
		throw e;
	}
	throw new Error("not refused");
}

describe("pantryGroups", () => {
	it("reads the headings as groups and splits each line into amount and name", () => {
		const groups = pantryGroups(NOTE, PT);
		expect(groups.map((g) => g.heading?.title ?? null)).toEqual([null, "Armário", "Congelador"]);
		expect(groups[0]!.items).toEqual([{ index: 2, text: "- Pão", amount: null, name: "Pão" }]);
		expect(groups[1]!.heading).toEqual({ index: 4, text: "## Armário", title: "Armário" });
		expect(groups[1]!.items.map((i) => [i.amount, i.name])).toEqual([
			[null, "Azeite"],
			["1 kg", "arroz"],
			["2 latas", "atum"],
		]);
		expect(groups[2]!.items[0]).toEqual({ index: 10, text: "- *500 g* ervilhas", amount: "500 g", name: "ervilhas" });
	});

	it("reads a CRLF note with frontmatter, and skips a code block", () => {
		const text = crlf("---\ntags: [casa]\n---\n## Frigorífico\n- Leite\n```\n## Não\n- Nada\n```\n");
		const groups = pantryGroups(text, PT);
		expect(groups.map((g) => g.heading?.title ?? null)).toEqual([null, "Frigorífico"]);
		expect(groups[0]!.items).toEqual([]);
		expect(groups[1]!.items).toEqual([{ index: 4, text: "- Leite", amount: null, name: "Leite" }]);
	});

	it("leaves a checkbox out of the amount and the name (#224)", () => {
		const text = "- [ ] 1 kg arroz\r\n- [x] sal\r\n- [ ] *500 g* massa\r\n";
		const items = pantryGroups(text, PT)[0]!.items;
		expect(items).toEqual([
			{ index: 0, text: "- [ ] 1 kg arroz", amount: "1 kg", name: "arroz" },
			{ index: 1, text: "- [x] sal", amount: null, name: "sal" },
			{ index: 2, text: "- [ ] *500 g* massa", amount: "500 g", name: "massa" },
		]);
	});

	it("has one empty group without headings for an empty note", () => {
		expect(pantryGroups("", PT)).toEqual([{ heading: null, items: [] }]);
	});
});

describe("pantryItemText", () => {
	it("writes the amount in emphasis, or the name alone", () => {
		expect(pantryItemText("500 g", "arroz")).toBe("*500 g* arroz");
		expect(pantryItemText("  ", " arroz ")).toBe("arroz");
		expect(pantryItemText(null, "arroz")).toBe("arroz");
	});
});

describe("setPantryItem", () => {
	it("changes only the one line and keeps its marker", () => {
		const out = setPantryItem(NOTE, { index: 7, text: "* 2 latas atum" }, "*3 latas* atum");
		expect(out).toBe(NOTE.replace("* 2 latas atum", "* *3 latas* atum"));
	});

	it("keeps CRLF and a last line without a break", () => {
		const text = "- Sal\r\n- *1 kg* arroz";
		expect(setPantryItem(text, { index: 1, text: "- *1 kg* arroz" }, "arroz")).toBe("- Sal\r\n- arroz");
		expect(setPantryItem(crlf(NOTE), { index: 6, text: "- *1 kg* arroz" }, "*500 g* arroz")).toBe(
			crlf(NOTE.replace("*1 kg* arroz", "*500 g* arroz")),
		);
	});

	it("keeps a checkbox after the marker (#224)", () => {
		const text = "- [ ] 1 kg arroz\r\n- [x] sal\r\n";
		expect(setPantryItem(text, { index: 0, text: "- [ ] 1 kg arroz" }, "*2 kg* arroz")).toBe("- [ ] *2 kg* arroz\r\n- [x] sal\r\n");
		expect(setPantryItem(text, { index: 1, text: "- [x] sal" }, "*1 kg* sal")).toBe("- [ ] 1 kg arroz\r\n- [x] *1 kg* sal\r\n");
	});

	it("refuses a changed line, a fenced line and a text of several lines", () => {
		expect(code(() => setPantryItem(NOTE, { index: 6, text: "- Arroz" }, "arroz"))).toBe("conflict");
		expect(code(() => setPantryItem("```\n- Sal\n```\n", { index: 1, text: "- Sal" }, "sal"))).toBe("fenced");
		expect(code(() => setPantryItem(NOTE, { index: 5, text: "- Azeite" }, "a\nb"))).toBe("invalid");
		expect(code(() => setPantryItem(NOTE, { index: 5, text: "- Azeite" }, "  "))).toBe("invalid");
		expect(code(() => setPantryItem(NOTE, { index: 4, text: "## Armário" }, "x"))).toBe("invalid");
	});
});

describe("insertPantryItem", () => {
	it("adds after the last line of a group", () => {
		const out = insertPantryItem(NOTE, { index: 4, text: "## Armário" }, "Sal", "Despensa");
		expect(out).toBe(NOTE.replace("* 2 latas atum\n", "* 2 latas atum\n- Sal\n"));
	});

	it("adds right under the heading of an empty group, in CRLF", () => {
		const text = crlf("# Despensa\n\n## Vazio\n\n## Outro\n- Sal\n");
		expect(insertPantryItem(text, { index: 2, text: "## Vazio" }, "Mel", "Despensa")).toBe(
			crlf("# Despensa\n\n## Vazio\n- Mel\n\n## Outro\n- Sal\n"),
		);
	});

	it("adds to the lines before the first group", () => {
		expect(insertPantryItem(NOTE, null, "Sal", "Despensa")).toBe(NOTE.replace("- Pão\n", "- Pão\n- Sal\n"));
		const noLoose = "# Despensa\n\n## Armário\n- Azeite\n";
		expect(insertPantryItem(noLoose, null, "Sal", "Despensa")).toBe("# Despensa\n- Sal\n\n## Armário\n- Azeite\n");
		expect(insertPantryItem("## Armário\n- Azeite\n", null, "Sal", "Despensa")).toBe("- Sal\n\n## Armário\n- Azeite\n");
	});

	it("appends to a note without groups, and creates an empty note", () => {
		expect(insertPantryItem("- Sal", null, "Mel", "Despensa")).toBe("- Sal\n- Mel\n");
		expect(insertPantryItem("", null, "Mel", "Despensa")).toBe("# Despensa\n\n- Mel\n");
	});

	it("refuses a heading that changed", () => {
		expect(code(() => insertPantryItem(NOTE, { index: 4, text: "## Despensa" }, "Sal", "Despensa"))).toBe("conflict");
		expect(code(() => insertPantryItem(NOTE, { index: 5, text: "- Azeite" }, "Sal", "Despensa"))).toBe("invalid");
	});
});

describe("findPantryGroup (#136)", () => {
	it("finds a heading where it is now, or null when it is gone", () => {
		expect(findPantryGroup(NOTE, { index: 9, text: "## Congelador" })).toEqual({ index: 9, text: "## Congelador" });
		const moved = NOTE.replace("## Armário", "- Leite\n- Ovos\n\n## Armário");
		expect(findPantryGroup(moved, { index: 4, text: "## Armário" })).toEqual({ index: 7, text: "## Armário" });
		expect(findPantryGroup(NOTE.replace("## Congelador", "## Arca"), { index: 9, text: "## Congelador" })).toBeNull();
		// A list line with the text of a heading is not a group.
		expect(findPantryGroup("- ## Armário\n", { index: 0, text: "- ## Armário" })).toBeNull();
	});

	it("keeps CRLF in the add that follows", () => {
		const crlf = NOTE.replace(/\n/g, "\r\n").replace("## Armário", "- Leite\r\n## Armário");
		const group = findPantryGroup(crlf, { index: 4, text: "## Armário" });
		expect(group).toEqual({ index: 5, text: "## Armário" });
		expect(insertPantryItem(crlf, group, "Mel", "Despensa")).toContain("* 2 latas atum\r\n- Mel\r\n");
	});
});

describe("movePantryItem", () => {
	it("moves the line as written to another group", () => {
		const out = movePantryItem(NOTE, { index: 6, text: "- *1 kg* arroz" }, { index: 9, text: "## Congelador" });
		expect(out).toBe(NOTE.replace("- *1 kg* arroz\n", "").replace("- *500 g* ervilhas\n", "- *500 g* ervilhas\n- *1 kg* arroz\n"));
	});

	it("moves a line up, to the lines before the first group, in CRLF", () => {
		const out = movePantryItem(crlf(NOTE), { index: 10, text: "- *500 g* ervilhas" }, null);
		expect(out).toBe(crlf(NOTE.replace("\n- *500 g* ervilhas", "").replace("- Pão\n", "- Pão\n- *500 g* ervilhas\n")));
	});

	it("moves the last line of a file without a final break", () => {
		const text = "## A\n- Sal\n## B\n- Mel";
		expect(movePantryItem(text, { index: 3, text: "- Mel" }, { index: 0, text: "## A" })).toBe("## A\n- Sal\n- Mel\n## B\n");
	});

	it("refuses a changed line", () => {
		expect(code(() => movePantryItem(NOTE, { index: 6, text: "- Arroz" }, null))).toBe("conflict");
	});
});

describe("addPantryGroup and renamePantryGroup", () => {
	it("adds a heading at the end, after a blank line", () => {
		expect(addPantryGroup(NOTE, "Frigorífico", "Despensa")).toBe(`${NOTE}\n## Frigorífico\n`);
		expect(addPantryGroup("- Sal", "Frigorífico", "Despensa")).toBe("- Sal\n\n## Frigorífico\n");
		expect(addPantryGroup(crlf("- Sal\n\n"), "Frigorífico", "Despensa")).toBe(crlf("- Sal\n\n## Frigorífico\n"));
		expect(addPantryGroup("", "Frigorífico", "Despensa")).toBe("# Despensa\n\n## Frigorífico\n");
	});

	it("renames a heading and keeps its level", () => {
		const text = crlf("# Despensa\n### Armário\n- Sal\n");
		expect(renamePantryGroup(text, { index: 1, text: "### Armário" }, "Prateleira")).toBe(crlf("# Despensa\n### Prateleira\n- Sal\n"));
	});

	it("refuses an empty or multi-line name, a changed heading and a note that ends in a code block", () => {
		expect(code(() => addPantryGroup(NOTE, " ", "Despensa"))).toBe("invalid");
		expect(code(() => addPantryGroup(NOTE, "a\r\nb", "Despensa"))).toBe("invalid");
		expect(code(() => addPantryGroup("```\n- Sal\n", "A", "Despensa"))).toBe("fenced");
		expect(code(() => renamePantryGroup(NOTE, { index: 4, text: "## Outro" }, "X"))).toBe("conflict");
		expect(code(() => renamePantryGroup(NOTE, { index: 5, text: "- Azeite" }, "X"))).toBe("invalid");
	});
});
