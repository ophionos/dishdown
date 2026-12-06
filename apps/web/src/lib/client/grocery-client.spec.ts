import { describe, expect, it } from 'vitest';
import type { GroceryItem, GroceryListData, ListItem } from '#lib/grocery-types.ts';
import {
	isPantryCovered,
	itemsAtShop,
	shopView,
	itemsToBuy,
	ListRequestError,
	parseGrouping,
	postListOp,
	uncheckedFirst,
	withChecked
} from './grocery-client.ts';

function item(key: string, checked = false): ListItem {
	return { key, name: key, unit: '', quantity: 1, category: 'Outros', sources: [], checked, checkedBy: checked ? 'ana' : null, shop: null };
}

const list: GroceryListData = { locale: 'pt-PT', items: [item('a'), item('b', true), item('c')], recipes: [], plan: { meals: 0, from: null, to: null }, recipeSlugs: {}, aisles: [], shops: [], aisleShops: {}, densities: {}, revision: 3 };

describe('the pantry on the list page (#33)', () => {
	const pantry = (state: 'covered' | 'partial', buyAnyway = false, toBuy: number | null = null) => ({
		state,
		toBuy,
		unitWarning: false,
		buyAnyway,
		lines: [0]
	});
	const covered: GroceryItem = { ...item('sal'), pantry: pantry('covered') };
	const kept: GroceryItem = { ...item('azeite'), pantry: pantry('covered', true) };
	const partial: GroceryItem = { ...item('arroz'), quantity: 2, unit: 'kg', pantry: pantry('partial', false, 1.5) };
	const plain = item('batatas');

	it('counts an item as covered only while it is not bought anyway', () => {
		expect([covered, kept, partial, plain].map(isPantryCovered)).toEqual([true, false, false, false]);
	});

	it('leaves covered items out of what to buy, and puts the amount left for a partly covered one', () => {
		const out = itemsToBuy([covered, kept, partial, plain]);
		expect(out.map((i) => [i.key, i.quantity])).toEqual([
			['azeite', 1],
			['arroz', 1.5],
			['batatas', 1]
		]);
		expect(partial.quantity).toBe(2);
	});
});

describe('grocery-client', () => {
	it('changes one check state without touching the others', () => {
		const next = withChecked(list, 'b', false);
		expect(next.items.map((i) => [i.key, i.checked, i.checkedBy])).toEqual([
			['a', false, null],
			['b', false, null],
			['c', false, null]
		]);
		expect(list.items[1]!.checked).toBe(true);
	});

	it('puts unchecked items first and keeps the order within each part', () => {
		expect(uncheckedFirst([item('a', true), item('b'), item('c', true), item('d')]).map((i) => i.key)).toEqual([
			'b',
			'd',
			'a',
			'c'
		]);
	});

	it('reads the stored grouping, defaulting to category', () => {
		expect(parseGrouping('recipe')).toBe('recipe');
		expect(parseGrouping(null)).toBe('category');
		expect(parseGrouping('junk')).toBe('category');
	});

	it('posts JSON and returns the list, or throws the server message', async () => {
		let sent: RequestInit | undefined;
		const ok = (async (_url: string, init?: RequestInit) => {
			sent = init;
			return Response.json(list);
		}) as typeof fetch;
		expect(await postListOp({ op: 'clear' }, ok)).toEqual(list);
		expect(JSON.parse(String(sent?.body))).toEqual({ op: 'clear' });

		const refused = (async () => Response.json({ message: 'That item is not on the list.' }, { status: 404 })) as typeof fetch;
		await expect(postListOp({ op: 'clear' }, refused)).rejects.toMatchObject({ status: 404, message: 'That item is not on the list.' });

		const offline = (async () => {
			throw new TypeError('Failed to fetch');
		}) as typeof fetch;
		await expect(postListOp({ op: 'clear' }, offline)).rejects.toBeInstanceOf(ListRequestError);
	});

	it('keeps the code and params of an error body, and codes its own errors', async () => {
		const coded = (async () =>
			Response.json({ status: 413, message: 'The photo is larger than 496 KB.', code: 'uploadTooLarge', params: { what: 'photo', kb: 496 } }, { status: 413 })) as typeof fetch;
		await expect(postListOp({ op: 'clear' }, coded)).rejects.toMatchObject({
			status: 413,
			message: 'The photo is larger than 496 KB.',
			code: 'uploadTooLarge',
			params: { what: 'photo', kb: 496 }
		});

		const html = (async () => new Response('<h1>Bad gateway</h1>', { status: 502 })) as typeof fetch;
		await expect(postListOp({ op: 'clear' }, html)).rejects.toMatchObject({ status: 502, code: 'refused', params: { status: 502 } });

		const offline = (async () => {
			throw new TypeError('Failed to fetch');
		}) as typeof fetch;
		await expect(postListOp({ op: 'clear' }, offline)).rejects.toMatchObject({ status: 0, code: 'noAnswer' });
	});
});

describe('the shop view (#138)', () => {
	it('keeps a stored shop only while the household has it and two shops or more', () => {
		expect(shopView(['Super', 'Mercado'], 'Mercado')).toBe('Mercado');
		expect(shopView(['Super', 'Mercado'], 'Feira')).toBeNull();
		expect(shopView(['Super'], 'Super')).toBeNull();
		expect(shopView([], null)).toBeNull();
	});

	it('filters the items by shop; null shows them all', () => {
		const items = [{ ...item('a'), shop: 'Super' }, { ...item('b'), shop: 'Mercado' }];
		expect(itemsAtShop(items, 'Mercado').map((i) => i.key)).toEqual(['b']);
		expect(itemsAtShop(items, null)).toHaveLength(2);
	});
});
