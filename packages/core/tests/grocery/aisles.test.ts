// Dishdown (#137): the household's aisle overrides in aisles.md.
import { describe, it, expect } from "vitest";
import { aisleOrder, aisleOverrideFor, arrangeAisles, parseAisles, setItemAisle, shopOfAisle, splitAisleHeading } from "../../src/grocery/aisles";
import { categoryTable } from "../../src/grocery/category-match";
import { sameItemName } from "../../src/grocery/category-match";
import { consolidateGrocery, type GroceryCheck, type GroceryContribution } from "../../src/grocery/grocery-list";
import { PantryWriteError } from "../../src/grocery/pantry";
import { ingredientKey } from "../../src/parser/ingredient-clean";
import type { IngredientParserOptions } from "../../src/parser/ingredient-parse";

const PT: IngredientParserOptions = { locale: "pt-PT" };
const set = (text: string, name: string, aisle: string) => setItemAisle(text, { name, display: name[0]!.toUpperCase() + name.slice(1) }, aisle, "pt-PT", "Corredores", PT);

const NOTE = ["# Corredores", "", "## Banca", "- bacalhau", "- Camarões", "", "## Mercearia", "- natas", ""].join("\n");

describe("sameItemName", () => {
	it("folds case, accents and regular plurals of each word, and needs the whole name", () => {
		expect(sameItemName("Cebolas", "cebola")).toBe(true);
		expect(sameItemName("cebola", "CEBOLAS")).toBe(true);
		expect(sameItemName("limão", "limões")).toBe(true);
		expect(sameItemName("cebolas roxas", "cebola roxa")).toBe(true);
		expect(sameItemName("cebola roxa", "cebola")).toBe(false);
		expect(sameItemName("natas", "batatas")).toBe(false);
		expect(sameItemName("", "x")).toBe(false);
	});
});

describe("parseAisles", () => {
	it("reads aisle headings and their items; items outside an aisle are ignored", () => {
		const text = ["# Corredores", "- solto", "", "## Banca", "- bacalhau", "```", "- dentro", "```", "# Outra", "- fora", "### Mercado", "- *1 kg* frango"].join("\n");
		const { overrides, aisles } = parseAisles(text, PT);
		expect(aisles).toEqual(["Banca", "Mercado"]);
		expect(overrides.map((o) => [o.aisle, o.name])).toEqual([
			["Banca", "bacalhau"],
			["Mercado", "frango"],
		]);
	});

	it("reads CRLF and frontmatter", () => {
		const { overrides } = parseAisles("---\r\ntags: x\r\n---\r\n## Banca\r\n- Bacalhau\r\n", PT);
		expect(overrides).toEqual([{ aisle: "Banca", name: "bacalhau", line: { index: 4, text: "- Bacalhau" } }]);
	});

	it("lists each aisle once, as first written", () => {
		expect(parseAisles("## Banca\n- a\n## banca\n- b\n", PT).aisles).toEqual(["Banca"]);
	});
});

describe("aisleOverrideFor", () => {
	it("finds the item by its whole name; the first heading wins", () => {
		const { overrides } = parseAisles(NOTE + "## Mercado\n- bacalhau\n", PT);
		expect(aisleOverrideFor("camarão", overrides)).toBe("Banca");
		expect(aisleOverrideFor("bacalhau", overrides)).toBe("Banca");
		expect(aisleOverrideFor("bacalhau demolhado", overrides)).toBeNull();
	});
});

describe("setItemAisle", () => {
	it("adds the item under an existing aisle; the rest keeps its bytes", () => {
		expect(set(NOTE, "lulas", "Banca")).toBe(NOTE.replace("- Camarões\n", "- Camarões\n- Lulas\n"));
	});

	it("moves the item: its lines go, one line comes under the new aisle", () => {
		expect(set(NOTE, "camarão", "Mercearia")).toBe(NOTE.replace("- Camarões\n", "").replace("- natas\n", "- natas\n- Camarão\n"));
	});

	it("adds a new aisle heading at the end, matching headings without case and accents", () => {
		expect(set(NOTE, "frango", "Mercado")).toBe(`${NOTE}\n## Mercado\n- Frango\n`);
		expect(set(NOTE, "frango", "BÂNCA")).toBe(NOTE.replace("- Camarões\n", "- Camarões\n- Frango\n"));
	});

	it("starts an empty note with its title", () => {
		expect(set("", "bacalhau", "Banca")).toBe("# Corredores\n\n## Banca\n- Bacalhau\n");
	});

	it("keeps CRLF", () => {
		const crlf = NOTE.replace(/\n/g, "\r\n");
		const out = set(crlf, "camarão", "Mercado");
		expect(out).toBe(crlf.replace("- Camarões\r\n", "") + "\r\n## Mercado\r\n- Camarão\r\n");
		expect(out.replace(/\r\n/g, "")).not.toContain("\n");
	});

	it("the dictionary's own aisle removes the override, and writes nothing when there is none", () => {
		expect(set(NOTE, "camarão", "Peixaria")).toBe(NOTE.replace("- Camarões\n", ""));
		expect(set(NOTE, "camarão", "Peixaria")).not.toContain("Peixaria");
		expect(set(NOTE, "cebola", "Frutas e legumes")).toBe(NOTE);
	});

	it("changes nothing when the item is already there", () => {
		expect(set(NOTE, "camarões", "banca")).toBe(NOTE);
	});

	it("removes duplicate lines of the name", () => {
		const twice = `${NOTE}## Mercado\n- Camarão\n`;
		expect(set(twice, "camarão", "Mercado")).toBe(twice.replace("- Camarões\n", ""));
	});

	it("never touches a line in a code block", () => {
		const fenced = "## Banca\n```\n- bacalhau\n```\n";
		expect(set(fenced, "bacalhau", "Mercado")).toBe(`${fenced}\n## Mercado\n- Bacalhau\n`);
		expect(() => set("## Banca\n```\n", "bacalhau", "Mercado")).toThrow(PantryWriteError);
	});
});

describe("consolidateGrocery with aisles", () => {
	const row = (name: string, categoryOverride: string | null = null): GroceryContribution => ({
		id: name,
		source: { kind: "manual" },
		key: ingredientKey(name, ""),
		name,
		unit: "",
		quantity: null,
		categoryOverride,
	});
	const NO_CHECKS = new Map<string, GroceryCheck>();

	it("puts an item in the household's aisle, after a manual category and before the dictionary", () => {
		const { overrides } = parseAisles("## Mercearia\n- cebola\n- natas\n", PT);
		const items = consolidateGrocery([row("Cebolas"), row("natas", "Frio"), row("alho")], NO_CHECKS, { locale: "pt-PT", aisles: overrides });
		const by = Object.fromEntries(items.map((i) => [i.name, i.category]));
		expect(by).toEqual({ Cebolas: "Mercearia", natas: "Frio", alho: "Frutas e legumes" });
	});
});

describe("aisleOrder (#145)", () => {
	const DEFAULTS = categoryTable("pt-PT").order.filter((a) => a !== "Outros");

	it("not arranged: the locale's aisles, then the household's own, Other last", () => {
		const order = aisleOrder("pt-PT", parseAisles("## Frio\n- natas\n## Mercado\n", PT));
		expect(order).toEqual([...DEFAULTS, "Frio", "Mercado", "Outros"]);
	});

	it("arranged: the note's order, then the aisles it lacks, Other last; a locale aisle keeps its spelling", () => {
		const note = parseAisles("---\naisleOrder: arranged\n---\n## Frio\n## OUTROS\n## frutas e legumes\n", PT);
		expect(note.arranged).toBe(true);
		const order = aisleOrder("pt-PT", note);
		expect(order.slice(0, 2)).toEqual(["Frio", "Frutas e legumes"]);
		expect(order.at(-1)).toBe("Outros");
		expect(order).toHaveLength(DEFAULTS.length + 2);
	});

	it("another value of the key is not arranged", () => {
		expect(parseAisles("---\naisleOrder: no\n---\n## Frio\n", PT).arranged).toBe(false);
	});
});

describe("arrangeAisles (#145)", () => {
	const SRC = ["# Corredores", "", "## Mercado", "- Cebolas", "", "## Frio", "- Natas", ""].join("\n");

	it("moves whole sections, adds empty headings, sets the key; item lines keep their bytes", () => {
		const out = arrangeAisles(SRC, ["Frio", "Padaria", "Mercado", "Outros"], "pt-PT", "Corredores");
		expect(out).toBe(["---", "aisleOrder: arranged", "---", "# Corredores", "", "## Frio", "- Natas", "", "## Padaria", "", "## Mercado", "- Cebolas", ""].join("\n"));
		const note = parseAisles(out, PT);
		expect(note.arranged).toBe(true);
		expect(note.overrides.map((o) => [o.aisle, o.name])).toEqual([
			["Frio", "natas"],
			["Mercado", "cebolas"],
		]);
		expect(aisleOrder("pt-PT", note).slice(0, 3)).toEqual(["Frio", "Padaria", "Mercado"]);
	});

	it("keeps CRLF and an existing frontmatter", () => {
		const crlf = "---\r\ntags: x\r\n---\r\n## Mercado\r\n- Cebolas\r\n## Frio\r\n- Natas";
		const out = arrangeAisles(crlf, ["Frio", "Mercado"], "pt-PT", "Corredores");
		expect(out).toBe("---\r\ntags: x\r\naisleOrder: arranged\r\n---\r\n## Frio\r\n- Natas\r\n## Mercado\r\n- Cebolas\r\n");
	});

	it("sections the order does not name follow; Other's section is last", () => {
		const src = "## Outros\n- pilhas\n## Mercado\n- a\n## Talho\n- b\n";
		const out = arrangeAisles(src, ["Talho"], "pt-PT", "C");
		expect(out.replace(/^---\n[^]*?---\n/, "")).toBe("## Talho\n- b\n## Mercado\n- a\n## Outros\n- pilhas\n");
	});

	it("an empty note gets its title; a heading inside a code block is not a section", () => {
		expect(arrangeAisles("", ["Frio"], "pt-PT", "Corredores")).toBe("---\naisleOrder: arranged\n---\n# Corredores\n\n## Frio\n");
		const fenced = "## Mercado\n```\n## Frio\n```\n## Talho\n";
		expect(arrangeAisles(fenced, ["Talho", "Mercado"], "pt-PT", "C")).toBe("---\naisleOrder: arranged\n---\n## Talho\n## Mercado\n```\n## Frio\n```\n");
		expect(() => arrangeAisles("## Mercado\n```\n", ["Mercado"], "pt-PT", "C")).toThrow(PantryWriteError);
	});

	it("keeps a blank line between sections when the note has them (#168)", () => {
		const src = "## Peixaria\n- Cebola\n\n## Talho\n- Bacalhau\n";
		const out = arrangeAisles(src, ["Talho", "Peixaria"], "pt-PT", "C");
		expect(out).toBe("---\naisleOrder: arranged\n---\n## Talho\n- Bacalhau\n\n## Peixaria\n- Cebola\n");
		const crlf = src.replace(/\n/g, "\r\n");
		expect(arrangeAisles(crlf, ["Talho", "Peixaria"], "pt-PT", "C")).toBe(
			"---\r\naisleOrder: arranged\r\n---\r\n## Talho\r\n- Bacalhau\r\n\r\n## Peixaria\r\n- Cebola\r\n",
		);
		// A new empty heading in such a note is separated too.
		const added = arrangeAisles(src, ["Talho", "Padaria", "Peixaria"], "pt-PT", "C");
		expect(added).toBe("---\naisleOrder: arranged\n---\n## Talho\n- Bacalhau\n\n## Padaria\n\n## Peixaria\n- Cebola\n");
		// A note without blank lines between sections gets none.
		expect(arrangeAisles("## Peixaria\n- Cebola\n## Talho\n- Bacalhau\n", ["Talho"], "pt-PT", "C")).toBe(
			"---\naisleOrder: arranged\n---\n## Talho\n- Bacalhau\n## Peixaria\n- Cebola\n",
		);
	});

	it("writes nothing when already arranged in that order", () => {
		const once = arrangeAisles(SRC, ["Frio", "Mercado"], "pt-PT", "Corredores");
		expect(arrangeAisles(once, ["Frio", "Mercado"], "pt-PT", "Corredores")).toBe(once);
	});
});

describe("consolidateGrocery with an aisle order (#145)", () => {
	it("ranks by the household order; an aisle it does not name goes before Other", () => {
		const row = (name: string): GroceryContribution => ({ id: name, source: { kind: "manual" }, key: ingredientKey(name, ""), name, unit: "", quantity: null, categoryOverride: null });
		const { overrides } = parseAisles("## Frio\n- natas\n## Mercado\n- pilhas\n", PT);
		const items = consolidateGrocery([row("cebola"), row("natas"), row("pilhas"), row("parafusos")], new Map(), {
			locale: "pt-PT",
			aisles: overrides,
			aisleOrder: ["Frio", "Frutas e legumes", "Outros"],
		});
		expect(items.map((i) => i.name)).toEqual(["natas", "cebola", "pilhas", "parafusos"]);
	});
});

describe("shops (#138)", () => {
	it("splits a heading at the first @ after a space", () => {
		expect(splitAisleHeading("Peixaria @Mercado do Bolhão")).toEqual({ aisle: "Peixaria", shop: "Mercado do Bolhão" });
		expect(splitAisleHeading("Frio\t@ Loja ")).toEqual({ aisle: "Frio", shop: "Loja" });
		expect(splitAisleHeading("Frio")).toEqual({ aisle: "Frio", shop: null });
		expect(splitAisleHeading("a@b")).toEqual({ aisle: "a@b", shop: null });
	});

	it("reads the shops list and the tags; the first shop is the default", () => {
		const text = "---\r\nshops: [Supermercado, Mercado]\r\n---\r\n## Banca @mercado\r\n- bacalhau\r\n## Frio\r\n## Feira @Feira\r\n- Ovos\r\n";
		const note = parseAisles(text, PT);
		expect(note.aisles).toEqual(["Banca", "Frio", "Feira"]);
		expect(note.shops).toEqual(["Supermercado", "Mercado", "Feira"]);
		expect(note.overrides.map((o) => [o.aisle, o.name])).toEqual([
			["Banca", "bacalhau"],
			["Feira", "ovos"],
		]);
		expect(shopOfAisle(note, "banca")).toBe("Mercado");
		expect(shopOfAisle(note, "Frio")).toBe("Supermercado");
		expect(shopOfAisle(note, "Padaria")).toBe("Supermercado");
		expect(shopOfAisle(parseAisles("## Frio\n", PT), "Frio")).toBeNull();
		expect(parseAisles("---\nshops: Loja\n---\n", PT).shops).toEqual(["Loja"]);
	});

	it("an item moved to a tagged aisle goes under that heading", () => {
		const text = "## Banca @Mercado\n- bacalhau\n";
		expect(set(text, "lulas", "Banca")).toBe("## Banca @Mercado\n- bacalhau\n- Lulas\n");
	});

	it("arrange sets the list and rewrites only the headings whose tag changes", () => {
		const src = "---\r\nshops: [Super, Mercado]\r\n---\r\n## Banca @Mercado\r\n- bacalhau\r\n## Frio\r\n- natas\r\n";
		const out = arrangeAisles(src, ["Frio", "Banca", "Padaria"], "pt-PT", "C", {
			shops: ["Super", "Mercado", "Feira"],
			aisleShops: { Frio: "Feira", Banca: "Mercado", Padaria: "Super" },
		});
		expect(out).toBe(
			"---\r\nshops:\r\n  - Super\r\n  - Mercado\r\n  - Feira\r\naisleOrder: arranged\r\n---\r\n## Frio @Feira\r\n- natas\r\n## Banca @Mercado\r\n- bacalhau\r\n## Padaria\r\n",
		);
		const note = parseAisles(out, PT);
		expect(note.shops).toEqual(["Super", "Mercado", "Feira"]);
		expect(shopOfAisle(note, "Frio")).toBe("Feira");
	});

	it("a removed shop sends its aisles to the default, also those the order does not name", () => {
		const src = "---\nshops: [Super, Mercado]\n---\n## Banca @Mercado\n## Talho @Mercado\n## Feira @Feira\n";
		const out = arrangeAisles(src, ["Banca"], "pt-PT", "C", { shops: ["Super", "Feira"], aisleShops: { Banca: "Mercado" } });
		expect(out.replace(/^---\n[^]*?---\n/, "")).toBe("## Banca\n## Talho\n## Feira @Feira\n");
		expect(parseAisles(out, PT).shops).toEqual(["Super", "Feira"]);
	});

	it("no shops removes the key and every tag; an aisle name cannot hold @", () => {
		const out = arrangeAisles("---\nshops: [A, B]\n---\n## Frio @B\n", ["Frio"], "pt-PT", "C", { shops: [], aisleShops: {} });
		expect(out).toBe("---\naisleOrder: arranged\n---\n## Frio\n");
		expect(() => arrangeAisles("", ["a@b"], "pt-PT", "C")).toThrow(PantryWriteError);
		expect(() => arrangeAisles("", ["Frio"], "pt-PT", "C", { shops: ["A\nB"], aisleShops: {} })).toThrow(PantryWriteError);
	});

	it("without a shop plan the tags stay as they are", () => {
		const src = "## Banca @Mercado\n- a\n## Frio\n";
		expect(arrangeAisles(src, ["Frio", "Banca"], "pt-PT", "C")).toBe("---\naisleOrder: arranged\n---\n## Frio\n## Banca @Mercado\n- a\n");
	});
});

describe("shops (#138): aisles without a section", () => {
	it("an aisle the plan puts in another shop gets a heading, Other last", () => {
		const out = arrangeAisles("## Frio\n", ["Frio"], "pt-PT", "C", {
			shops: ["Super", "Mercado"],
			aisleShops: { "Frutas e legumes": "Mercado", Padaria: "Super", Outros: "Mercado" },
		});
		expect(out.replace(/^---\n[^]*?---\n/, "")).toBe("## Frio\n## Frutas e legumes @Mercado\n## Outros @Mercado\n");
		const note = parseAisles(out, PT);
		expect(shopOfAisle(note, "frutas e legumes")).toBe("Mercado");
		expect(aisleOrder("pt-PT", note).at(-1)).toBe("Outros");
	});
});
