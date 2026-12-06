// Dishdown tests for the shopping list derived from contribution rows.
import { describe, it, expect } from "vitest";
import {
	addAmounts,
	consolidateGrocery,
	formatGroceryAmount,
	groupGroceryItems,
	recipeContributionLines,
	sumQuantities,
	type GroceryCheck,
	type GroceryContribution,
} from "../../src/grocery/grocery-list";
import { exportGroceryList } from "../../src/grocery/export-render";
import { ingredientParserOptions, parseIngredientLine } from "../../src/parser/ingredient-parse";
import { currentItemKey, ingredientKey } from "../../src/parser/ingredient-clean";
import { stripFrontmatter } from "../../src/parser/recipe-frontmatter-strip";
import { splitBodyAroundIngredients } from "../../src/parser/recipe-ingredient-groups";
import { DEFAULT_SETTINGS } from "../../src/settings/settings-defaults";

const PT = { ...DEFAULT_SETTINGS, recipeLocale: "pt-PT" };
const ptOptions = ingredientParserOptions(PT);

function parsedLines(body: string) {
	const { groups } = splitBodyAroundIngredients(stripFrontmatter(body), PT.ingredientsHeading);
	// Explicit arrow: map passes the index as a second argument.
	return groups.flatMap((g) => g.lines).map((l) => parseIngredientLine(l, ptOptions));
}

let nextId = 0;
function row(
	name: string,
	unit: string,
	quantity: number | null,
	source: GroceryContribution["source"] = { kind: "manual" },
): GroceryContribution {
	return { id: String(++nextId), source, key: ingredientKey(name, unit), name, unit, quantity, categoryOverride: null };
}
const recipe = (title: string) => ({ kind: "recipe", path: `${title}.md`, title }) as const;
const NO_CHECKS = new Map<string, GroceryCheck>();
const PT_LIST = { locale: "pt-PT" };

describe("sumQuantities (the plugin's merge rule)", () => {
	it("adds two amounts and keeps the one that exists", () => {
		expect(sumQuantities(2, 3)).toBe(5);
		expect(sumQuantities(null, 3)).toBe(3);
		expect(sumQuantities(2, null)).toBe(2);
		expect(sumQuantities(null, null)).toBeNull();
	});

	it("hides float noise", () => {
		expect(sumQuantities(0.1, 0.2)).toBe(0.3);
	});
});

describe("recipeContributionLines", () => {
	const LF = "# Bolo\n\n---\n\n- *2* ovos\n- *200 g* farinha\n- 1 ovos\n- Sal q.b.\n\n---\n\n1. Misturar.\n";

	it("scales, skips nothing with a name, and adds up one key within a recipe", () => {
		const lines = recipeContributionLines(parsedLines(LF), 1.5, PT_LIST);
		const byKey = Object.fromEntries(lines.map((l) => [l.name, l.quantity]));
		expect(byKey["ovos"]).toBe(4.5); // (2 + 1) * 1.5
		expect(byKey["farinha"]).toBe(300);
		expect(byKey["sal"]).toBeNull();
	});

	it("reads a CRLF recipe the same as LF", () => {
		const crlf = LF.replace(/\n/g, "\r\n");
		expect(recipeContributionLines(parsedLines(crlf), 1, PT_LIST)).toEqual(recipeContributionLines(parsedLines(LF), 1, PT_LIST));
		expect(recipeContributionLines(parsedLines(crlf), 1, PT_LIST).length).toBeGreaterThan(0);
	});

	it("treats a bad factor as 1", () => {
		const a = recipeContributionLines(parsedLines(LF), 0, PT_LIST);
		expect(a).toEqual(recipeContributionLines(parsedLines(LF), 1, PT_LIST));
	});
});

describe("a line with two amounts on the list (#1)", () => {
	const BODY = "# Bolo\n\n---\n\n- 6 ovos + 2 gemas\n- sal e 2 folhas de louro\n- 1 kg batatas + 500 g cenouras\n\n---\n\n1. Misturar.\n";

	it("scales the second amount in the name and keeps the key of the unscaled name", () => {
		const at1 = recipeContributionLines(parsedLines(BODY), 1, PT_LIST);
		const at2 = recipeContributionLines(parsedLines(BODY), 2, PT_LIST);
		expect(at2.map((l) => l.key)).toEqual(at1.map((l) => l.key));
		expect(at2.map((l) => [l.name, l.quantity])).toEqual([
			["ovos + 4 gemas", 12],
			["sal e 4 folhas de louro", null],
			["batatas + 1000 g cenouras", 2],
		]);
		expect(at1.map((l) => l.name)).toEqual(["ovos + 2 gemas", "sal e 2 folhas de louro", "batatas + 500 g cenouras"]);
	});

	it("reads a CRLF recipe the same as LF", () => {
		const crlf = BODY.replace(/\n/g, "\r\n");
		expect(recipeContributionLines(parsedLines(crlf), 2, PT_LIST)).toEqual(recipeContributionLines(parsedLines(BODY), 2, PT_LIST));
	});

	it("adds up the second amounts of one key within a recipe", () => {
		const lines = recipeContributionLines(parsedLines("# B\n\n---\n\n- 6 ovos + 2 gemas\n- 2 ovos + 2 gemas\n"), 1.5, PT_LIST);
		expect(lines.map((l) => [l.name, l.quantity])).toEqual([["ovos + 6 gemas", 12]]);
	});

	it("adds up the second amounts of merged rows, and keeps the first name when the rest differs", () => {
		const [at2] = recipeContributionLines(parsedLines(BODY), 2, PT_LIST);
		const [at1] = recipeContributionLines(parsedLines(BODY), 1, PT_LIST);
		const asRow = (l: typeof at1, title: string): GroceryContribution => ({
			id: String(++nextId), source: recipe(title), key: l!.key, name: l!.name, unit: l!.unit, quantity: l!.quantity, categoryOverride: null,
		});
		const items = consolidateGrocery([asRow(at2, "Bolo"), asRow(at1, "Pudim")], NO_CHECKS, PT_LIST);
		expect(items).toHaveLength(1);
		expect([items[0]!.name, items[0]!.quantity]).toEqual(["ovos + 6 gemas", 18]);
		// A manual row of one key with no second amount: the recipe's name stays.
		const manual: GroceryContribution = { ...asRow(at1, "x"), source: { kind: "manual" }, name: "Ovos + gemas" };
		expect(consolidateGrocery([asRow(at2, "Bolo"), manual], NO_CHECKS, PT_LIST)[0]!.name).toBe("ovos + 4 gemas");
	});
});

describe("consolidateGrocery", () => {
	it("merges one key from two recipes and keeps both sources", () => {
		const items = consolidateGrocery(
			[row("cebola", "", 1, recipe("Sopa")), row("cebola", "", 2, recipe("Arroz"))],
			NO_CHECKS,
			{ locale: "pt-PT" },
		);
		expect(items).toHaveLength(1);
		expect(items[0]!.quantity).toBe(3);
		expect(items[0]!.sources.map((s) => s.label)).toEqual(["Sopa", "Arroz"]);
		expect(items[0]!.category).toBe("Frutas e legumes");
	});

	it("keeps salt after one of two q.b. recipes is removed (the plugin deleted the line)", () => {
		const sopa = row("sal", "", null, recipe("Sopa"));
		const arroz = row("sal", "", null, recipe("Arroz"));
		expect(consolidateGrocery([sopa, arroz], NO_CHECKS, { locale: "pt-PT" })).toHaveLength(1);
		// Removing a recipe is removing its rows.
		const after = consolidateGrocery([arroz], NO_CHECKS, { locale: "pt-PT" });
		expect(after).toHaveLength(1);
		expect(after[0]!.quantity).toBeNull();
	});

	it("sorts by the locale's category order, then by name, with Outros last", () => {
		const items = consolidateGrocery(
			[row("xyzzy", "", 1), row("sal", "", null), row("tomate", "", 2), row("alho", "dente", 2)],
			NO_CHECKS,
			{ locale: "pt-PT" },
		);
		expect(items.map((i) => i.name)).toEqual(["alho", "tomate", "sal", "xyzzy"]);
	});

	it("applies a manual category override, before Outros", () => {
		const r = { ...row("pilhas", "", 4), categoryOverride: "Casa" };
		const x = { ...row("coisa", "", 1), categoryOverride: "Feira" };
		const items = consolidateGrocery([row("zzz", "", 1), x, r], NO_CHECKS, { locale: "pt-PT" });
		expect(items.map((i) => [i.name, i.category])).toEqual([
			["pilhas", "Casa"],
			["coisa", "Feira"],
			["zzz", "Outros"],
		]);
	});

	it("carries the check state and who checked it", () => {
		const r = row("ovo", "", 6);
		const checks = new Map([[r.key, { checked: true, by: "ana@example.org" }]]);
		const [item] = consolidateGrocery([r], checks, { locale: "pt-PT" });
		expect(item!.checked).toBe(true);
		expect(item!.checkedBy).toBe("ana@example.org");
		const unchecked = new Map([[r.key, { checked: false, by: "ana@example.org" }]]);
		expect(consolidateGrocery([r], unchecked, { locale: "pt-PT" })[0]!.checkedBy).toBeNull();
	});
});

describe("one item in any unit of its mass or volume (#130)", () => {
	it("gives every mass one key and every volume but the spoons another", () => {
		expect(ingredientKey("arroz", "kg")).toBe(ingredientKey("arroz", "g"));
		expect(ingredientKey("arroz", "lb")).toBe("arroz|g");
		expect(ingredientKey("leite", "cup")).toBe(ingredientKey("leite", "ml"));
		expect(ingredientKey("leite", "chávena")).toBe("leite|ml");
		expect(ingredientKey("leite", "l")).toBe("leite|ml");
		expect(ingredientKey("azeite", "c. sopa")).toBe("azeite|c. sopa");
		expect(ingredientKey("azeite", "tbsp")).toBe("azeite|tbsp");
		expect(ingredientKey("vinho", "copo")).toBe("vinho|copo");
		expect(ingredientKey("ovos", "")).toBe("ovos|");
		expect(ingredientKey("Alho", "Dentes")).toBe("alho|dentes");
	});

	it("turns a key written before into the key of today, and keeps a key of today", () => {
		expect(currentItemKey("arroz|kg")).toBe("arroz|g");
		expect(currentItemKey("leite|fl oz")).toBe("leite|ml");
		expect(currentItemKey("arroz|g")).toBe("arroz|g");
		expect(currentItemKey("azeite|c. sopa")).toBe("azeite|c. sopa");
		expect(currentItemKey("ovos|")).toBe("ovos|");
		expect(currentItemKey("molho a|b|kg")).toBe("molho a|b|g");
	});

	it("adds in one unit as written, and two units in grams or millilitres", () => {
		expect(addAmounts({ quantity: 300, unit: "g" }, { quantity: 400, unit: "g" })).toEqual({ quantity: 700, unit: "g" });
		expect(addAmounts({ quantity: 0.3, unit: "kg" }, { quantity: 0.3, unit: "kg" })).toEqual({ quantity: 0.6, unit: "kg" });
		expect(addAmounts({ quantity: 2, unit: "c. sopa" }, { quantity: 1, unit: "c. sopa" })).toEqual({ quantity: 3, unit: "c. sopa" });
		expect(addAmounts({ quantity: 1, unit: "kg" }, { quantity: 200, unit: "g" })).toEqual({ quantity: 1.2, unit: "kg" });
		expect(addAmounts({ quantity: 200, unit: "g" }, { quantity: 0.5, unit: "kg" })).toEqual({ quantity: 700, unit: "g" });
		expect(addAmounts({ quantity: 1, unit: "cup" }, { quantity: 100, unit: "ml" })).toEqual({ quantity: 336.588, unit: "ml" });
		expect(addAmounts({ quantity: 1, unit: "l" }, { quantity: 2, unit: "dl" })).toEqual({ quantity: 1.2, unit: "l" });
		expect(addAmounts({ quantity: 1, unit: "lb" }, { quantity: 1, unit: "oz" })).toEqual({ quantity: 481.942, unit: "g" });
	});

	it("shows a same-unit sum in g or ml as kg or l from 1000, as a mixed sum (#167)", () => {
		expect(addAmounts({ quantity: 600, unit: "g" }, { quantity: 600, unit: "g" })).toEqual({ quantity: 1.2, unit: "kg" });
		expect(addAmounts({ quantity: 600, unit: "g" }, { quantity: 0.6, unit: "kg" })).toEqual({ quantity: 1.2, unit: "kg" });
		expect(addAmounts({ quantity: 500, unit: "G" }, { quantity: 500, unit: "g" })).toEqual({ quantity: 1, unit: "kg" });
		expect(addAmounts({ quantity: 750, unit: "ml" }, { quantity: 750, unit: "ml" })).toEqual({ quantity: 1.5, unit: "l" });
		expect(addAmounts({ quantity: 999, unit: "g" }, { quantity: null, unit: "g" })).toEqual({ quantity: 999, unit: "g" });
	});

	it("keeps the unit of the amount that has a quantity", () => {
		expect(addAmounts({ quantity: null, unit: "kg" }, { quantity: 200, unit: "g" })).toEqual({ quantity: 200, unit: "g" });
		expect(addAmounts({ quantity: 200, unit: "g" }, { quantity: null, unit: "kg" })).toEqual({ quantity: 200, unit: "g" });
		expect(addAmounts({ quantity: null, unit: "Kg" }, { quantity: null, unit: "kg" })).toEqual({ quantity: null, unit: "Kg" });
	});

	it("merges a manual kilogram with a recipe's grams, and shows each source in the item's unit", () => {
		const items = consolidateGrocery(
			[row("arroz", "kg", 1), row("arroz", "g", 250, recipe("Arroz de pato")), row("arroz", "kg", 0.5, recipe("Risotto"))],
			NO_CHECKS,
			PT_LIST,
		);
		expect(items).toHaveLength(1);
		expect(items[0]).toMatchObject({ key: "arroz|g", quantity: 1.75, unit: "kg" });
		expect(items[0]!.sources.map((s) => s.quantity)).toEqual([1, 0.25, 0.5]);
	});

	it("keeps an item in one unit as written", () => {
		const items = consolidateGrocery([row("farinha", "g", 300), row("farinha", "g", 500)], NO_CHECKS, PT_LIST);
		expect(items[0]).toMatchObject({ quantity: 800, unit: "g" });
		const kilos = consolidateGrocery([row("farinha", "kg", 0.3), row("farinha", "kg", 0.3)], NO_CHECKS, PT_LIST);
		expect(kilos[0]).toMatchObject({ quantity: 0.6, unit: "kg" });
	});

	it("shows grams in one unit as kilograms from 1000, with each source in kg (#167)", () => {
		const items = consolidateGrocery([row("farinha", "g", 600), row("farinha", "g", 500)], NO_CHECKS, PT_LIST);
		expect(items[0]).toMatchObject({ quantity: 1.1, unit: "kg" });
		expect(items[0]!.sources.map((s) => s.quantity)).toEqual([0.6, 0.5]);
	});

	it("keeps spoons apart from millilitres", () => {
		const items = consolidateGrocery([row("azeite", "c. sopa", 2), row("azeite", "ml", 100)], NO_CHECKS, PT_LIST);
		expect(items.map((i) => `${i.quantity} ${i.unit}`).sort()).toEqual(["100 ml", "2 c. sopa"]);
	});

	const MIXED = "# Bolo\n\n---\n\n- *1 kg* farinha\n- *250 g* farinha\n- *1 chávena* leite\n- *100 ml* leite\n\n---\n\n1. Misturar.\n";

	it("adds the units of one key within a recipe", () => {
		const lines = recipeContributionLines(parsedLines(MIXED), 1, PT_LIST);
		const byName = Object.fromEntries(lines.map((l) => [l.name, `${l.quantity} ${l.unit}`]));
		expect(byName).toEqual({ farinha: "1.25 kg", leite: "340 ml" });
	});

	it("reads a CRLF recipe the same as LF", () => {
		const lf = recipeContributionLines(parsedLines(MIXED), 1, PT_LIST);
		expect(recipeContributionLines(parsedLines(MIXED.replace(/\n/g, "\r\n")), 1, PT_LIST)).toEqual(lf);
	});
});

describe("groupGroceryItems", () => {
	const items = consolidateGrocery(
		[
			row("cebola", "", 1, recipe("Sopa")),
			row("cebola", "", 1, recipe("Arroz")),
			row("arroz", "g", 200, recipe("Arroz")),
			row("pilhas", "", 4),
		],
		NO_CHECKS,
		{ locale: "pt-PT" },
	);

	it("groups by category in list order", () => {
		expect(groupGroceryItems(items, "category", "pt-PT").map((g) => g.name)).toEqual([
			"Frutas e legumes",
			"Massas e arroz",
			"Outros",
		]);
	});

	it("groups by recipe, an item under each recipe, manual items last", () => {
		const groups = groupGroceryItems(items, "recipe", "pt-PT");
		expect(groups.map((g) => [g.name, g.items.map((i) => i.name)])).toEqual([
			["Arroz", ["cebola", "arroz"]],
			["Sopa", ["cebola"]],
			["", ["pilhas"]],
		]);
	});
});

describe("formatGroceryAmount and export", () => {
	it("uses the locale's decimal separator", () => {
		expect(formatGroceryAmount(1.5, "kg", "pt-PT")).toBe("1,5 kg");
		expect(formatGroceryAmount(1.5, "kg", "en")).toBe("1.5 kg");
		expect(formatGroceryAmount(0.5, "c. chá", "pt-PT")).toBe("1/2 c. chá");
		expect(formatGroceryAmount(null, "", "pt-PT")).toBe("");
		expect(formatGroceryAmount(4, "dente", "pt-PT")).toBe("4 dentes");
		expect(formatGroceryAmount(1, "dente", "pt-PT")).toBe("1 dente");
		expect(formatGroceryAmount(1.5, "chávena", "pt-PT")).toBe("1 1/2 chávenas");
		expect(formatGroceryAmount(3, "cup", "en")).toBe("3 cups");
	});

	it("exports a grouped checklist with sentence-case names", () => {
		const items = consolidateGrocery(
			[row("grão de bico", "g", 400), row("batata", "kg", 1.5), row("sal", "", null)],
			new Map([[ingredientKey("sal", ""), { checked: true, by: null }]]),
			{ locale: "pt-PT" },
		);
		expect(exportGroceryList(items, "grouped", { locale: "pt-PT", includeChecked: true })).toBe(
			[
				"## Frutas e legumes",
				"- [ ] Batata (1,5 kg)",
				"",
				"## Leguminosas",
				"- [ ] Grão de bico (400 g)",
				"",
				"## Especiarias e temperos",
				"- [x] Sal",
			].join("\n"),
		);
		expect(exportGroceryList(items, "plain", { locale: "pt-PT", includeChecked: false })).toBe(
			"Batata (1,5 kg)\nGrão de bico (400 g)",
		);
	});
});
