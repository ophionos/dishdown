/**
 * Pure logic of the pantry page (#114): the search filter, the `set` op of an
 * amount change, and the groups an item can move to.
 */
import { pantryItemText, type PantryGroup, type PantryItemView, type PantryLineRef } from '@dishdown/core';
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

/**
 * The line an open form belongs to, in the note as it is now (#223): the line
 * with the text it had when the form opened, nearest to its old index. Null
 * when it is gone or changed: the form closes. A line not sent yet is not one.
 */
export function sameLine<T extends PantryLineRef & { pending?: 'add' | 'remove' }>(
	lines: readonly T[],
	opened: PantryLineRef | null
): T | null {
	if (!opened) return null;
	let best: T | null = null;
	for (const line of lines) {
		if (line.text !== opened.text || line.pending === 'add') continue;
		if (!best || Math.abs(line.index - opened.index) < Math.abs(best.index - opened.index)) best = line;
	}
	return best;
}

/**
 * A key for each line that does not change when lines before it come or go
 * (#223): its text, and its number among equal lines.
 */
export function lineKeys(texts: readonly string[]): string[] {
	const seen = new Map<string, number>();
	return texts.map((text) => {
		const n = seen.get(text) ?? 0;
		seen.set(text, n + 1);
		return `${n}:${text}`;
	});
}

/** The groups an item of group `from` (its position in `groups`) can move to: all but its own. */
export function moveTargets(groups: readonly PantryGroup[], from: number): PantryGroup[] {
	return groups.filter((_, i) => i !== from);
}
