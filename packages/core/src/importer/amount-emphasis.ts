/**
 * RecipeMD amount emphasis for new notes (#97): "200 g de aveia" becomes
 * "*200 g* de aveia", the shape of the household's notes
 * (docs/architecture.md § "Recipe note shape").
 *
 * The line is split, never rebuilt from the parser output: the amount span and
 * the rest keep their bytes, and only the two `*` are added. The span is a
 * leading number in digits (or a range or a fraction), plus a recognised unit
 * when one follows. A spelled-out number ("uma cebola") stays plain. When the
 * changed line would not parse to the same amount, unit and name, the line is
 * returned unchanged.
 */
import { consumeUnit, parseIngredientLine, type IngredientParserOptions } from "../parser/ingredient-parse";
import { parseLeadingQuantity } from "../parser/quantity-parse";

// The span must start with a digit or a fraction character, so "a cup" stays plain.
const NUMBER_START = /^[\d¼-¾⅐-⅞]/;

export function emphasiseAmount(item: string, options: IngredientParserOptions): string {
	const cr = item.endsWith("\r") ? "\r" : "";
	const body = cr ? item.slice(0, -1) : item;
	if (!NUMBER_START.test(body) || body.includes("*")) return item;

	// Digits only: spelled-out numerals are not emphasised.
	const { quantity, rest } = parseLeadingQuantity(body, {
		numerals: undefined,
		locale: options.locale,
		unitAfter: (after) => consumeUnit(after, options).unit,
	});
	if (quantity === null || !rest) return item;
	const trimmed = body.trimEnd();
	if (!trimmed.endsWith(rest)) return item;
	let end = trimmed.length - rest.length;

	// consumeUnit reads NFC text; only measure offsets in text that already is.
	if (rest === rest.normalize("NFC")) {
		const { unit, remaining } = consumeUnit(rest, options);
		if (unit) end += rest.length - remaining.length;
	}
	const span = body.slice(0, end).replace(/[\s,;:]+$/, "");
	if (!span) return item;
	const out = `*${span}*${body.slice(span.length)}${cr}`;

	const before = parseIngredientLine(item, options);
	const after = parseIngredientLine(out, options);
	if (!before || !after) return item;
	if (before.quantity !== after.quantity || before.unit !== after.unit || before.name !== after.name) return item;
	return out;
}
