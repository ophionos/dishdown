import { describe, expect, it } from 'vitest';
import { parseCreateRequest, parseEditOp, TAG_ERROR } from './recipe-edit-types.ts';

const save = (fields: unknown) => parseEditOp({ op: 'save', sections: [], fields, renameTo: null });
const create = (extra: Record<string, unknown>) => parseCreateRequest({ title: 'Bolo', recipeMd: true, ...extra });

describe('tags in a save', () => {
	it('normalises each tag and keeps the order', () => {
		expect(save({ tags: ['#Food', ' Sides ', 'x'] })).toEqual({ op: 'save', sections: [], fields: { tags: ['Food', 'Sides', 'x'] }, renameTo: null });
	});

	it('accepts an empty list (all tags removed) and no tags field', () => {
		expect(save({ tags: [] })).toMatchObject({ fields: { tags: [] } });
		expect(save({})).toMatchObject({ fields: {} });
	});

	it('refuses a tag that is empty or holds a space or a comma', () => {
		for (const tag of ['', '  ', '#', 'two words', 'a,b']) expect(save({ tags: [tag] })).toBe(TAG_ERROR);
	});

	it('refuses a list that is too long, an item that is too long, and a value that is not text', () => {
		expect(typeof save({ tags: Array.from({ length: 51 }, (_, i) => `t${i}`) })).toBe('string');
		expect(typeof save({ tags: Array.from({ length: 50 }, (_, i) => `t${i}`) })).toBe('object');
		expect(typeof save({ tags: ['a'.repeat(101)] })).toBe('string');
		expect(typeof save({ tags: [1] })).toBe('string');
		expect(typeof save({ tags: 'food' })).toBe('string');
	});
});

describe('tags in a create request', () => {
	it('defaults to no tags', () => {
		expect(create({})).toMatchObject({ tags: [] });
	});

	it('normalises the tags and refuses a bad one', () => {
		expect(create({ tags: ['#Dessert', 'Vegan'] })).toMatchObject({ tags: ['Dessert', 'Vegan'] });
		expect(create({ tags: ['a b'] })).toBe(TAG_ERROR);
		expect(typeof create({ tags: 'x' })).toBe('string');
	});
});
