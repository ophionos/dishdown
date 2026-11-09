// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Regex patterns and parser for detecting cooking durations in instruction text,
 * supporting ranges, compound h/m expressions, and plain minutes or seconds.
 *
 * Range patterns are declared before single-value patterns to prevent partial
 * consumption of "10–15 minutes" by a plain-minutes branch.
 *
 * Dishdown changes:
 * - pt-PT words in the same pattern: "minutos", "horas", "segundos", "seg",
 *   "a" as a range word ("15 a 20 minutos") and "e" between hours and minutes
 *   ("1 hora e 30 minutos"; English "and" works the same way). The plugin's
 *   pattern was English-only and had no pt-PT matcher anywhere else. One
 *   union pattern, not a locale switch: the words do not collide, and a locale
 *   parameter would have to be required (the "silent English" trap).
 * - A decimal comma ("1,5 horas") as well as a decimal point.
 * - Named groups, so a new alternative cannot shift the group numbers that
 *   matchToSeconds reads.
 * - Rounding after the unit conversion: the plugin rounded the number first,
 *   so "1.5 hours" came out as 2 hours.
 */
const NUM = String.raw`\d+(?:[.,]\d+)?`;
// "-", en dash, or a range word. `\b` is safe here: every word is plain ASCII.
const SEP = String.raw`\s*(?:[-–]|\b(?:to|a)\b)\s*`;
const HOURS = String.raw`(?:hours?|horas?)`;
const MINUTES = String.raw`(?:min(?:utes?|utos?|s)?)`;
const SECONDS = String.raw`(?:sec(?:onds?|s)?|seg(?:undos?|s)?)`;

export const DURATION_RE = new RegExp(
	String.raw`\b(?<hLo>${NUM})${SEP}(?<hHi>${NUM})\s*${HOURS}\b` +
	String.raw`|\b(?<mLo>${NUM})${SEP}(?<mHi>${NUM})\s*${MINUTES}\b` +
	String.raw`|\b(?<sLo>${NUM})${SEP}(?<sHi>${NUM})\s*${SECONDS}\b` +
	String.raw`|\b(?<h>${NUM})\s*${HOURS}\b(?:\s*(?:(?:and|e)\s+)?(?<hm>${NUM})\s*${MINUTES}\b)?` +
	String.raw`|\b(?<m>${NUM})\s*${MINUTES}\b` +
	String.raw`|\b(?<s>${NUM})\s*${SECONDS}\b`,
	"gi",
);

/** Parses a matched number, with either a decimal point or a decimal comma. */
function num(s: string): number {
	return parseFloat(s.replace(",", "."));
}

function pickBound(loSec: number, hiSec: number, pref: "min" | "max"): number {
	return pref === "max" ? Math.max(loSec, hiSec) : Math.min(loSec, hiSec);
}

function sec(value: string, unitSeconds: number): number {
	return Math.round(num(value) * unitSeconds);
}

export function matchToSeconds(m: RegExpExecArray, rangeDefault: "min" | "max"): number {
	const g = m.groups ?? {};
	if (g.hLo && g.hHi) return pickBound(sec(g.hLo, 3600), sec(g.hHi, 3600), rangeDefault);
	if (g.mLo && g.mHi) return pickBound(sec(g.mLo, 60), sec(g.mHi, 60), rangeDefault);
	if (g.sLo && g.sHi) return pickBound(sec(g.sLo, 1), sec(g.sHi, 1), rangeDefault);
	if (g.h) return sec(g.h, 3600) + (g.hm ? sec(g.hm, 60) : 0);
	if (g.m) return sec(g.m, 60);
	if (g.s) return sec(g.s, 1);
	return 0;
}

/** One duration phrase found in a text. */
export interface DurationMatch {
	/** Offset of the phrase in the text, in UTF-16 code units. */
	index: number;
	/** Offset just after the phrase. */
	end: number;
	/** The phrase as written, for example "15 a 20 minutos". */
	text: string;
	/** Seconds for the lower bound of a range, or the single value. */
	minSeconds: number;
	/** Seconds for the upper bound of a range, or the single value. */
	maxSeconds: number;
}

/**
 * Every duration phrase in a text, in order. Phrases worth zero seconds are
 * skipped. Each call uses its own copy of the pattern, so concurrent callers
 * never share a `lastIndex`.
 */
export function findDurations(text: string): DurationMatch[] {
	const re = new RegExp(DURATION_RE.source, DURATION_RE.flags);
	const found: DurationMatch[] = [];
	let m: RegExpExecArray | null;
	while ((m = re.exec(text)) !== null) {
		const minSeconds = matchToSeconds(m, "min");
		const maxSeconds = matchToSeconds(m, "max");
		if (maxSeconds <= 0) continue;
		found.push({ index: m.index, end: m.index + m[0].length, text: m[0], minSeconds, maxSeconds });
	}
	return found;
}
