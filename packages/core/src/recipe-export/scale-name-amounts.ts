/**
 * Dishdown (issue #1): a line with two amounts, "6 ovos + 2 gemas", parses as one ingredient whose
 * name holds the second amount ("ovos + 2 gemas"). The line keeps one grocery
 * key; on display and in a rescaled note, every amount after a separator is
 * scaled too.
 *
 * A separator is "+" in every locale, and the locale's word for "and" ("e",
 * "and") with spaces around it. It counts only when a number follows, so
 * "sal e pimenta" is never touched. Numbers are digits (spelled-out numbers do
 * not count) and may be a range ("2-3"). The noun is not put in the plural,
 * like the first amount's name.
 */
import { formatQuantity } from "../parser/quantity-format";
import { parseLeadingQuantity } from "../parser/quantity-parse";

export interface ScaleNameOptions {
	/** The recipe locale: chooses the word separator. */
	locale: string;
	/** Between the bounds of a range. Default "-". */
	rangeSeparator?: string;
	/** For a scaled decimal ("0,3"). Default ".". */
	decimalSeparator?: string;
}

/** The word for "and" by locale language. A locale without one has only "+". */
const AND_WORDS: Readonly<Record<string, string>> = { en: "and", pt: "e" };

function separatorPattern(locale: string): RegExp {
	const word = AND_WORDS[locale.split("-")[0]!.toLowerCase()];
	// "+" with or without spaces; the word only between spaces. A digit must follow.
	const alternatives = word ? `\\s*\\+\\s*|\\s+${word}\\s+` : `\\s*\\+\\s*`;
	return new RegExp(`(?:${alternatives})(?=\\d)`, "giu");
}

/** `unit`: the word after the number, so a metric unit ("g", "kg", "ml") gets decimals, not fractions. */
function format(n: number, unit: string, decimalSeparator: string): string {
	const text = formatQuantity(n, unit);
	return decimalSeparator === "." ? text : text.replace(/(\d)\.(\d)/g, `$1${decimalSeparator}$2`);
}

/** `text` with every amount that follows a separator multiplied. */
export function scaleNameAmounts(text: string, multiplier: number, options: ScaleNameOptions): string {
	if (multiplier === 1 || !(multiplier > 0)) return text;
	const rangeSeparator = options.rangeSeparator ?? "-";
	const decimalSeparator = options.decimalSeparator ?? ".";
	const pattern = separatorPattern(options.locale);
	let out = "";
	let from = 0;
	let match: RegExpExecArray | null;
	while ((match = pattern.exec(text)) !== null) {
		const start = match.index + match[0].length;
		// The tail starts with a digit; the parse trims its end ("\r" of a CRLF line).
		const tail = text.slice(start).trimEnd();
		const q = parseLeadingQuantity(tail, undefined);
		if (q.quantity === null) continue;
		// The number's text is what the parse consumed, without the space after it.
		const consumed = tail.slice(0, tail.length - q.rest.length).trimEnd();
		const unit = /^\S+/.exec(q.rest.trimStart())?.[0].toLowerCase() ?? "";
		const high = format(q.quantity * multiplier, unit, decimalSeparator);
		const low = q.min !== undefined ? format(q.min * multiplier, unit, decimalSeparator) : "";
		out += text.slice(from, start) + (low && low !== high ? `${low}${rangeSeparator}${high}` : high);
		from = start + consumed.length;
		pattern.lastIndex = from;
	}
	return out + text.slice(from);
}
