/**
 * Dishdown (issue #1): a line with two amounts, "6 ovos + 2 gemas", parses as
 * one ingredient whose name holds the second amount ("ovos + 2 gemas"). The
 * line keeps one grocery key, made from the unscaled name. On display, in a
 * rescaled note and on the shopping list, every amount after a separator is
 * scaled too, and the list adds up the second amounts of merged rows.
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

/** One amount after a separator: its place in the text and its value. */
interface NameAmount {
	start: number;
	end: number;
	quantity: number;
	min: number | undefined;
	/** The lower-cased word after the number, for metric formatting. */
	unit: string;
}

function firstWord(text: string): string {
	return /^\S+/.exec(text.trimStart())?.[0].toLowerCase() ?? "";
}

function findAmounts(text: string, locale: string): NameAmount[] {
	const pattern = separatorPattern(locale);
	const found: NameAmount[] = [];
	let match: RegExpExecArray | null;
	while ((match = pattern.exec(text)) !== null) {
		const start = match.index + match[0].length;
		// The tail starts with a digit; the parse trims its end ("\r" of a CRLF line).
		const tail = text.slice(start).trimEnd();
		const q = parseLeadingQuantity(tail, { numerals: undefined, locale, unitAfter: firstWord });
		if (q.quantity === null) continue;
		// The number's text is what the parse consumed, without the space after it.
		const consumed = tail.slice(0, tail.length - q.rest.length).trimEnd();
		const unit = firstWord(q.rest);
		found.push({ start, end: start + consumed.length, quantity: q.quantity, min: q.min, unit });
		pattern.lastIndex = start + consumed.length;
	}
	return found;
}

/** `unit`: the word after the number, so a metric unit ("g", "kg", "ml") gets decimals, not fractions. */
function format(n: number, unit: string, decimalSeparator: string): string {
	const text = formatQuantity(n, unit);
	return decimalSeparator === "." ? text : text.replace(/(\d)\.(\d)/g, `$1${decimalSeparator}$2`);
}

function amountText(high: number, low: number | undefined, unit: string, rangeSeparator: string, decimalSeparator: string): string {
	const h = format(high, unit, decimalSeparator);
	const l = low !== undefined ? format(low, unit, decimalSeparator) : "";
	return l && l !== h ? `${l}${rangeSeparator}${h}` : h;
}

/** `text` with each found amount replaced by `replace(amount, index)`. */
function rewrite(text: string, amounts: readonly NameAmount[], replace: (a: NameAmount, i: number) => string): string {
	let out = "";
	let from = 0;
	amounts.forEach((a, i) => {
		out += text.slice(from, a.start) + replace(a, i);
		from = a.end;
	});
	return out + text.slice(from);
}

/** `text` with every amount that follows a separator multiplied. */
export function scaleNameAmounts(text: string, multiplier: number, options: ScaleNameOptions): string {
	if (multiplier === 1 || !(multiplier > 0)) return text;
	const rangeSeparator = options.rangeSeparator ?? "-";
	const decimalSeparator = options.decimalSeparator ?? ".";
	return rewrite(text, findAmounts(text, options.locale), (a) =>
		amountText(
			a.quantity * multiplier,
			a.min !== undefined ? a.min * multiplier : undefined,
			a.unit,
			rangeSeparator,
			decimalSeparator
		)
	);
}

/**
 * The name of two merged shopping-list rows of one key: "ovos + 4 gemas" and
 * "ovos + 2 gemas" give "ovos + 6 gemas". Ranges add bound by bound. When the
 * two names differ in anything but their amounts, `a` stays as it is.
 */
export function sumNameAmounts(a: string, b: string, options: ScaleNameOptions): string {
	const amountsA = findAmounts(a, options.locale);
	if (amountsA.length === 0) return a;
	const amountsB = findAmounts(b, options.locale);
	const shape = (text: string, amounts: readonly NameAmount[]) => rewrite(text, amounts, () => "\u0000").toLowerCase();
	if (amountsA.length !== amountsB.length || shape(a, amountsA) !== shape(b, amountsB)) return a;
	const round = (n: number) => Math.round(n * 1000) / 1000;
	return rewrite(a, amountsA, (x, i) => {
		const y = amountsB[i]!;
		const ranged = x.min !== undefined || y.min !== undefined;
		return amountText(
			round(x.quantity + y.quantity),
			ranged ? round((x.min ?? x.quantity) + (y.min ?? y.quantity)) : undefined,
			x.unit,
			options.rangeSeparator ?? "-",
			options.decimalSeparator ?? "."
		);
	});
}
