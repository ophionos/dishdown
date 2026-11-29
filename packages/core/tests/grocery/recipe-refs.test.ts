// Dishdown (#36): a recipe reference expands into the linked recipe's lines.
import { describe, it, expect } from "vitest";
import { expandRecipeRefs, MAX_REF_DEPTH, type RefRecipe } from "../../src/grocery/recipe-refs";
import { expandedContributionLines, recipeContributionLines } from "../../src/grocery/grocery-list";
import { parseIngredientLine, type IngredientParserOptions } from "../../src/parser/ingredient-parse";

const PT: IngredientParserOptions = { locale: "pt-PT" };
// Explicit arrow: map passes the index as a second argument.
const parse = (lines: string[]) => lines.map((l) => parseIngredientLine(l, PT));

function library(notes: Record<string, string[]>): (target: string) => RefRecipe | null {
	return (target) => {
		const lines = notes[target];
		return lines ? { id: `${target}.md`, title: target, lines: parse(lines) } : null;
	};
}

const names = (expanded: ReturnType<typeof expandRecipeRefs>) => expanded.map((e) => [e.parsed.name, e.factor, e.via]);

describe("expandRecipeRefs", () => {
	it("passes plain lines through at factor 1 and drops empty ones", () => {
		const out = expandRecipeRefs([...parse(["- *2* ovos", "- Sal q.b."]), null], library({}), { id: "A.md" });
		expect(names(out)).toEqual([["ovos", 1, null], ["sal", 1, null]]);
	});

	it("replaces a reference with the linked recipe's lines, times the batches", () => {
		const resolve = library({ "Molho holandês": ["- *200 g* manteiga", "- *3* gemas"] });
		const out = expandRecipeRefs(parse(["- *4* ovos", "- *½* [[Molho holandês]]"]), resolve, { id: "A.md" });
		expect(names(out)).toEqual([
			["ovos", 1, null],
			["manteiga", 0.5, "Molho holandês"],
			["gemas", 0.5, "Molho holandês"],
		]);
	});

	it("multiplies the batches of nested references and keeps the outer title as via", () => {
		const resolve = library({
			B: ["- *1* cebola", "- *2* [[C]]"],
			C: ["- *100 g* farinha"],
		});
		const out = expandRecipeRefs(parse(["- *½* [[B]]"]), resolve, { id: "A.md" });
		expect(names(out)).toEqual([["cebola", 0.5, "B"], ["farinha", 1, "B"]]);
	});

	it("keeps the line when the note is missing or the resolver finds no single note", () => {
		const out = expandRecipeRefs(parse(["- [[Nada]]"]), library({}), { id: "A.md" });
		expect(out).toHaveLength(1);
		expect(out[0]).toMatchObject({ factor: 1, via: null });
		expect(out[0]!.parsed.recipeRef).toEqual({ target: "Nada", batches: 1 });
	});

	it("keeps a line with a unit as a normal line", () => {
		const resolve = library({ "Molho holandês": ["- *200 g* manteiga"] });
		const out = expandRecipeRefs(parse(["- *150 g* [[Molho holandês]]"]), resolve, { id: "A.md" });
		expect(names(out)).toEqual([["[[molho holandês]]", 1, null]]);
	});

	it("keeps a reference to the recipe itself", () => {
		const out = expandRecipeRefs(parse(["- [[A]]"]), library({ A: ["- [[A]]"] }), { id: "A.md" });
		expect(names(out)).toEqual([["[[a]]", 1, null]]);
	});

	it("stops a cycle at the first reference back to a recipe on the path", () => {
		const resolve = library({ B: ["- *1* cebola", "- [[A]]"], A: ["- *1* alho", "- [[B]]"] });
		const out = expandRecipeRefs(parse(["- *2* [[B]]"]), resolve, { id: "A.md" });
		expect(names(out)).toEqual([["cebola", 2, "B"], ["[[a]]", 2, "B"]]);
	});

	it("expands one recipe twice when two references name it", () => {
		const resolve = library({ C: ["- *100 g* farinha"], B: ["- [[C]]"] });
		const out = expandRecipeRefs(parse(["- [[B]]", "- *2* [[C]]"]), resolve, { id: "A.md" });
		expect(names(out)).toEqual([["farinha", 1, "B"], ["farinha", 2, "C"]]);
	});

	it(`stops at a depth of ${MAX_REF_DEPTH} and keeps the deeper reference as a line`, () => {
		const notes: Record<string, string[]> = {};
		for (let i = 1; i <= MAX_REF_DEPTH + 2; i++) notes[`R${i}`] = [`- *${i}* sal`, `- [[R${i + 1}]]`];
		const out = expandRecipeRefs(parse(["- [[R1]]"]), library(notes), { id: "A.md" });
		expect(out.filter((e) => e.parsed.name === "sal")).toHaveLength(MAX_REF_DEPTH);
		expect(out.at(-1)!.parsed.recipeRef?.target).toBe(`R${MAX_REF_DEPTH + 1}`);
	});
});

describe("expandedContributionLines", () => {
	it("scales each line by the recipe factor times its own factor, and merges keys", () => {
		const resolve = library({ "Molho holandês": ["- *200 g* manteiga", "- *6* ovos + 2 gemas"] });
		const lines = parse(["- *50 g* manteiga", "- *½* [[Molho holandês]]"]);
		const out = expandedContributionLines(expandRecipeRefs(lines, resolve, { id: "A.md" }), 2, { locale: "pt-PT" });
		expect(out).toEqual([
			{ key: "manteiga|g", name: "manteiga", unit: "g", quantity: 300 },
			{ key: "ovos + 2 gemas|", name: "ovos + 2 gemas", unit: "", quantity: 6 },
		]);
	});

	it("gives the same lines as recipeContributionLines when nothing expands", () => {
		const lines = parse(["- *2* ovos", "- *1* ovo", "- *150 g* [[Molho holandês]]"]);
		expect(expandedContributionLines(expandRecipeRefs(lines, library({}), { id: "A.md" }), 1.5, { locale: "pt-PT" }))
			.toEqual(recipeContributionLines(lines, 1.5, { locale: "pt-PT" }));
	});
});
