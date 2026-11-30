/**
 * Calendar dates for the meal plan.
 *
 * A plan date is a `YYYY-MM-DD` string with no time and no timezone. All
 * arithmetic runs in UTC on purpose: `new Date("2026-11-09")` is UTC midnight,
 * and local getters would move it to the day before west of Greenwich.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/**
 * True for a real calendar date in `YYYY-MM-DD` form (2026-02-30 is false).
 * Only the years 1900 to 2199: `Date.UTC` maps years 0 to 99 to 1900 to 1999,
 * and arithmetic past year 9999 gives an expanded year (`+010000-...`).
 */
export function isPlanDate(value: string): boolean {
	const m = ISO_DATE.exec(value);
	if (!m) return false;
	if (Number(m[1]) < 1900 || Number(m[1]) > 2199) return false;
	const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
	return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

function toUtcMs(date: string): number {
	if (!isPlanDate(date)) throw new RangeError(`Not a plan date: ${JSON.stringify(date)}`);
	const [y, m, d] = date.split("-").map(Number) as [number, number, number];
	return Date.UTC(y, m - 1, d);
}

function fromUtcMs(ms: number): string {
	return new Date(ms).toISOString().slice(0, 10);
}

/** The date `days` later (or earlier, when negative). */
export function addDays(date: string, days: number): string {
	return fromUtcMs(toUtcMs(date) + days * DAY_MS);
}

/** Days from `from` to `to`: 0 for the same day, negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
	return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

/** 0 for Monday up to 6 for Sunday (ISO weekday order). */
export function weekdayIndex(date: string): number {
	return (new Date(toUtcMs(date)).getUTCDay() + 6) % 7;
}

/** The Monday of the week that holds `date`. */
export function mondayOf(date: string): string {
	return addDays(date, -weekdayIndex(date));
}

/** Every date from `from` to `to`, both included. Empty when `to` is earlier. */
export function eachDay(from: string, to: string): string[] {
	const n = daysBetween(from, to);
	return Array.from({ length: Math.max(0, n + 1) }, (_, i) => addDays(from, i));
}

/** Today in the given time zone (default: the runtime's), as a plan date. */
export function todayPlanDate(now: Date = new Date(), timeZone?: string): string {
	// en-CA formats as YYYY-MM-DD.
	return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** "YYYY-MM-DD HH:mm" in a time zone: the `created` key of a new note (#97). */
export function localDateTime(now: Date = new Date(), timeZone?: string): string {
	const parts = new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	}).formatToParts(now);
	const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
	return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
}

/** "seg., 9 de nov." / "Mon 9 Nov": weekday and day for a plan date, in the locale. */
export function formatPlanDate(date: string, locale: string, style: "short" | "long" = "short"): string {
	return new Intl.DateTimeFormat(locale, {
		timeZone: "UTC",
		weekday: style,
		day: "numeric",
		month: style === "long" ? "long" : "short"
	}).format(new Date(toUtcMs(date)));
}
