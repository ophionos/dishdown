// Dishdown (#132): what "Mark as cooked" takes from pantry.md, and the write.
import { describe, it, expect } from "vitest";
import { planPantryUse, pantryUseEdits, type PantryUseRow } from "../../src/grocery/pantry-use";
import { takeFromPantry } from "../../src/grocery/pantry-edit";
import { parsePantry, PantryWriteError } from "../../src/grocery/pantry";
import type { ContributionLine } from "../../src/grocery/grocery-list";
import { ingredientKey } from "../../src/parser/ingredient-clean";
import type { IngredientParserOptions } from "../../src/parser/ingredient-parse";

const PT: IngredientParserOptions = { locale: "pt-PT" };
const EN: IngredientParserOptions = { locale: "en" };

const NOTE = [
	"# Despensa",
	"",
	"## Armário",
	"- Azeite",
	"- *1 kg* arroz",
	"- 2 latas de grão",
	"- *500 g* farinha",
	"- *1 kg* farinha",
	"- açúcar 1 kg",
	"",
	"```",
	"- *1 kg* sal",
	"```",
	"",
].join("\n");

function line(name: string, quantity: number | null, unit: string): ContributionLine {
	return { key: ingredientKey(name, unit), name, unit, quantity };
}

function plan(text: string, lines: ContributionLine[], options = PT): PantryUseRow[] {
	return planPantryUse(lines, parsePantry(text, options), []);
}

function take(text: string, lines: ContributionLine[], options = PT, kept: (r: PantryUseRow) => boolean = (r) => r.take !== null): string {
	return takeFromPantry(text, pantryUseEdits(plan(text, lines, options), kept), options);
}

describe("planPantryUse", () => {
	it("pairs an ingredient with the pantry line of its name that has an amount", () => {
		const rows = plan(NOTE, [line("arroz", 300, "g"), line("azeite", 2, "c. sopa"), line("sal", 10, "g"), line("ovos", 2, "")]);
		expect(rows).toEqual([
			{
				key: "arroz|g",
				name: "arroz",
				need: { quantity: 300, unit: "g" },
				line: { index: 4, text: "- *1 kg* arroz" },
				have: { quantity: 1, unit: "kg" },
				take: 0.3,
				left: 0.7,
			},
		]);
	});

	it("passes the rest to the next line of the name, in note order", () => {
		const rows = plan(NOTE, [line("farinha", 700, "g")]);
		expect(rows.map((r) => [r.line.index, r.take, r.left])).toEqual([
			[6, 500, 0],
			[7, 0.2, 0.8],
		]);
	});

	it("passes no rounding remainder to the next line when a line holds enough (#222)", () => {
		const lb = plan("- 2 lb farinha\n- 1000 g farinha\n", [line("farinha", 250, "g")]);
		expect(lb.map((r) => [r.line.index, r.take, r.left])).toEqual([[0, 0.551, 1.449]]);
		const kg = plan("- 2 kg farinha\r\n- 1000 g farinha\r\n", [line("farinha", 333.333, "g")]);
		expect(kg.map((r) => [r.line.index, r.take, r.left])).toEqual([[0, 0.333, 1.667]]);
		// The whole line, up to rounding.
		const whole = plan("- 0,551 lb farinha\n- 1000 g farinha\n", [line("farinha", 250, "g")]);
		expect(whole.map((r) => [r.line.index, r.take, r.left])).toEqual([[0, 0.551, 0]]);
	});

	it("does not take more than a line holds", () => {
		const rows = plan(NOTE, [line("arroz", 1.5, "kg")]);
		expect(rows.map((r) => [r.take, r.left])).toEqual([[1, 0]]);
	});

	it("marks units that do not convert, and takes nothing there", () => {
		const rows = plan(NOTE, [line("grão", 400, "g")]);
		expect(rows).toEqual([expect.objectContaining({ line: { index: 5, text: "- 2 latas de grão" }, take: null, left: null })]);
	});

	it("leaves out a line whose amount comes after the name, and a line in a code block", () => {
		expect(plan(NOTE, [line("açúcar", 100, "g"), line("sal", 5, "g")])).toEqual([]);
	});

	it("takes two ingredients of one name from one line in turn", () => {
		const rows = plan(NOTE, [line("arroz", 300, "g"), line("arroz", 0.5, "kg")]);
		expect(rows.map((r) => r.left)).toEqual([0.7, 0.2]);
		expect(pantryUseEdits(rows, () => true)).toEqual([{ line: { index: 4, text: "- *1 kg* arroz" }, left: 0.2 }]);
		expect(pantryUseEdits(rows, (r) => r.need.unit === "kg")).toEqual([{ line: { index: 4, text: "- *1 kg* arroz" }, left: 0.5 }]);
	});

	it("converts a volume to a weight with the food's density", () => {
		const rows = plan("- *1 kg* flour\n", [line("flour", 1, "cup")], EN);
		expect(rows[0]!.take).toBeGreaterThan(0.1);
		expect(rows[0]!.take).toBeLessThan(0.15);
	});
});

describe("takeFromPantry", () => {
	it("writes the new amount in the line's unit and decimal mark, and keeps everything else", () => {
		const out = take(NOTE, [line("arroz", 300, "g")]);
		expect(out).toBe(NOTE.replace("- *1 kg* arroz", "- *0,7 kg* arroz"));
	});

	it("removes a line that reaches zero, with its line break", () => {
		const out = take(NOTE, [line("farinha", 700, "g")]);
		expect(out).toBe(NOTE.replace("- *500 g* farinha\n", "").replace("- *1 kg* farinha", "- *0,8 kg* farinha"));
	});

	it("keeps the joiner and the unit's number of a line without emphasis", () => {
		const out = take(NOTE, [line("grão", 1, "lata")]);
		expect(out).toBe(NOTE.replace("- 2 latas de grão", "- 1 lata de grão"));
	});

	it("keeps CRLF line endings", () => {
		const crlf = NOTE.replace(/\n/g, "\r\n");
		const out = take(crlf, [line("farinha", 700, "g"), line("arroz", 300, "g")]);
		expect(out).toBe(crlf.replace("- *500 g* farinha\r\n", "").replace("- *1 kg* farinha", "- *0,8 kg* farinha").replace("- *1 kg* arroz", "- *0,7 kg* arroz"));
	});

	it("writes nothing for unchecked rows", () => {
		expect(take(NOTE, [line("arroz", 300, "g")], PT, () => false)).toBe(NOTE);
	});

	it("refuses a line that changed since it was read, and writes nothing", () => {
		const rows = plan(NOTE, [line("arroz", 300, "g"), line("farinha", 100, "g")]);
		const changed = NOTE.replace("- *500 g* farinha", "- *400 g* farinha");
		expect(() => takeFromPantry(changed, pantryUseEdits(rows, () => true), PT)).toThrow(PantryWriteError);
	});

	it.each([
		["- *12 kg* arroz", line("arroz", 40, "g"), "- *11,96 kg* arroz", PT],
		["- 12,5 kg de arroz", line("arroz", 20, "g"), "- 12,48 kg de arroz", PT],
		["- *1500 g* farinha", line("farinha", 0.5, "g"), "- *1499,5 g* farinha", PT],
		["- *1 lb* butter", line("butter", 450, "g"), "- *0.008 lb* butter", EN],
		["- *5 lb* flour", line("flour", 500, "g"), "- *3.898 lb* flour", EN],
		["- *2-3 kg* rice", line("rice", 40, "g"), "- *1.973-2.96 kg* rice", EN],
	])("does not round the amount it writes for display: %s (#196)", (before, need, after, options) => {
		expect(take(`${before}\r\n- sal\r\n`, [need], options)).toBe(`${after}\r\n- sal\r\n`);
	});

	it("loses nothing over many small takes (#196)", () => {
		let text = "- *12 kg* arroz\n";
		for (let i = 0; i < 100; i++) text = take(text, [line("arroz", 40, "g")]);
		expect(text).toBe("- *8 kg* arroz\n");
	});

	// Half of the line's own amount is taken; every word that is not the amount stays.
	it.each([
		["- 1 kg média cebola", "- 0,5 kg média cebola", PT],
		["- 2 médias cebolas", "- 1 médias cebolas", PT],
		["- 2 latas grandes de atum", "- 1 lata grandes de atum", PT],
		["- 500 g (congelado) espinafres", "- 250 g (congelado) espinafres", PT],
		["- 2 colheres de chá de chá", "- 1 c. chá de chá", PT],
		["- 500 g / 1 lb farinha (T55) #base", "- 250 g / 1/2 lb farinha (T55) #base", PT],
		["- 2 a 4 cebolas médias", "- 1-2 cebolas médias", PT],
		["- 1 kg **arroz**", "- 0,5 kg **arroz**", PT],
		["- [ ] 1 kg média cebola", "- [ ] 0,5 kg média cebola", PT],
		["- [x] *1 kg* arroz", "- [x] *0,5 kg* arroz", PT],
		["- *1 kg média* cebola", "- *0,5 kg média* cebola", PT],
		["- *2 latas de* atum", "- *1 lata de* atum", PT],
		["- 2 large eggs", "- 1 large eggs", EN],
		["- 500 g finely chopped onion", "- 250 g finely chopped onion", EN],
		["- 2 (400 g) cans tomatoes", "- 1 can (400 g) tomatoes", EN],
		["- 2 cups of cup noodles", "- 1 cup of cup noodles", EN],
	])("keeps the words between the amount and the name: %s (#218)", (before, after, options) => {
		const text = `${before}\r\n- sal\r\n`;
		const { parsed } = parsePantry(text, options)[0]!;
		const out = take(text, [line(parsed.name, parsed.quantity! / 2, parsed.unit)], options);
		expect(out).toBe(`${after}\r\n- sal\r\n`);
		const again = parsePantry(out, options)[0]!.parsed;
		expect([again.name, again.note, again.unit, again.quantity]).toEqual([parsed.name, parsed.note, parsed.unit, parsed.quantity! / 2]);
	});

	it("keeps a third as a fraction", () => {
		expect(take("- *1 cup* milk\n", [line("milk", 2 / 3, "cup")], EN)).toBe("- *1/3 cup* milk\n");
	});

	it("writes a US amount as a scaled recipe line does, with a fraction", () => {
		expect(take("- *2 lb* flour\n- 3 cups milk\n", [line("flour", 0.5, "lb"), line("milk", 1, "cup")], EN)).toBe("- *1 1/2 lb* flour\n- 2 cups milk\n");
	});
});
