/**
 * US measures to metric, once, when a recipe is imported (#37). The note then
 * holds metric and the page and the list never convert on read.
 *
 * - Ingredients: cups and fluid ounces to ml, ounces and pounds to g. The
 *   original amount goes in parentheses after the line ("240 ml flour
 *   (1 cup)"); the parser reads it as a note, so the line still merges on the
 *   list. Tablespoons and teaspoons stay. There is no density table: volume
 *   stays volume and mass stays mass. A metric amount the line already gives
 *   ("1 cup (120 g) flour") is used in place of a computed one.
 * - Steps and notes: °F to °C, rounded to 5, with the original after it. Text
 *   that already gives a °C value is left alone.
 *
 * This module has its own small amount pattern. It does not use the parser's
 * vocabulary, so the baselines cannot move.
 */
import type { ExtractedRecipe, ImportedGroup } from "./recipe-extract-types";

const VULGAR: Record<string, number> = { "½": 1 / 2, "¼": 1 / 4, "¾": 3 / 4, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 1 / 8 };
const VULGAR_CLASS = "[½¼¾⅓⅔⅛]";
/** "1 1/2", "1/2", "1½", "1 ½", "½", "2.5", "2". */
const NUMBER = `(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:\\.\\d+)?(?:\\s?${VULGAR_CLASS})?|${VULGAR_CLASS})`;
const RANGE = `(${NUMBER})(?:\\s*(?:-|–|to)\\s*(${NUMBER}))?`;

interface UsUnit {
	pattern: string;
	metric: "ml" | "g";
	factor: number;
}

// Longest first: "fl oz" before "oz". A unit must end at a word end (a
// lookahead, not \b, so the pattern stays safe with any following letter).
const UNITS: UsUnit[] = [
	{ pattern: "fl\\.?\\s*oz\\.?|fluid\\s+ounces?", metric: "ml", factor: 29.5735 },
	{ pattern: "cups?", metric: "ml", factor: 236.588 },
	{ pattern: "ounces?|oz\\.?", metric: "g", factor: 28.3495 },
	{ pattern: "pounds?|lbs?\\.?", metric: "g", factor: 453.592 },
];

const END = "(?![\\p{L}\\d])";
const LINE = new RegExp(
	`^(\\s*(?:[-*+]\\s+)?)${RANGE}\\s*(${UNITS.map((u) => u.pattern).join("|")})${END}\\s*(.*)$`,
	"iu",
);
/** A metric amount right after the US one: "(120 g)", "/ 240 ml", "(250g)". */
const GIVEN_METRIC = /^(?:\(\s*([\d.,]+\s*(?:g|kg|ml|l))\s*\)|\/\s*([\d.,]+\s*(?:g|kg|ml|l))(?![\p{L}\d]))\s*(.*)$/iu;

function toNumber(text: string): number {
	const t = text.trim();
	const mixed = /^(\d+)\s+(\d+)\/(\d+)$/.exec(t);
	if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
	const frac = /^(\d+)\/(\d+)$/.exec(t);
	if (frac) return Number(frac[1]) / Number(frac[2]);
	const vulgar = /^(\d*(?:\.\d+)?)\s?([½¼¾⅓⅔⅛])$/u.exec(t);
	if (vulgar) return (vulgar[1] ? Number(vulgar[1]) : 0) + VULGAR[vulgar[2]!]!;
	return Number(t);
}

/** Below 50: whole numbers; below 100: to 5; below 1000: to 10; then to 50. */
function roundMetric(value: number): number {
	const step = value < 50 ? 1 : value < 100 ? 5 : value < 1000 ? 10 : 50;
	return Math.max(1, Math.round(value / step) * step);
}

function unitFor(text: string): UsUnit {
	return UNITS.find((u) => new RegExp(`^(?:${u.pattern})$`, "iu").test(text))!;
}

/** One ingredient line in metric, or the line as it was. */
export function convertUsIngredient(text: string): string {
	// A CRLF line keeps its \r: `.` never matches it.
	const cr = text.endsWith("\r") ? "\r" : "";
	return convertLine(cr ? text.slice(0, -1) : text) + cr;
}

function convertLine(line: string): string {
	const m = LINE.exec(line);
	if (!m) return line;
	const [, lead, from, to, unitText, rawRest] = m as unknown as [string, string, string, string | undefined, string, string];
	let rest = rawRest.trim();
	// "2 (8 oz) packages": the amount in parentheses belongs to the package.
	if (rest === "" || /^\(/.test(rest) && !GIVEN_METRIC.test(rest)) return line;
	const original = line.slice(lead.length, line.length - rawRest.length).trim();
	let metric: string;
	const given = GIVEN_METRIC.exec(rest);
	if (given) {
		metric = (given[1] ?? given[2]!).trim();
		rest = given[3]!.trim();
		if (rest === "") return line;
	} else {
		const unit = unitFor(unitText);
		const low = roundMetric(toNumber(from) * unit.factor);
		const high = to === undefined ? null : roundMetric(toNumber(to) * unit.factor);
		metric = `${high === null ? low : `${low}-${high}`} ${unit.metric}`;
	}
	return `${lead}${metric} ${rest} (${original})`;
}

const FAHRENHEIT = /(\d{2,3})\s*(?:°|º|degrees?)\s*F(?:ahrenheit)?(?![\p{L}\d])|(\d{3})\s?F(?![\p{L}\d-])/giu;
const HAS_CELSIUS = /\d\s*(?:°|º)\s*C(?![\p{L}])|\d\s*degrees?\s*C(?:elsius)?(?![\p{L}])/iu;

/** °F in free text to °C, or the text as it was when it already gives °C. */
export function convertUsTemperatures(text: string): string {
	if (HAS_CELSIUS.test(text)) return text;
	return text.replace(FAHRENHEIT, (whole, withMark: string | undefined, bare: string | undefined) => {
		const f = Number(withMark ?? bare);
		// A bare "F" counts only for oven temperatures.
		if (bare !== undefined && (f < 150 || f > 550)) return whole;
		const c = Math.round(((f - 32) * 5) / 9 / 5) * 5;
		return `${c} °C (${f} °F)`;
	});
}

function mapGroups(groups: ImportedGroup[], fn: (item: string) => string): ImportedGroup[] {
	return groups.map((g) => ({ ...g, items: g.items.map((item) => fn(item)) }));
}

/** An imported recipe with its ingredients, steps and notes in metric. */
export function convertUsRecipe(recipe: ExtractedRecipe): ExtractedRecipe {
	return {
		...recipe,
		ingredientGroups: mapGroups(recipe.ingredientGroups, (line) => convertUsTemperatures(convertUsIngredient(line))),
		instructionGroups: mapGroups(recipe.instructionGroups, (line) => convertUsTemperatures(line)),
		notesGroups: mapGroups(recipe.notesGroups, (line) => convertUsTemperatures(line)),
	};
}
