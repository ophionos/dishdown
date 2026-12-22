// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import { describe, it, expect } from "vitest";
import { parseIngredientLine, consumeUnit, type IngredientParserOptions } from "../../src/parser/ingredient-parse";
import { BASE_LOCALE_ID } from "../../src/parser/locales";
import { ingredientKey } from "../../src/parser/ingredient-clean";

// Dishdown: the locale is required, so the tests that relied on the plugin's
// English default pass the base locale explicitly.
const EN: IngredientParserOptions = { locale: BASE_LOCALE_ID };

describe("consumeUnit", () => {
	it("recognizes a known unit synonym", () => {
		expect(consumeUnit("cups flour", EN)).toEqual({ unit: "cup", remaining: "flour" });
	});

	it("recognizes the two-word 'fluid ounces' form", () => {
		expect(consumeUnit("fluid ounces milk", EN)).toEqual({ unit: "fl oz", remaining: "milk" });
	});

	it("returns an empty unit when the leading token isn't a known unit", () => {
		expect(consumeUnit("large eggs", EN)).toEqual({ unit: "", remaining: "large eggs" });
	});

	it("matches custom aliases by longest prefix and lets them override built-ins", () => {
		const customSynonyms = "cuillère à soupe, c. à s. -> tbsp\nc. ->";
		expect(consumeUnit("cuillère à soupe moutarde", { ...EN, customSynonyms })).toEqual({ unit: "tbsp", remaining: "moutarde" });
		expect(consumeUnit("c. moutarde", { ...EN, customSynonyms })).toEqual({ unit: "", remaining: "moutarde" });
	});

	it("does not interpret an abbreviated c. as cup by default", () => {
		expect(consumeUnit("c. flour", EN)).toEqual({ unit: "", remaining: "c. flour" });
	});
});

describe("parseIngredientLine", () => {
	it("parses a full ingredient line with quantity, unit, and name", () => {
		expect(parseIngredientLine("2 cups flour", EN)).toEqual({
			quantity: 2,
			unit: "cup",
			name: "flour",
			note: null,
			tags: [],
			raw: "2 cups flour",
		});
	});

	it("parses quantity, unit, name, inline note, and tags together", () => {
		expect(parseIngredientLine("- 1 1/2 cups flour (sifted) #pantry", EN)).toEqual({
			quantity: 1.5,
			unit: "cup",
			name: "flour",
			note: "sifted",
			tags: ["pantry"],
			raw: "- 1 1/2 cups flour (sifted) #pantry",
		});
	});

	it("parses a name-only line with no quantity or unit", () => {
		expect(parseIngredientLine("salt to taste", EN)).toEqual({
			quantity: null,
			unit: "",
			name: "salt",
			note: "to taste",
			tags: [],
			raw: "salt to taste",
		});
	});

	it("strips 'of' after quantity and after unit", () => {
		expect(parseIngredientLine("2 cups of flour", EN)).toMatchObject({ name: "flour" });
	});

	it("supports a localized filler word and custom units", () => {
		expect(parseIngredientLine("1 cuillère à soupe de moutarde", {
		...EN,
		customSynonyms: "cuillère à soupe -> tbsp",
		fillerWord: "de",
	})).toMatchObject({ quantity: 1, unit: "tbsp", name: "moutarde" });
	});

	it("returns null for an empty or marker-only line", () => {
		expect(parseIngredientLine("", EN)).toBeNull();
		expect(parseIngredientLine("- ", EN)).toBeNull();
	});

	it("returns null when nothing but a quantity remains", () => {
		expect(parseIngredientLine("2", EN)).toBeNull();
	});
});

describe("consumeUnit with a locale table", () => {
	const PT: IngredientParserOptions = { locale: "pt-PT" };

	it("prefers the longest matching form", () => {
		expect(consumeUnit("colher de sopa azeite", PT)).toEqual({ unit: "c. sopa", remaining: "azeite" });
		expect(consumeUnit("colheres de sopa azeite", PT)).toEqual({ unit: "c. sopa", remaining: "azeite" });
	});

	it("matches abbreviations regardless of periods, accents or extra spaces", () => {
		expect(consumeUnit("c. sopa azeite", PT).unit).toBe("c. sopa");
		expect(consumeUnit("c.  sopa azeite", PT).unit).toBe("c. sopa");
		expect(consumeUnit("c. cha sal", PT).unit).toBe("c. chá");
		expect(consumeUnit("c. chá sal", PT).unit).toBe("c. chá");
	});

	it("does not read a lone Portuguese 'c.' as an English cup", () => {
		expect(consumeUnit("c. açúcar", PT)).toEqual({ unit: "", remaining: "c. açúcar" });
		expect(consumeUnit("c. sugar", EN).unit).toBe("");
	});

	it("still resolves multi-word English units without a special case", () => {
		expect(consumeUnit("fluid ounces milk", EN)).toEqual({ unit: "fl oz", remaining: "milk" });
	});

	it("parses a full Portuguese ingredient line", () => {
		expect(parseIngredientLine("- *2* dentes de alho", PT)).toMatchObject({ quantity: 2, unit: "dente", name: "alho" });
		expect(parseIngredientLine("- *1 c. sopa* azeite", PT)).toMatchObject({ quantity: 1, unit: "c. sopa", name: "azeite" });
	});
});

describe("parseIngredientLine: trailing periods and separators after units", () => {
	it.each([
		["2 tbsp. sugar", 2, "tbsp", "sugar"],
		["1 lb. ground beef", 1, "lb", "ground beef"],
		["2 oz. cheese", 2, "oz", "cheese"],
		["1 l. milk", 1, "l", "milk"],
	])("parses %s with its unit", (line, quantity, unit, name) => {
		expect(parseIngredientLine(line, EN)).toMatchObject({ quantity, unit, name });
	});

	it("still does not treat 'c.' as cup", () => {
		expect(parseIngredientLine("1 c. flour", EN)).toMatchObject({ quantity: 1, unit: "", name: "c. flour" });
	});

	it("matches a custom period-terminated alias with a filler word", () => {
		expect(parseIngredientLine("2 c. à s. de sel", {
			...EN,
			customSynonyms: "c. à s. -> tbsp",
			fillerWord: "de",
		})).toMatchObject({ quantity: 2, unit: "tbsp", name: "sel" });
	});

	it("matches a custom abbreviation with a trailing period", () => {
		expect(parseIngredientLine("1 Essl. Zucker", { ...EN, customSynonyms: "essl. -> tbsp" }))
			.toMatchObject({ quantity: 1, unit: "tbsp", name: "zucker" });
	});

	it("drops a comma directly after the unit", () => {
		expect(parseIngredientLine("3 lbs, trimmed beef", EN)).toMatchObject({ quantity: 3, unit: "lb", name: "trimmed beef" });
	});
});

describe("filler word list, normalization and mapping parsing", () => {
	it("strips any word from a comma-separated filler list", () => {
		const options = { ...EN, fillerWord: "of, de, di" };
		expect(parseIngredientLine("2 cups of flour", options)).toMatchObject({ name: "flour" });
		expect(parseIngredientLine("2 cups de farine", options)).toMatchObject({ name: "farine" });
		expect(parseIngredientLine("2 cups di farina", options)).toMatchObject({ name: "farina" });
	});

	it("strips nothing when the filler list is empty", () => {
		expect(parseIngredientLine("2 cups of flour", { ...EN, fillerWord: "" })).toMatchObject({ name: "of flour" });
	});

	it("matches decomposed accents against a precomposed alias and vice versa", () => {
		const decomposed = "cuillère à soupe".normalize("NFD");
		const precomposed = "cuillère à soupe".normalize("NFC");
		expect(consumeUnit(`${decomposed} moutarde`, { ...EN, customSynonyms: `${precomposed} -> tbsp` }))
			.toEqual({ unit: "tbsp", remaining: "moutarde" });
		expect(consumeUnit(`${precomposed} moutarde`, { ...EN, customSynonyms: `${decomposed} -> tbsp` }))
			.toEqual({ unit: "tbsp", remaining: "moutarde" });
	});

	it("keeps everything after the first arrow as the canonical unit", () => {
		expect(consumeUnit("foo bar", { ...EN, customSynonyms: "foo -> bar -> baz" })).toEqual({ unit: "bar -> baz", remaining: "bar" });
	});
});


describe("ranges and second measures", () => {
	it("parses the examples from the feature request", () => {
		expect(parseIngredientLine("2-3 bananas", EN)).toMatchObject({ quantity: 3, quantityMin: 2, name: "bananas" });
		expect(parseIngredientLine("3 to 4 large eggs", EN)).toMatchObject({ quantity: 4, quantityMin: 3, name: "eggs" });
		expect(parseIngredientLine("1/2 - 3/4 tsp sea salt", EN)).toMatchObject({ quantity: 0.75, quantityMin: 0.5, unit: "tsp", name: "sea salt" });
		expect(parseIngredientLine("125 g / 4 oz rice sticks", EN)).toMatchObject({ quantity: 125, unit: "g", alt: { quantity: 4, unit: "oz" }, name: "rice sticks" });
		expect(parseIngredientLine("8 cups|1892 ml water", EN)).toMatchObject({ quantity: 8, unit: "cup", alt: { quantity: 1892, unit: "ml" }, name: "water" });
		expect(parseIngredientLine("1 ½ cups panko", EN)).toMatchObject({ quantity: 1.5, unit: "cup", name: "panko" });
	});

	it("leaves plain ingredients free of the optional fields", () => {
		const parsed = parseIngredientLine("2 cups flour", EN);
		expect(parsed).not.toHaveProperty("quantityMin");
		expect(parsed).not.toHaveProperty("alt");
	});

	it("does not treat a slash without a number and unit as a second measure", () => {
		expect(parseIngredientLine("2 cups / some note", EN)).toMatchObject({ unit: "cup", name: "/ some note" });
		expect(parseIngredientLine("1/2 cup sugar", EN)).toMatchObject({ quantity: 0.5, unit: "cup", name: "sugar" });
	});

	it("matches a custom unit synonym on the second measure", () => {
		const options = { ...EN, customSynonyms: "cuillère à soupe, cas -> tbsp" };
		expect(parseIngredientLine("1 cup / 2 cuillère à soupe de moutarde", { ...options, fillerWord: "de" }))
			.toMatchObject({ unit: "cup", alt: { quantity: 2, unit: "tbsp" }, name: "moutarde" });
	});

	it("strips the filler word after a range and a second measure", () => {
		const options = { ...EN, fillerWord: "of, de" };
		expect(parseIngredientLine("2-3 cups of flour", options)).toMatchObject({ quantity: 3, quantityMin: 2, name: "flour" });
		expect(parseIngredientLine("125 g / 4 oz de riz", options)).toMatchObject({ alt: { quantity: 4, unit: "oz" }, name: "riz" });
	});
});

describe("preserveNameCase option", () => {
	it("lowercases names by default and keeps casing when enabled", () => {
		expect(parseIngredientLine("2 Eier", EN)?.name).toBe("eier");
		expect(parseIngredientLine("2 Eier", { ...EN, preserveNameCase: true })?.name).toBe("Eier");
	});
});

// Dishdown: CRLF case (CLAUDE.md trap). A line split out of a CRLF note keeps
// its trailing "\r". The parse must not carry it into the name or the unit;
// `raw` keeps the line exactly as given.
describe("parseIngredientLine on a line from a CRLF note", () => {
	it("parses the line and keeps the CR only in raw", () => {
		const PT: IngredientParserOptions = { locale: "pt-PT" };
		expect(parseIngredientLine("- *2* dentes de alho\r", PT)).toEqual({
			quantity: 2, unit: "dente", name: "alho", note: null, tags: [], raw: "- *2* dentes de alho\r",
		});
		expect(parseIngredientLine("- Sal q.b. #tempero\r", PT)).toMatchObject({ unit: "", name: "sal", note: "q.b.", tags: ["tempero"] });
	});
});

// Dishdown (#36): an ingredient whose name is one wiki-link is a reference to
// another recipe. No amount is one batch; a bare number is that many batches.
// A unit (mass, volume, a count noun) needs a yield the notes do not have, so
// that line stays a normal ingredient.
describe("parseIngredientLine: recipe references", () => {
	const PT: IngredientParserOptions = { locale: "pt-PT" };
	const ref = (line: string) => parseIngredientLine(line, PT)?.recipeRef;

	it("reads a bare wiki-link as one batch", () => {
		expect(ref("- [[Molho holandês]]")).toEqual({ target: "Molho holandês", batches: 1 });
	});

	it("reads a bare number as that many batches", () => {
		expect(ref("- *½* [[Molho holandês]]")).toEqual({ target: "Molho holandês", batches: 0.5 });
		expect(ref("- *2* [[Molho holandês]]")).toEqual({ target: "Molho holandês", batches: 2 });
		expect(ref("- 1,5 [[Molho holandês]]")).toEqual({ target: "Molho holandês", batches: 1.5 });
	});

	it("takes the upper bound of a range, as every list amount does", () => {
		expect(ref("- *1-2* [[Molho holandês]]")).toEqual({ target: "Molho holandês", batches: 2 });
	});

	it("keeps the target of an alias, a path and a heading link", () => {
		expect(ref("- *2* [[Molho holandês|molho]]")).toEqual({ target: "Molho holandês", batches: 2 });
		expect(ref("- [[Molhos/Molho holandês]]")).toEqual({ target: "Molhos/Molho holandês", batches: 1 });
		expect(ref("- [[Molho holandês#Passos]]")).toEqual({ target: "Molho holandês", batches: 1 });
	});

	it("keeps a note in parentheses as the note", () => {
		const p = parseIngredientLine("- [[Molho holandês]] (caseiro)", PT);
		expect(p?.recipeRef).toEqual({ target: "Molho holandês", batches: 1 });
		expect(p?.note).toBe("caseiro");
	});

	it("does not make a reference of a line with a unit", () => {
		const p = parseIngredientLine("- *150 g* [[Molho holandês]]", PT);
		expect(p?.unit).toBe("g");
		expect(p?.quantity).toBe(150);
		expect(p?.recipeRef).toBeUndefined();
	});

	it("does not make a reference of a link inside other text, an embed or a zero amount", () => {
		expect(ref("- [[Molho holandês]] ou natas")).toBeUndefined();
		expect(ref("- Natas ou [[Molho holandês]]")).toBeUndefined();
		expect(ref("- ![[molho.jpg]]")).toBeUndefined();
		expect(ref("- *0* [[Molho holandês]]")).toBeUndefined();
		expect(ref("- [Molho](molho.md)")).toBeUndefined();
	});

	it("leaves the field off a plain ingredient", () => {
		expect(parseIngredientLine("- *2* ovos", PT)).not.toHaveProperty("recipeRef");
	});

	it("keeps the grocery key of a reference line as it was", () => {
		const p = parseIngredientLine("- *150 g* [[Molho holandês|molho]]", PT)!;
		expect(ingredientKey(p.name, p.unit)).toBe("molho|g");
	});

	it("reads a reference from a CRLF note", () => {
		expect(ref("- *½* [[Molho holandês]]\r")).toEqual({ target: "Molho holandês", batches: 0.5 });
		expect(ref("- [[Molho holandês|molho]]\r")).toEqual({ target: "Molho holandês", batches: 1 });
	});
});

describe("parseIngredientLine: a pt-PT range with \"a\" (#198)", () => {
	const pt = { locale: "pt-PT" };

	it.each(["", "\r"])("reads the range, the unit and the name (line end %j)", (eol) => {
		for (const line of ["- 2 a 3 dentes de alho", "- *2 a 3 dentes* de alho"]) {
			expect(parseIngredientLine(line + eol, pt)).toMatchObject({ quantity: 3, quantityMin: 2, unit: "dente", name: "alho" });
		}
	});

	it("reads it in a second measure", () => {
		expect(parseIngredientLine("- 1 lata / 200 a 250 g de atum", pt)).toMatchObject({
			quantity: 1, unit: "lata", alt: { quantity: 250, quantityMin: 200, unit: "g" }, name: "atum",
		});
	});
});

describe("parseIngredientLine: a thousands separator (#197)", () => {
	const pt = { locale: "pt-PT" };

	it.each(["", "\r"])("reads it before a unit word of the locale (line end %j)", (eol) => {
		for (const line of ["- 1.000 g de farinha", "- *1.000 g* de farinha", "- 1.000 gramas de farinha", "- 1.000 gr. farinha"]) {
			expect(parseIngredientLine(line + eol, pt)).toMatchObject({ quantity: 1000, unit: "g", name: "farinha" });
		}
	});

	it("reads it in a second measure", () => {
		expect(parseIngredientLine("- 1 kg / 1.000 g de farinha", pt)).toMatchObject({ quantity: 1, unit: "kg", alt: { quantity: 1000, unit: "g" } });
	});

	it("follows the user's unit words", () => {
		expect(parseIngredientLine("- 1.000 gramitas de sal", { ...pt, customSynonyms: "gramitas -> g" })).toMatchObject({ quantity: 1000, unit: "g" });
	});
});
