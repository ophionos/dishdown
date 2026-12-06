import { describe, expect, it } from 'vitest';
import type { GroceryListData } from '#lib/grocery-types.ts';
import { isRemoval, removedWhat } from './list-undo.ts';

function item(key: string, name: string, checked: boolean): GroceryListData['items'][number] {
	return { key, name, unit: '', quantity: 1, category: 'Outros', sources: [], checked, checkedBy: null, shop: null };
}

const list: GroceryListData = {
	locale: 'pt-PT',
	items: [item('a|', 'batatas', true), item('b|', 'cebola', true), item('c|', 'sal', false)],
	recipes: [{ path: 'Bolo.md', title: 'Bolo de cenoura', slug: 'bolo', scale: 1, keys: ['b|'] }],
	plan: { meals: 3, from: '2026-11-09', to: '2026-11-11' },
	recipeSlugs: {},
	aisles: [],
	shops: [],
	aisleShops: {},
	densities: {},
	revision: 1
};

describe('removedWhat', () => {
	it('names one item, and counts several', () => {
		expect(removedWhat({ op: 'remove', key: 'a|' }, list)).toEqual({ kind: 'item', name: 'batatas' });
		expect(removedWhat({ op: 'removeChecked' }, list)).toEqual({ kind: 'items', count: 2 });
		expect(removedWhat({ op: 'clear' }, list)).toEqual({ kind: 'items', count: 3 });
	});

	it('names a single checked item and a one-item list', () => {
		const one = { ...list, items: [item('a|', 'batatas', true)] };
		expect(removedWhat({ op: 'removeChecked' }, one)).toEqual({ kind: 'item', name: 'batatas' });
		expect(removedWhat({ op: 'removeChecked', keys: ['b|', 'c|'] }, list)).toEqual({ kind: 'item', name: 'cebola' });
		expect(removedWhat({ op: 'clear' }, one)).toEqual({ kind: 'item', name: 'batatas' });
	});

	it('names a recipe and counts the planned meals', () => {
		expect(removedWhat({ op: 'removeRecipe', path: 'Bolo.md' }, list)).toEqual({ kind: 'recipe', title: 'Bolo de cenoura' });
		expect(removedWhat({ op: 'removePlan' }, list)).toEqual({ kind: 'plan', meals: 3 });
	});

	it('falls back to one item when the list does not show it any more', () => {
		expect(removedWhat({ op: 'remove', key: 'gone' }, list)).toEqual({ kind: 'items', count: 1 });
		expect(removedWhat({ op: 'removeRecipe', path: 'gone.md' }, list)).toEqual({ kind: 'items', count: 1 });
	});

	it('returns null for an op that is not a removal', () => {
		expect(removedWhat({ op: 'checkAll', checked: true }, list)).toBeNull();
		expect(removedWhat({ op: 'undo', id: 'abcdefghijkl' }, list)).toBeNull();
	});
});

describe('isRemoval', () => {
	it('is true for the five removals only', () => {
		expect(isRemoval({ op: 'remove', key: 'a' })).toBe(true);
		expect(isRemoval({ op: 'removeChecked' })).toBe(true);
		expect(isRemoval({ op: 'clear' })).toBe(true);
		expect(isRemoval({ op: 'removePlan' })).toBe(true);
		expect(isRemoval({ op: 'removeRecipe', path: 'a.md' })).toBe(true);
		expect(isRemoval({ op: 'undo', id: 'abcdefghijkl' })).toBe(false);
		expect(isRemoval({ op: 'add', text: 'x' })).toBe(false);
	});
});
