// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import { describe, it, expect } from "vitest";
import { extractQualifiers } from "../../src/parser/ingredient-qualifiers";
import { compileQualifierTable } from "../../src/parser/vocabulary";
import { parseIngredientLine } from "../../src/parser/ingredient-parse";
import type { IngredientParserOptions } from "../../src/parser/ingredient-parse";

const PT_QUALIFIERS = compileQualifierTable("pt-PT");
const PT: IngredientParserOptions = { locale: "pt-PT" };

describe("extractQualifiers", () => {
	it("lifts size and preparation words out of the name", () => {
		expect(extractQualifiers("cebola picada", PT_QUALIFIERS)).toEqual({ name: "cebola", qualifiers: ["picada"] });
		expect(extractQualifiers("cebola média", PT_QUALIFIERS)).toEqual({ name: "cebola", qualifiers: ["média"] });
	});

	it("keeps variety words, which change what you buy", () => {
		expect(extractQualifiers("cebola roxa", PT_QUALIFIERS)).toEqual({ name: "cebola roxa", qualifiers: [] });
		expect(extractQualifiers("pimenta preta", PT_QUALIFIERS)).toEqual({ name: "pimenta preta", qualifiers: [] });
		expect(extractQualifiers("arroz integral", PT_QUALIFIERS)).toEqual({ name: "arroz integral", qualifiers: [] });
	});

	it("lifts a variety's qualifier while keeping the variety", () => {
		expect(extractQualifiers("cebola roxa picada", PT_QUALIFIERS)).toEqual({
			name: "cebola roxa",
			qualifiers: ["picada"],
		});
	});

	it("prefers the longest phrase", () => {
		expect(extractQualifiers("cenouras em cubos", PT_QUALIFIERS)).toEqual({ name: "cenouras", qualifiers: ["em cubos"] });
	});

	it("tidies separators left behind by a lifted qualifier", () => {
		expect(extractQualifiers("cebola roxa, picada", PT_QUALIFIERS).name).toBe("cebola roxa");
	});

	// "Chopped tomatoes" is a canned product in British English, a different
	// shelf from fresh tomatoes, so "chopped" is not an English qualifier.
	it("keeps chopped in an English name", () => {
		expect(extractQualifiers("chopped tomatoes", compileQualifierTable("en"))).toEqual({
			name: "chopped tomatoes",
			qualifiers: [],
		});
	});

	it("lifts English size and preparation words", () => {
		const en = compileQualifierTable("en");
		expect(extractQualifiers("large onion, finely sliced", en)).toEqual({
			name: "onion",
			qualifiers: ["large", "finely", "sliced"],
		});
		expect(extractQualifiers("garlic cloves, minced", en).name).toBe("garlic cloves");
		expect(extractQualifiers("grated ginger", en).name).toBe("ginger");
	});

	it("keeps English variety words", () => {
		const en = compileQualifierTable("en");
		expect(extractQualifiers("red onion", en).name).toBe("red onion");
		expect(extractQualifiers("baby spinach", en).name).toBe("baby spinach");
	});

	it("gives pt-PT none of the English words", () => {
		expect(extractQualifiers("large", PT_QUALIFIERS).name).toBe("large");
	});
});

describe("parseIngredientLine with qualifiers", () => {
	it("merges q.b. lines onto the bare ingredient and records it as a note", () => {
		const plain = parseIngredientLine("- sal", PT);
		const toTaste = parseIngredientLine("- sal q.b.", PT);
		expect(toTaste?.name).toBe(plain?.name);
		expect(toTaste?.note).toBe("q.b.");
	});

	it("keeps an existing parenthesised note alongside the lifted qualifier", () => {
		const parsed = parseIngredientLine("- *1* cebola picada (opcional)", PT);
		expect(parsed).toMatchObject({ quantity: 1, name: "cebola", note: "opcional, picada" });
	});

	it("does not merge a red onion into a plain one", () => {
		expect(parseIngredientLine("- *1* cebola roxa", PT)?.name).toBe("cebola roxa");
		expect(parseIngredientLine("- *1* cebola grande", PT)?.name).toBe("cebola");
	});

	// "q.b." used to be a unit as well as a qualifier, so the two orderings keyed
	// differently and the grocery list carried salt twice. Lifting a leading
	// qualifier also exposes the preposition behind it, which is why the name is
	// "sal" rather than "de sal".
	it("parses a to-taste modifier the same way in either position", () => {
		const trailing = parseIngredientLine("- sal q.b.", PT);
		const leading = parseIngredientLine("- q.b. de sal", PT);
		expect(trailing).toMatchObject({ quantity: null, unit: "", name: "sal", note: "q.b." });
		expect(leading).toMatchObject({ quantity: null, unit: "", name: "sal", note: "q.b." });
	});

	it("merges English to-taste and serving lines onto the bare ingredient", () => {
		const EN: IngredientParserOptions = { locale: "en" };
		expect(parseIngredientLine("- salt, to taste", EN)).toMatchObject({ quantity: null, name: "salt", note: "to taste" });
		expect(parseIngredientLine("- *1 tsp* salt", EN)?.name).toBe("salt");
		expect(parseIngredientLine("- fresh coriander, to serve", EN)?.name).toBe("fresh coriander");
		expect(parseIngredientLine("- *1* medium carrot, diced", EN)).toMatchObject({ quantity: 1, name: "carrot" });
		expect(parseIngredientLine("- *400 g* chopped tomatoes", EN)?.name).toBe("chopped tomatoes");
	});
});
