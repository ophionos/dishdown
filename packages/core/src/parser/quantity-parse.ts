// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Parses the leading quantity token from an ingredient string, handling integers,
 * decimals, ASCII fractions, mixed numbers, Unicode vulgar fractions, and ranges
 * ("2-3", "1/2 - 3/4", "3 to 4"). A range reports its upper bound as `quantity`
 * and its lower bound as `min`, so callers that only know about one number keep
 * working and simply see the larger amount.
 */
import { UNICODE_FRACTIONS, UNICODE_FRACTION_PATTERN } from "./quantity-fractions";
import type { NumeralTable } from "./vocabulary";
import { normalisePhrase } from "./phrase-normalise";
import { decimalSeparatorFor } from "./decimal-locale";

export interface QuantityResult {
	quantity: number | null;
	rest: string;
	/** Lower bound when the amount was written as a range; absent otherwise. */
	min?: number;
}

// "-", en dash, em dash, or the word "to" (which needs spaces on both sides so
// it cannot eat the start of a word like "tomatoes").
const RANGE_SEPARATOR = /^\s*(?:[-\u2013\u2014]|\bto\b)\s*/i;

/**
 * Dishdown (#198): the locale's own word between the numbers of a range ("2 a 3
 * dentes"), by locale language. A small table, not a field of RecipeLocale: the
 * browser scales second amounts with this parser and does not load the vocabulary.
 */
const RANGE_WORDS: Readonly<Record<string, RegExp>> = { pt: /^a\s+/i };

/**
 * Dishdown (#197): the canonical units whose amounts reach a thousand in a recipe.
 * Only before one of these is a separator with three digits a thousands separator:
 * "1.500 g" is 1500 g in pt-PT, but "1.500 kg" is 1.5 kg written with a point.
 */
export const THOUSANDS_UNITS: ReadonlySet<string> = new Set(["g", "mg", "ml"]);

// One to three digits with no leading zero, a separator and exactly three digits.
const MAYBE_THOUSANDS = /(?<![\d.,])[1-9]\d{0,2}[.,]\d{3}(?![.,]?\d)/;
const THOUSANDS: Readonly<Record<string, RegExp>> = {
	".": /^([1-9]\d{0,2})\.(\d{3})(?![.,]?\d)(.*)/,
	",": /^([1-9]\d{0,2}),(\d{3})(?![.,]?\d)(.*)/,
};

const FRACTION_SLASH = /[/⁄]/;

function tryAsciiFraction(token: string): number | null {
	const parts = token.split(FRACTION_SLASH);
	if (parts.length !== 2) return null;
	const num = parseFloat(parts[0]!);
	const den = parseFloat(parts[1]!);
	if (isNaN(num) || isNaN(den) || den === 0) return null;
	return num / den;
}

/** `thousands`: the separator that groups digits here, or null when every separator is a decimal mark. */
function parseSingleQuantity(trimmed: string, thousands: string | null): QuantityResult {
	// "a" or "an" followed by a space
	if (/^an?\s+\S/i.test(trimmed)) {
		return { quantity: 1, rest: trimmed.replace(/^an?\s+/i, "") };
	}

	// whole number + unicode fraction with no space e.g. "2½"
	const unicodeMixed = trimmed.match(
		new RegExp(`^(\\d+)(${UNICODE_FRACTION_PATTERN.source})(.*)$`)
	);
	if (unicodeMixed) {
		const whole = parseInt(unicodeMixed[1]!, 10);
		const frac = UNICODE_FRACTIONS[unicodeMixed[2]!] ?? 0;
		return { quantity: whole + frac, rest: unicodeMixed[3]!.trim() };
	}

	// whole number, a space, then a unicode fraction e.g. "1 ½". RecipeMD writes
	// mixed amounts this way. Without this the "1" was taken alone and the "½"
	// stayed at the front of the ingredient name ("½ cups panko").
	const unicodeSpaced = trimmed.match(
		new RegExp(`^(\\d+)\\s+(${UNICODE_FRACTION_PATTERN.source})(.*)$`)
	);
	if (unicodeSpaced) {
		const whole = parseInt(unicodeSpaced[1]!, 10);
		const frac = UNICODE_FRACTIONS[unicodeSpaced[2]!] ?? 0;
		return { quantity: whole + frac, rest: unicodeSpaced[3]!.trim() };
	}

	// standalone unicode fraction with no preceding whole number
	const unicodeOnly = trimmed.match(
		new RegExp(`^(${UNICODE_FRACTION_PATTERN.source})(.*)$`)
	);
	if (unicodeOnly) {
		const frac = UNICODE_FRACTIONS[unicodeOnly[1]!] ?? null;
		if (frac !== null) return { quantity: frac, rest: unicodeOnly[2]!.trim() };
	}

	// mixed number "1 1/2"
	const mixedAscii = trimmed.match(/^(\d+)\s+(\d+[/⁄]\d+)(.*)/);
	if (mixedAscii) {
		const frac = tryAsciiFraction(mixedAscii[2]!);
		if (frac !== null) {
			return { quantity: parseInt(mixedAscii[1]!, 10) + frac, rest: mixedAscii[3]!.trim() };
		}
	}

	// simple ASCII fraction "1/2"
	const asciiOnly = trimmed.match(/^(\d+[/⁄]\d+)(.*)/);
	if (asciiOnly) {
		const frac = tryAsciiFraction(asciiOnly[1]!);
		if (frac !== null) return { quantity: frac, rest: asciiOnly[2]!.trim() };
	}

	const grouped = thousands === null ? null : THOUSANDS[thousands]?.exec(trimmed);
	if (grouped) return { quantity: parseInt(grouped[1]! + grouped[2]!, 10), rest: grouped[3]!.trim() };

	// Plain decimal or integer. Both "." and "," divide a decimal, and the leading
	// digit is optional, so ".5 teaspoon" and "1,5 kg" are amounts rather than the
	// start of an ingredient name. A comma is only a divider between digits, never
	// after them, so "2, peeled" keeps its trailing note.
	const plain = trimmed.match(/^(\d*[.,]\d+|\d+)(.*)/);
	if (plain) {
		return { quantity: parseFloat(plain[1]!.replace(",", ".")), rest: plain[2]!.trim() };
	}

	return { quantity: null, rest: trimmed };
}

/** Longest-first, so "um quarto" (0.25) is preferred to a bare "um" (1). */
function consumeNumeral(text: string, numerals: NumeralTable | undefined): QuantityResult | null {
	if (!numerals || numerals.forms.size === 0) return null;

	const words: { text: string; end: number }[] = [];
	const pattern = /\S+/g;
	let match: RegExpExecArray | null;
	while (words.length < numerals.maxWords && (match = pattern.exec(text)) !== null) {
		words.push({ text: match[0], end: match.index + match[0].length });
	}

	for (let count = words.length; count >= 1; count--) {
		const phrase = normalisePhrase(words.slice(0, count).map((w) => w.text).join(" "));
		const value = numerals.forms.get(phrase);
		if (value === undefined) continue;
		// A numeral with nothing after it is a name, not an amount ("um" alone).
		// Test the real remainder: `words` is capped at maxWords, so its length
		// says nothing about whether the line continues.
		const rest = text.slice(words[count - 1]!.end).trim();
		if (rest) return { quantity: value, rest };
	}

	return null;
}

/** What the text after the first number starts with, when that can join a range. */
function rangeSeparator(trimmed: string, rest: string, locale: string): string | null {
	const sep = RANGE_SEPARATOR.exec(rest);
	if (sep) return sep[0];
	const word = RANGE_WORDS[locale.split("-")[0]!.toLowerCase()]?.exec(rest);
	// The word needs a space before it too; `rest` has lost it.
	return word && /\s$/.test(trimmed.slice(0, trimmed.length - rest.length)) ? word[0] : null;
}

/** Dishdown: how the language of the text writes numbers. Every field is required. */
export interface NumberLanguage {
	/**
	 * The locale's table (`vocabularyFor(options).numerals`), or `undefined` on purpose
	 * where spelled-out numbers must not count. The plugin made it optional, so a caller
	 * that forgot it silently parsed digits only.
	 */
	numerals: NumeralTable | undefined;
	/** The recipe locale: chooses the word that joins a range, and the thousands separator. */
	locale: string;
	/**
	 * The canonical unit that the text after the amount starts with, or "". Only an
	 * amount in one of THOUSANDS_UNITS can have a thousands separator (#197).
	 */
	unitAfter: (rest: string) => string;
}

export function parseLeadingQuantity(input: string, language: NumberLanguage): QuantityResult {
	const trimmed = input.trim();
	// Spelled-out numbers are the locale counterpart of "a"/"an", and like them
	// they never start a range: "dois a tres" is not worth the false positives
	// a word separator would bring.
	const spelled = consumeNumeral(trimmed, language.numerals);
	if (spelled) return spelled;

	const plain = parseAmount(trimmed, language.locale, null);
	if (!MAYBE_THOUSANDS.test(trimmed)) return plain;
	const thousands = decimalSeparatorFor(language.locale) === "," ? "." : ",";
	const grouped = parseAmount(trimmed, language.locale, thousands);
	return THOUSANDS_UNITS.has(language.unitAfter(grouped.rest)) ? grouped : plain;
}

/** One number or a range, in digits. */
function parseAmount(trimmed: string, locale: string, thousands: string | null): QuantityResult {
	const first = parseSingleQuantity(trimmed, thousands);
	// "a"/"an" is a word, not a digit, so "a to b" must not read as a range.
	if (first.quantity === null || /^an?\s/i.test(trimmed)) return first;

	const sep = rangeSeparator(trimmed, first.rest, locale);
	if (sep === null) return first;

	// Only a range when a real number follows the separator. That keeps
	// "2-inch piece ginger" and "1 to taste" from being misread: the text after
	// the separator has no leading number, so the first parse stands.
	const tail = first.rest.slice(sep.length);
	const second = parseSingleQuantity(tail, thousands);
	if (second.quantity === null || /^an?\s/i.test(tail)) return first;
	// A descending pair is not a range ("5-1"), and a trailing "-" or "/" means
	// this was part of a longer token such as "1-2-3 sauce". A following digit is
	// fine: "2-3 12 oz cans" is a range of 12 oz cans.
	if (second.quantity < first.quantity || /^[-/]/.test(second.rest)) return first;

	if (second.quantity === first.quantity) return { quantity: first.quantity, rest: second.rest };
	return { quantity: second.quantity, min: first.quantity, rest: second.rest };
}
