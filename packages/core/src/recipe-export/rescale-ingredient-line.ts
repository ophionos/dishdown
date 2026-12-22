// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Rebuilds an ingredient markdown line with its quantity scaled by the
 * recipe's multiplier. Raw markdown text has no addressable "quantity"
 * substring to patch in place, so this parses the line and reformats it from
 * the parsed fields -- the same parse/scale/reformat tradeoff
 * ingredients-section.ts already makes for the on-screen DOM view when the
 * multiplier isn't 1 (original text nuance like custom spacing is lost, but
 * only when actually scaling; at multiplier 1 the raw line passes through
 * unchanged).
 *
 * A line with no quantity also passes through untouched, since there is nothing
 * for the multiplier to change and reformatting it would be pure loss.
 */
import type { ParsedIngredient } from "../types";
import { type IngredientParserOptions, parseIngredientLine, vocabularyFor } from "../parser/ingredient-parse";
import { normalisePhrase } from "../parser/phrase-normalise";
import { scaleAmount } from "../parser/ingredient-amount";
import { unitForAmount } from "../parser/locales/unit-plurals";
import { scaleNameAmounts } from "./scale-name-amounts";
import { scaleNumbers } from "../parser/ingredient-amount";
import { displayAmount, type UnitSystem } from "../units/convert";
import type { Density } from "../units/densities";

/** Dishdown (#130): show the amount in the reader's units. */
export interface AmountUnits {
	system: UnitSystem;
	/** The food's density, from `densityOf` on the server; null when unknown. */
	density: Density | null;
}

// Captures the bullet/number marker plus an optional task-list checkbox
// ("- [ ] ", "- [x] ", "1. [?] ") -- mirrors ingredient-clean.ts's
// stripListMarkers(), which strips the same two pieces, so a checked or
// unchecked checkbox survives the rebuild instead of collapsing to a plain bullet.
const LIST_MARKER_RE = /^(\s*(?:[-*+]|\d+\.)\s+(?:\[[ x?]\]\s*)?)/i;

/**
 * Recovers the preposition that joined a unit to its ingredient, which the parser
 * strips. Dropping it is harmless in English, where "4 cup flour" reads much like
 * "4 cups of flour", but "4 dente alho" is not a sentence in Portuguese, where the
 * "de" is mandatory. Only locale prepositions are restored, so English output is
 * unchanged.
 *
 * parsed.unit holds the canonical form rather than the spelling the recipe used
 * ("dentes" arrives as "dente"), so the joiner cannot be located by searching for
 * the unit. It is found by looking for a preposition sitting immediately in front
 * of the ingredient name instead.
 */
export function recoverJoiner(raw: string, parsed: ParsedIngredient, prepositions: readonly string[]): string {
	// With no unit there is no unit-to-name joint for a preposition to sit in, and
	// a leading "de" would belong to the name itself ("pão de ló").
	if (!parsed.unit || prepositions.length === 0) return "";

	const firstWord = normalisePhrase(parsed.name.split(/\s+/)[0] ?? "");
	if (!firstWord) return "";

	const haystack = normalisePhrase(raw);
	return prepositions.find((p) => haystack.includes(` ${normalisePhrase(p)} ${firstWord}`)) ?? "";
}

/**
 * Dishdown: the joiner for a parsed line, with the locale's prepositions. The
 * server calls this once per ingredient and sends the result to the browser,
 * so the client can scale with formatScaledIngredient and never needs the
 * vocabulary tables.
 */
export function ingredientJoiner(raw: string, parsed: ParsedIngredient, parserOptions: IngredientParserOptions): string {
	return recoverJoiner(raw, parsed, vocabularyFor(parserOptions).prepositions);
}

export interface ScaledIngredientOptions {
	/**
	 * The recipe locale, for the unit's plural ("4 dentes", "2 cups"). Required,
	 * so a caller cannot get the singular for every amount by forgetting it.
	 */
	locale: string;
	/** From ingredientJoiner, for example "de". Default "". */
	joiner?: string;
	/** Between the bounds of a range. Default "-", as in the rewritten line. */
	rangeSeparator?: string;
	/** Append the line's #tags. Default true, as in the rewritten line. */
	includeTags?: boolean;
	/** For a scaled decimal in the name's second amount ("0,3"). Default ".". */
	decimalSeparator?: string;
	/** The reader's units (#130). Default: as written. */
	units?: AmountUnits;
	/** The text replaces the amount in a note (#196): not rounded for display. Default false. */
	stored?: boolean;
}

/**
 * Dishdown: the scaled amount with its unit and second measure, without the
 * name: "4 dentes", "250 g / 8 oz", "1–2 folhas". The unit is in the number of
 * the scaled amount (the upper bound of a range). "" without a quantity.
 */
export function scaledAmountText(
	parsed: ParsedIngredient,
	multiplier: number,
	options: Pick<ScaledIngredientOptions, "locale" | "rangeSeparator" | "units" | "stored">,
): string {
	// Dishdown (#130): convert after scaling, so the unit fits the size (g or kg).
	if (options.units && options.units.system !== "as-written") {
		const converted = displayAmount({ ...scaleNumbers(parsed, multiplier), unit: parsed.unit }, options.units.system, { locale: options.locale, density: options.units.density });
		if (converted) {
			const shown: ParsedIngredient = { ...parsed, quantity: converted.quantity, unit: converted.unit };
			delete shown.alt;
			if (converted.quantityMin === undefined) delete shown.quantityMin;
			else shown.quantityMin = converted.quantityMin;
			return scaledAmountText(shown, 1, { locale: options.locale, ...(options.rangeSeparator === undefined ? {} : { rangeSeparator: options.rangeSeparator }) });
		}
	}
	// A range is rebuilt as "2-3" and a second measure as "/ 8 oz" so neither
	// is dropped or pushed into the name when the line is rescaled.
	const amount = scaleAmount(parsed, multiplier, options.rangeSeparator ?? "-", options.stored ?? false);
	const high = parsed.quantity !== null ? parsed.quantity * multiplier : null;
	const unit = unitForAmount(parsed.unit, high, options.locale);
	const altStr = amount.alt && parsed.alt
		? `/ ${amount.alt.text} ${unitForAmount(amount.alt.unit, parsed.alt.quantity * multiplier, options.locale)}`
		: "";
	return [amount.text, amount.text ? unit : parsed.unit, altStr].filter(Boolean).join(" ");
}

/**
 * Dishdown: the text of a parsed ingredient with every amount multiplied, with
 * no list marker: "3 dentes de alho (picados)". Extracted from
 * rescaleIngredientLine, which builds its line with this function, so the two
 * can never disagree. Numbers go through scaleAmount and formatQuantity.
 * Unlike rescaleIngredientLine, it also rebuilds at multiplier 1 and for a
 * line with no quantity; callers that want the author's text then should show
 * the original line.
 */
export function formatScaledIngredient(
	parsed: ParsedIngredient,
	multiplier: number,
	options: ScaledIngredientOptions,
): string {
	// Dishdown (#1): a second amount in the name ("ovos + 2 gemas") scales too.
	const name = scaleNameAmounts(parsed.name, multiplier, options);
	let line = [scaledAmountText(parsed, multiplier, options), options.joiner ?? "", name].filter(Boolean).join(" ");
	if (parsed.note) line += ` (${parsed.note})`;
	if (options.includeTags ?? true) {
		for (const tag of parsed.tags) line += ` #${tag}`;
	}
	return line;
}

// Dishdown: parserOptions is required (no silent English default).
export function rescaleIngredientLine(raw: string, multiplier: number, parserOptions: IngredientParserOptions): string {
	if (multiplier === 1) return raw;

	const parsed = parseIngredientLine(raw, parserOptions);
	if (!parsed || !parsed.name) return raw;

	// Nothing to scale means nothing to rewrite. Rebuilding regardless used to
	// reformat lines the multiplier never touched, which got much more visible once
	// qualifiers moved into the note: "- sal q.b." came back as "- sal (q.b.)".
	// Dishdown (#1): a second amount ("sal e 2 folhas de louro") is scaled in place,
	// so the rest of the line keeps the author's text.
	if (parsed.quantity === null) return scaleNameAmounts(raw, multiplier, { locale: parserOptions.locale });

	const markerMatch = raw.match(LIST_MARKER_RE);
	const marker = markerMatch ? markerMatch[1] : "- ";

	const joiner = ingredientJoiner(raw, parsed, parserOptions);
	return `${marker}${formatScaledIngredient(parsed, multiplier, { joiner, locale: parserOptions.locale })}`;
}
