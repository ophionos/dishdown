/**
 * Pure logic of the pantry page (#114): the search filter, the `set` op of an
 * amount change, and the groups an item can move to.
 */
import { pantryItemText, type PantryGroup, type PantryItemView } from '@dishdown/core';
import type { PantryPageOp } from '#lib/pantry-types.ts';

/** Lower case, without accents, for the search. */
function fold(s: string): string {
	return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** The groups with only the items whose name or amount contains `query`. An empty query keeps all; a group with no match goes. */
export function filterPantryGroups<T extends PantryItemView>(
	groups: readonly { heading: PantryGroup['heading']; items: T[] }[],
	query: string
): { heading: PantryGroup['heading']; items: T[] }[] {
	const q = fold(query.trim());
	if (!q) return [...groups];
	const out: { heading: PantryGroup['heading']; items: T[] }[] = [];
	for (const g of groups) {
		const items = g.items.filter((i) => fold(i.name).includes(q) || fold(i.amount ?? '').includes(q));
		if (items.length > 0) out.push({ heading: g.heading, items });
	}
	return out;
}

/** The op that gives a line a new amount; an empty amount clears it. */
export function setAmountOp(item: PantryItemView, amount: string): PantryPageOp {
	return { op: 'set', line: { index: item.index, text: item.text }, item: pantryItemText(amount, item.name) };
}

/** The groups an item of group `from` (its position in `groups`) can move to: all but its own. */
export function moveTargets(groups: readonly PantryGroup[], from: number): PantryGroup[] {
	return groups.filter((_, i) => i !== from);
}
