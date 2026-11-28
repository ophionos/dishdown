import type { RecipeTimes } from '@dishdown/core';

export type CardTimeKind = 'total' | 'prep' | 'cook';

/**
 * The one time a gallery card or list row shows. `times.total` is already prep + cook
 * when the note has both (core's `readRecipeMeta`); a note with only one of them shows
 * that one, with its own label. 0 counts as no time, as on the card before (issue #18).
 */
export function cardTime(times: RecipeTimes): { kind: CardTimeKind; minutes: number } | null {
	if (times.total) return { kind: 'total', minutes: times.total };
	if (times.prep) return { kind: 'prep', minutes: times.prep };
	if (times.cook) return { kind: 'cook', minutes: times.cook };
	return null;
}
