/**
 * The meal plan as an iCalendar feed (RFC 5545), for calendar apps (#34).
 *
 * - One event per dated meal. A meal whose day has a time window for its
 *   meal type is a timed event over the window; any other meal is an all-day
 *   event. A meal in a window marked "not at home" is left out.
 * - The name is `<meal type>: <title>`; a leftovers entry is
 *   `<meal type>: <Leftovers>: <title>`.
 * - A recipe meal links to its recipe page (URL and description). A custom
 *   meal (a label only) has no link.
 * - Times are floating local times (no time zone): a meal at 13h is at 13h on
 *   the phone, as on the plan page.
 * - Lines end with CRLF and are folded at 75 octets.
 */
import type { PlanEntryView, PlanMealType, PlanWindowView } from '#lib/plan-types.ts';

export interface FeedInput {
	mealTypes: PlanMealType[];
	entries: PlanEntryView[];
	windows: (PlanWindowView & { date: string })[];
	/** The public origin, for the recipe links ("https://food.example"). */
	origin: string;
	/** The calendar's name and the word for leftovers, in the household's language. */
	calendarName: string;
	leftoversWord: string;
	/** The DTSTAMP of every event. */
	now: Date;
}

const MINUTES_PER_DAY = 24 * 60;

/** TEXT value escaping (RFC 5545 3.3.11). */
export function escapeText(text: string): string {
	return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n|\r/g, '\\n');
}

/** Folds a content line at 75 octets, never inside a UTF-8 character. */
export function foldLine(line: string): string {
	const encoder = new TextEncoder();
	const parts: string[] = [];
	let current = '';
	let size = 0;
	for (const ch of line) {
		const n = encoder.encode(ch).length;
		// The first line holds 75 octets; a continuation line starts with a space, so 74.
		const limit = parts.length === 0 ? 75 : 74;
		if (size + n > limit) {
			parts.push(current);
			current = '';
			size = 0;
		}
		current += ch;
		size += n;
	}
	parts.push(current);
	return parts.join('\r\n ');
}

/** "2026-11-29" → "20261129". */
function compactDate(date: string): string {
	return date.replace(/-/g, '');
}

/** A plan date plus minutes (which may pass midnight) as a floating DATE-TIME. */
function dateTime(date: string, minutes: number): string {
	const day = new Date(`${date}T00:00:00Z`);
	day.setUTCMinutes(minutes);
	const iso = day.toISOString(); // 2026-11-29T13:30:00.000Z
	return `${iso.slice(0, 10).replace(/-/g, '')}T${iso.slice(11, 19).replace(/:/g, '')}`;
}

function nextDay(date: string): string {
	return dateTime(date, MINUTES_PER_DAY).slice(0, 8);
}

function utcStamp(d: Date): string {
	return `${d.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
}

export function buildPlanFeed(input: FeedInput): string {
	const typeName = new Map(input.mealTypes.map((t) => [t.id, t.name]));
	const windowOf = new Map(input.windows.map((w) => [`${w.date}|${w.mealTypeId}`, w.window]));
	const stamp = utcStamp(input.now);
	const lines = [
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'PRODID:-//Dishdown//Meal plan//EN',
		'CALSCALE:GREGORIAN',
		'METHOD:PUBLISH',
		`X-WR-CALNAME:${escapeText(input.calendarName)}`
	];
	for (const e of input.entries) {
		if (e.date === null) continue;
		const window = e.mealTypeId === null ? undefined : windowOf.get(`${e.date}|${e.mealTypeId}`);
		if (window?.kind === 'away') continue;
		const title = e.recipe?.title ?? e.label ?? '';
		const meal = e.mealTypeId === null ? undefined : typeName.get(e.mealTypeId);
		const name = [meal, e.leftoversOf ? input.leftoversWord : undefined, title].filter((p) => p).join(': ');
		const url = e.recipe?.slug ? `${input.origin}/recipes/${encodeURIComponent(e.recipe.slug)}` : null;
		lines.push('BEGIN:VEVENT', `UID:plan-entry-${e.id}@dishdown`, `DTSTAMP:${stamp}`);
		if (window?.kind === 'home') {
			// A window that passes midnight ends on the next day.
			const end = window.end > window.start ? window.end : window.end + MINUTES_PER_DAY;
			lines.push(`DTSTART:${dateTime(e.date, window.start)}`, `DTEND:${dateTime(e.date, end)}`);
		} else {
			lines.push(`DTSTART;VALUE=DATE:${compactDate(e.date)}`, `DTEND;VALUE=DATE:${nextDay(e.date)}`, 'TRANSP:TRANSPARENT');
		}
		lines.push(`SUMMARY:${escapeText(name)}`);
		// URL is a URI value, not TEXT: it is not escaped. The slug is percent-encoded.
		if (url) lines.push(`URL:${url}`, `DESCRIPTION:${escapeText(`${title}\n${url}`)}`);
		lines.push('END:VEVENT');
	}
	lines.push('END:VCALENDAR');
	return lines.map(foldLine).join('\r\n') + '\r\n';
}
