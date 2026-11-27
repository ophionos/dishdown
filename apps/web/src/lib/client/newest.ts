/**
 * Picks what a live page shows: the load data, or the answer of the page's own
 * last POST when that answer is newer.
 *
 * A load started by an SSE event can finish after the page's own POST was
 * answered. The load then carries an older revision; if it simply replaced the
 * POST answer, the new item or meal would vanish from the screen until the next
 * change. Revisions start at the server's clock and only grow, so they compare
 * across a server restart too.
 *
 * `sameView` says whether the two values show the same thing (the plan: the
 * same week). A POST answer for another view never wins.
 */
export interface Revisioned {
	revision: number;
}

export function newestOf<T extends Revisioned>(
	loaded: T,
	posted: T | null,
	sameView: (a: T, b: T) => boolean = () => true
): T {
	if (posted === null || !sameView(loaded, posted)) return loaded;
	return posted.revision > loaded.revision ? posted : loaded;
}
