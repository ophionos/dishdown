/**
 * The time window of a meal on one day (DESIGN.md §2 requirement 2, §11 step 5).
 *
 * A window is a start and an end in minutes after midnight, or "away" (the
 * meal does not happen at home that day). It is written the household's way:
 * `13h30~15h`, and `N/A` for away.
 */

export type TimeWindow = { kind: "home"; start: number; end: number } | { kind: "away" };

const MINUTES_PER_DAY = 24 * 60;

/** "13h30", "15h", "9h05". */
export function formatClock(minutes: number): string {
	const h = Math.floor(minutes / 60);
	const m = minutes % 60;
	return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, "0")}`;
}

/** "13h30~15h", or "N/A" when away. */
export function formatTimeWindow(window: TimeWindow): string {
	return window.kind === "away" ? "N/A" : `${formatClock(window.start)}~${formatClock(window.end)}`;
}

/** "13:30" for an `<input type="time">`. */
export function toTimeInput(minutes: number): string {
	return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

const CLOCK = /^(\d{1,2})\s*(?:[h:.]\s*(\d{2})?)?$/i;

/** "13h30", "13:30", "13h", "13" → minutes after midnight, or null. */
export function parseClock(text: string): number | null {
	const m = CLOCK.exec(text.trim());
	if (!m) return null;
	const h = Number(m[1]);
	const min = m[2] === undefined ? 0 : Number(m[2]);
	if (h > 23 || min > 59) return null;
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
 * The factor a Redom ("make extra") applies to a meal: (servings + extra) /
 * servings. Without a servings value it doubles the meal. Extra portions of 0
 * or less mean no Redom (factor 1).
 */
export function redomFactor(servings: number | null, extraPortions: number | null): number {
	if (extraPortions === null || !(extraPortions > 0)) return 1;
	if (servings === null || !(servings > 0)) return 2;
	return (servings + extraPortions) / servings;
}
