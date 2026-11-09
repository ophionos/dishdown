// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Computes the number of days elapsed since an ISO date string, using local
 * midnight for accurate day-boundary calculation. Dishdown: `now` is a
 * parameter so tests can fix it; on the server "local" is the server's TZ.
 */
export function daysSince(isoDateString: string, now: Date = new Date()): number | null {
	const parts = isoDateString.split("-");
	if (parts.length !== 3) return null;
	const [year, month, day] = parts.map(Number) as [number, number, number];
	if (!isFinite(year) || !isFinite(month) || !isFinite(day)) return null;

	const then = new Date(year, month - 1, day);
	if (isNaN(then.getTime())) return null;

	const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	const thenMidnight = new Date(then.getFullYear(), then.getMonth(), then.getDate());

	return Math.round((todayMidnight.getTime() - thenMidnight.getTime()) / 86400000);
}
