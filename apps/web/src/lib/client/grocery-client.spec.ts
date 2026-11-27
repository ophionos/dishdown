import { describe, expect, it } from 'vitest';
import type { GroceryItem, GroceryListData } from '#lib/grocery-types.ts';
import { ListRequestError, parseGrouping, postListOp, uncheckedFirst, withChecked } from './grocery-client.ts';

function item(key: string, checked = false): GroceryItem {
	return { key, name: key, unit: '', quantity: 1, category: 'Outros', sources: [], checked, checkedBy: checked ? 'ana' : null };
}

const list: GroceryListData = { locale: 'pt-PT', items: [item('a'), item('b', true), item('c')], recipes: [], plan: { meals: 0, from: null, to: null }, revision: 3 };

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
