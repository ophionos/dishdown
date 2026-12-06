/**
 * Pure helpers of a shared list page (#140): the items in aisle groups, and
 * check-offs shown before the server has answered.
 */
import type { SharedListItem } from '#lib/share-types.ts';

export interface SharedAisle {
	name: string;
	items: SharedListItem[];
}

/** The check-offs a visitor made that the server has not answered yet, by item key. */
export type CheckOverrides = Readonly<Record<string, boolean>>;

/** The items with the pending check-offs on top. Returns the same array when there are none. */
export function withOverrides(items: readonly SharedListItem[], overrides: CheckOverrides): readonly SharedListItem[] {
	if (Object.keys(overrides).length === 0) return items;
	return items.map((i) => (i.key in overrides ? { ...i, checked: overrides[i.key]! } : i));
}

/**
 * The items by aisle, in `aisles` order; an item whose aisle is not listed goes
 * to a group at the end. Inside a group the unchecked items come first, each
 * part in its given order. An aisle without items is left out.
 */
export function groupByAisle(items: readonly SharedListItem[], aisles: readonly string[]): SharedAisle[] {
	const known = new Set(aisles);
	const names = [...aisles, ...new Set(items.filter((i) => !known.has(i.category)).map((i) => i.category))];
	const groups: SharedAisle[] = [];
	for (const name of names) {
		const inAisle = items.filter((i) => i.category === name);
		if (inAisle.length === 0) continue;
		groups.push({ name, items: [...inAisle.filter((i) => !i.checked), ...inAisle.filter((i) => i.checked)] });
	}
	return groups;
}
