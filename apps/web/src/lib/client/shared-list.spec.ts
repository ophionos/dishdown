import { describe, expect, it } from 'vitest';
import type { SharedListItem } from '#lib/share-types.ts';
import { groupByAisle, withOverrides } from './shared-list.ts';

const item = (key: string, category: string, checked = false): SharedListItem => ({
	key,
	name: key,
	unit: '',
	quantity: null,
	category,
	checked
});

describe('groupByAisle', () => {
	it('follows the aisle order and puts checked items last in a group', () => {
		const items = [item('a', 'Fruta', true), item('b', 'Talho'), item('c', 'Fruta')];
		const groups = groupByAisle(items, ['Talho', 'Fruta']);
		expect(groups.map((g) => g.name)).toEqual(['Talho', 'Fruta']);
		expect(groups[1]!.items.map((i) => i.key)).toEqual(['c', 'a']);
	});

	it('leaves out empty aisles and appends unlisted ones', () => {
		const groups = groupByAisle([item('a', 'Outro'), item('b', 'Fruta')], ['Talho', 'Fruta']);
		expect(groups.map((g) => g.name)).toEqual(['Fruta', 'Outro']);
	});
});

describe('withOverrides', () => {
	it('returns the same items when nothing is pending', () => {
		const items = [item('a', 'X')];
		expect(withOverrides(items, {})).toBe(items);
	});

	it('shows a pending check-off without changing the others', () => {
		const out = withOverrides([item('a', 'X'), item('b', 'X', true)], { a: true, b: false });
		expect(out.map((i) => i.checked)).toEqual([true, false]);
	});
});
