/**
 * Dishdown: durations as whole minutes. The web forms write a time as minutes
 * with `minutesFromText`; the read side (`readRecipeMeta`) reads a note's time
 * value with `toMinutes`, so a hand-written "1h30" is 90 and not 1 (issue #3).
 */
import { ISO_DURATION_RE } from "../importer/parse-import-duration";
import { parseDurationInput } from "../timer/parse-duration-input";
import { toNumber } from "./frontmatter-coerce";

// Forms people write that `parseDurationInput` does not read, or reads otherwise:
/** "1h30", "1 h 30", "2h", "1h30m". */
const COMPACT_HOURS = /^(\d+)\s*h(?:\s*(\d{1,2})\s*(?:m|min)?)?$/i;
/** "1:30" is hours and minutes in a recipe, not the timer's minutes and seconds. */
const CLOCK = /^(\d{1,2}):([0-5]\d)$/;
/** "1.5h", "1,5 h". */
const DECIMAL_HOURS = /^(\d+[.,]\d+)\s*h$/i;
/** ISO 8601 ("PT1H30M"), as schema.org and Mealie write it. */
const ISO_START = /^P/i;
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;

function positive(minutes: number): number | null {
	return minutes > 0 ? minutes : null;
}

/** Minutes from an ISO 8601 duration; undefined when the text is not one ("P" and "PT" alone are not). */
function parseIsoMinutes(text: string): number | null | undefined {
	const iso = ISO_DURATION_RE.exec(text);
	if (!iso || iso.slice(1).every((g) => g === undefined)) return undefined;
	const [d = 0, h = 0, m = 0, s = 0] = iso.slice(1).map((g) => (g === undefined ? 0 : parseFloat(g)));
	const total = d * 1440 + h * 60 + m + s / 60;
	return total > 0 ? Math.max(1, Math.round(total)) : null;
}

/**
 * Minutes from a duration text: "45", "45 min", "1h30", "1:30", "1,5 h",
 * "PT1H30M", "1 hora e 30 minutos". Null for an empty text or zero; undefined
 * for a text that holds no duration.
 */
export function minutesFromText(text: string): number | null | undefined {
	const t = text.trim();
	if (t === "") return null;
	const compact = COMPACT_HOURS.exec(t);
	if (compact) return positive(Number(compact[1]) * 60 + Number(compact[2] ?? 0));
	const clock = CLOCK.exec(t);
	if (clock) return positive(Number(clock[1]) * 60 + Number(clock[2]));
	const decimal = DECIMAL_HOURS.exec(t);
	if (decimal) return positive(Math.round(Number(decimal[1]!.replace(",", ".")) * 60));
	if (ISO_START.test(t)) {
		const iso = parseIsoMinutes(t);
		if (iso !== undefined) return iso;
	}
	const seconds = parseDurationInput(t, "max");
	if (seconds === null) return /^0+(?:\.0*)?$/.test(t) ? null : undefined;
	return Math.max(1, Math.round(seconds / 60));
}

/**
 * A frontmatter time value as minutes. A number, or a text that is only a
 * number, is minutes as it is. Other text is read as a duration; text with no
 * duration in it falls back to the first number in it, as `toNumber` did.
 */
export function toMinutes(value: unknown): number | null {
	if (typeof value !== "string") return toNumber(value);
	const t = value.trim();
	if (PLAIN_NUMBER.test(t)) return Number(t) === 0 ? null : Number(t);
	const minutes = minutesFromText(t);
	return minutes === undefined ? toNumber(t) : minutes;
}
