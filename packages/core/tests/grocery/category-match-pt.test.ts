// Dishdown tests for the locale tables, whole-word matching and the pt-PT
// grocery categories. The names come from the real pt-PT corpus (DESIGN.md §12).
import { describe, it, expect } from "vitest";
import { categorize, categoryTable, dictionaryCategory, foldForCategory } from "../../src/grocery/category-match";

const pt = (name: string) => dictionaryCategory(name, "pt-PT");

describe("categorize: locale", () => {
	it("requires a known locale", () => {
		expect(() => categorize("cebola", { locale: "xx" })).toThrow(/locale "xx"/);
	});

	it("uses each locale's own category names", () => {
		expect(categorize("xyzzy", { locale: "en" })).toBe("Other");
		expect(categorize("xyzzy", { locale: "pt-PT" })).toBe("Outros");
		expect(categorize("cebola", { locale: "pt-PT", source: "tag" })).toBe("Outros");
	});

	it("lists every keyword category in the order, with Other last", () => {
		for (const locale of ["en", "pt-PT"]) {
			const t = categoryTable(locale);
			expect(t.order.at(-1)).toBe(t.other);
			for (const c of Object.keys(t.keywords)) expect(t.order).toContain(c);
		}
	});
});

describe("whole-word matching (the plugin matched substrings)", () => {
	it("no longer finds English words inside pt-PT words", () => {
		expect(categorize("alecrim", { locale: "en" })).toBe("Other"); // was Alcohol ("ale")
		expect(pt("alecrim")).toBe("Ervas aromáticas");
		expect(pt("cogumelos champignon")).toBe("Frutas e legumes"); // was Meat ("ham")
		expect(pt("emb. de medalhões de pescada do cabo")).toBe("Peixaria"); // was Nuts & Seeds ("pecan")
	});

	it("keeps sal, salsa, salsichas and salmão apart", () => {
		expect(pt("sal")).toBe("Especiarias e temperos");
		expect(pt("salsa fresca")).toBe("Ervas aromáticas");
		expect(pt("salsichas frescas sem pele")).toBe("Charcutaria");
		expect(pt("lombos de salmão")).toBe("Peixaria");
	});

	it("folds accents, case and hyphens", () => {
		expect(foldForCategory("Couve‑Flor")).toBe("couve flor"); // U+2011
		expect(pt("brocolos")).toBe("Frutas e legumes");
		expect(pt("oregãos secos")).toBe("Especiarias e temperos");
		expect(pt("grão-de-bico cozido")).toBe("Leguminosas");
		expect(pt("grão de bico")).toBe("Leguminosas");
		expect(pt("noz-moscada")).toBe("Especiarias e temperos");
	});

	it("matches regular plurals", () => {
		expect(pt("limões")).toBe("Frutas e legumes");
		expect(pt("pães de centeio")).toBe("Padaria");
		expect(pt("nozes")).toBe("Frutos secos e sementes");
		expect(pt("tomates cherry")).toBe("Frutas e legumes");
		expect(pt("bifes de frango")).toBe("Talho");
		expect(categorize("tomatoes", { locale: "en" })).toBe("Produce");
		expect(categorize("blueberries", { locale: "en" })).toBe("Produce");
	});

	it("applies user overrides as whole words", () => {
		const overrides = [{ match: "sal", category: "Mine" }];
		expect(categorize("flor de sal", { locale: "pt-PT", overrides })).toBe("Mine");
		expect(categorize("salsa", { locale: "pt-PT", overrides })).toBe("Ervas aromáticas");
	});
});

describe("pt-PT: the longest keyword and the markers decide", () => {
	it("prefers a multi-word keyword over its parts", () => {
		expect(pt("feijão manteiga cozido")).toBe("Leguminosas");
		expect(pt("leite de coco")).toBe("Conservas");
		expect(pt("caldo de legumes")).toBe("Molhos e caldos");
		expect(pt("caldo de galinha")).toBe("Molhos e caldos");
		expect(pt("molho de tomate")).toBe("Molhos e caldos");
		expect(pt("massa folhada")).toBe("Padaria");
		expect(pt("massa pimentão")).toBe("Molhos e caldos");
		expect(pt("pimentão doce moído")).toBe("Especiarias e temperos");
		expect(pt("alho em pó")).toBe("Especiarias e temperos");
		expect(pt("bebida vegetal de aveia")).toBe("Laticínios e ovos");
		expect(pt("batata-doce palha")).toBe("Aperitivos");
	});

	it("puts frozen and canned goods in their aisle", () => {
		expect(pt("ervilhas congeladas")).toBe("Congelados");
		expect(pt("ervilhas")).toBe("Frutas e legumes");
		expect(pt("cogumelos enlatados")).toBe("Conservas");
		expect(pt("atum de conserva em água/ao natural")).toBe("Conservas");
		expect(pt("tomate de conserva")).toBe("Conservas");
	});

	it("does not treat a bunch (molho) as a sauce", () => {
		expect(pt("molho de espargos")).toBe("Frutas e legumes");
		expect(pt("molho de coentros")).toBe("Ervas aromáticas");
		expect(pt("para o molho")).toBe("Outros");
	});
});
