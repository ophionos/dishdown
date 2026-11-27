/**
 * Pure helpers for the share link UI (DESIGN.md §11 step 6e). No DOM, no clock
 * of its own: the caller passes `now`, so the server render and the first
 * client render agree.
 */
import { sharePath } from '#lib/share-types.ts';
import { messagesFor } from '#lib/i18n/index.ts';
import type { Language } from '#lib/i18n/languages.ts';

/** The full address of a link: the origin and `/s/<token>`. */
export function shareUrl(origin: string, token: string): string {
	return origin.replace(/\/+$/, '') + sharePath(token);
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * When a link stops working, as text. With `now` null (the server render) the
 * text is the UTC date, which does not depend on the clock or the time zone.
 * With `now` it is relative: hours rounded down, days to the nearest day (a
 * new 7-day link reads "7 days", not "6 days").
 */
export function expiryText(expiresAt: string | null, now: Date | null, lang: Language): string {
	const m = messagesFor(lang).share;
	if (expiresAt === null) return m.neverExpires;
	const at = new Date(expiresAt).getTime();
	if (Number.isNaN(at)) return m.expiryUnknown;
	if (now === null) return m.expiresOn(new Date(at).toISOString().slice(0, 10));
	const left = at - now.getTime();
	if (left <= 0) return m.expired;
	if (left < HOUR_MS) return m.expiresSoon;
	if (left < DAY_MS) return m.expiresInHours(lang, Math.floor(left / HOUR_MS));
	return m.expiresInDays(lang, Math.round(left / DAY_MS));
}
