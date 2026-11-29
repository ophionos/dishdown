/**
 * The time window of a meal on one day.
 *
 * A window is a start and an end in minutes after midnight, or "away" (the
 * meal does not happen at home that day). It is written the household's way:
 * `13h30~15h`, and `N/A` for away.
 */

export type TimeWindow = { kind: "home"; start: number; end: number } | { kind: "away" };

const MINUTES_PER_DAY = 24 * 60;

/** The household's clock: `13h30` (24h) or `1:30 PM` (12h). One setting for the household (#65). */
export type ClockFormat = "24h" | "12h";

/** 24h: "13h30", "15h", "9h05". 12h: "1:30 PM", "3 PM", "9:05 AM", "12 AM" for 0 and 1440. */
export function formatClock(minutes: number, format: ClockFormat = "24h"): string {
	const h = Math.floor(minutes / 60);
	const m = minutes % 60;
	if (format === "12h") {
		const h12 = h % 12 === 0 ? 12 : h % 12;
		const suffix = h % 24 < 12 ? "AM" : "PM";
		return m === 0 ? `${h12} ${suffix}` : `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
	}
	return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, "0")}`;
}

/** 24h: "13h30~15h". 12h: "1:30 PM–3 PM" (en dash). "N/A" when away. */
export function formatTimeWindow(window: TimeWindow, format: ClockFormat = "24h"): string {
	if (window.kind === "away") return "N/A";
	const sep = format === "12h" ? "–" : "~";
	return `${formatClock(window.start, format)}${sep}${formatClock(window.end, format)}`;
}

/** "13:30" for an `<input type="time">`. */
export function toTimeInput(minutes: number): string {
	return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

const CLOCK = /^(\d{1,2})\s*(?:[h:.]\s*(\d{2})?)?\s*(am|pm)?$/i;

/**
 * "13h30", "13:30", "13h", "13" → minutes after midnight, or null. An "am" or "pm"
 * suffix ("1:30 pm", "1pm", "1h30pm") makes it a 12-hour clock: the hour is 1-12.
 */
export function parseClock(text: string): number | null {
	const m = CLOCK.exec(text.trim());
	if (!m) return null;
	const h = Number(m[1]);
	const min = m[2] === undefined ? 0 : Number(m[2]);
	if (min > 59) return null;
	if (m[3] !== undefined) {
		if (h < 1 || h > 12) return null;
		return ((h % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0)) * 60 + min;
	}
	if (h > 23) return null;
	return h * 60 + min;
}

/**
 * Reads a window as people type it: "13h30~15h", "13:30-15:00", "13h30 – 15h",
 * "N/A". Returns null for anything else, and for an end that is not after the
 * start.
 */
export function parseTimeWindow(text: string): TimeWindow | null {
	const t = text.trim();
	if (/^(n\s*\/?\s*a|away)$/i.test(t)) return { kind: "away" };
	const parts = t.split(/\s*[~\-–—]\s*|\s+(?:a|to|às?)\s+/i);
	if (parts.length !== 2) return null;
	const start = parseClock(parts[0]!);
	const end = parseClock(parts[1]!);
	if (start === null || end === null) return null;
	return makeTimeWindow(start, end);
}

/** A home window, or null when the times are out of range or the end is not after the start. */
export function makeTimeWindow(start: number, end: number): TimeWindow | null {
	if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
	if (start < 0 || end > MINUTES_PER_DAY || end <= start) return null;
	return { kind: "home", start, end };
}

/** The window's length in minutes, or null when away. */
export function windowMinutes(window: TimeWindow): number | null {
	return window.kind === "away" ? null : window.end - window.start;
}

export type WindowFit = "fits" | "too-long" | "away" | "unknown";

/**
 * Does a recipe with this total time fit the window? "unknown" when the window
 * or the time is missing. The whole total time must fit: the recipe is cooked
 * inside the window.
 */
export function fitTimeWindow(totalMinutes: number | null, window: TimeWindow | null): WindowFit {
	if (!window) return "unknown";
	if (window.kind === "away") return "away";
	if (totalMinutes === null || totalMinutes <= 0) return "unknown";
	return totalMinutes <= window.end - window.start ? "fits" : "too-long";
}

/**
 * The list factor of a planned meal. The extra portions of a Redom ("make
 * extra") are absolute: the note multiplier and the scale do not multiply
 * them. Factor = multiplier * scale + extra / servings. Without a servings
 * value a Redom doubles the scaled meal. Extra portions of 0 or less, or null,
 * mean no Redom. A multiplier that is not above 0 counts as 1.
 */
export function mealFactor(
	multiplier: number,
	scale: number,
	servings: number | null,
	extraPortions: number | null,
): number {
	const base = (multiplier > 0 ? multiplier : 1) * scale;
	if (extraPortions === null || !(extraPortions > 0)) return base;
	if (servings === null || !(servings > 0)) return base * 2;
	return base + extraPortions / servings;
}

/**
 * The portions of a meal that the editor shows: eaten at the meal
 * (servings * multiplier * scale), the extra portions for leftovers, and the
 * total cooked. Null without a servings value.
 */
export function mealPortions(
	servings: number | null,
	multiplier: number,
	scale: number,
	extraPortions: number | null,
): { eaten: number; extra: number; total: number } | null {
	if (servings === null || !(servings > 0)) return null;
	const eaten = servings * (multiplier > 0 ? multiplier : 1) * scale;
	const extra = extraPortions !== null && extraPortions > 0 ? extraPortions : 0;
	return { eaten, extra, total: eaten + extra };
}
