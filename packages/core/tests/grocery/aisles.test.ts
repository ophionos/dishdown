// Dishdown (#137): the household's aisle overrides in aisles.md.
import { describe, it, expect } from "vitest";
import { aisleOverrideFor, parseAisles, setItemAisle } from "../../src/grocery/aisles";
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
