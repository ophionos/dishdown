/**
 * Dishdown (#226): commas in the numbers of nutrition values, from a note
 * (`protein: 12,5` is text in YAML) or an imported page ("1,200 kcal").
 */
// The lookbehind: a long run of digits is tried once, not again from each digit.
const NUMBER_WITH_MARKS_RE = /(?<!\d)\d+(?:[.,]\d+)+/g;
const THOUSANDS_RE = /^[1-9]\d{0,2}(?:,\d{3})+$/;
const GRAMS_AFTER_RE = /^\s*g\b/i;

/**
 * The text with each number that has a comma written with a decimal point and
 * no thousands marks. With both marks, the last one is the decimal mark. With
 * commas only, groups of three digits are thousands ("1,200" is 1200), except
 * before the unit g ("1,125 g" is 1.125): no serving has a kilogram of a
 * nutrient. A number without a comma stays as it is ("1.200" is 1.2, as before).
 */
export function withDotDecimals(text: string): string {
	return text.replace(NUMBER_WITH_MARKS_RE, (number: string, offset: number) => {
		const comma = number.lastIndexOf(",");
		if (comma < 0) return number;
		const dot = number.lastIndexOf(".");
		if (dot > comma) return number.replace(/,/g, "");
		if (dot >= 0) return number.replace(/\./g, "").replace(",", ".");
		const grams = GRAMS_AFTER_RE.test(text.slice(offset + number.length));
		return THOUSANDS_RE.test(number) && !grams ? number.replace(/,/g, "") : number.replace(",", ".");
	});
}
