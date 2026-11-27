import { describe, expect, it } from 'vitest';
import type { ModeField } from '#lib/suggest-types.ts';
import { directionPhrase, fieldType, fromFilter, moveItem, toFilter, withField, type DraftFilter } from './mode-draft.ts';

const fields: ModeField[] = [
	{ key: 'calories', type: 'number', values: [] },
	{ key: 'lastMade', type: 'date', values: [] },
	{ key: 'favorite', type: 'boolean', values: [] },
	{ key: 'cuisine', type: 'string', values: ['italian'] }
];

const draft = (field: string, operator: string, a = '', b = ''): DraftFilter => ({ field, operator, a, b });

describe('mode drafts', () => {
	it('types tags, known fields and unknown fields', () => {
		expect(fieldType('#Vegan', fields)).toBe('tag');
		expect(fieldType('calories', fields)).toBe('number');
		expect(fieldType('other', fields)).toBe('string');
	});

	it('takes the numbers that bind:value on a number input stores', () => {
		// Svelte binds <input type="number"> as a number (or null when empty), not text.
		const bound = (a: unknown, b: unknown = ''): DraftFilter => ({ field: 'calories', operator: 'between', a, b }) as unknown as DraftFilter;
		expect(toFilter({ ...bound(500), operator: 'eq' }, fields)).toEqual({ field: 'calories', operator: 'eq', value: 500 });
		expect(toFilter({ ...bound(500), operator: 'lt' }, fields)).toEqual({ field: 'calories', operator: 'lt', value: 500 });
		expect(toFilter(bound(100, 500), fields)).toEqual({ field: 'calories', operator: 'between', value: [100, 500] });
		expect(typeof toFilter({ ...bound(null), operator: 'lt' }, fields)).toBe('string');
		expect(typeof toFilter({ ...bound(undefined), operator: 'eq' }, fields)).toBe('string');
	});

	it('converts each operator from the input text', () => {
		expect(toFilter(draft('calories', 'lt', '500'), fields)).toEqual({ field: 'calories', operator: 'lt', value: 500 });
		expect(toFilter(draft('calories', 'eq', '4'), fields)).toEqual({ field: 'calories', operator: 'eq', value: 4 });
		expect(toFilter(draft('favorite', 'eq', 'true'), fields)).toEqual({ field: 'favorite', operator: 'eq', value: true });
		expect(toFilter(draft('calories', 'between', '100', '500'), fields)).toEqual({ field: 'calories', operator: 'between', value: [100, 500] });
		expect(toFilter(draft('lastMade', 'between', '2026-01-01', '2026-02-01'), fields)).toEqual({
			field: 'lastMade',
			operator: 'between',
			value: ['2026-01-01', '2026-02-01']
		});
		expect(toFilter(draft('lastMade', 'not-within-last', '30'), fields)).toEqual({ field: 'lastMade', operator: 'not-within-last', value: 30 });
		expect(toFilter(draft('cuisine', 'one-of', 'italian, french,'), fields)).toEqual({ field: 'cuisine', operator: 'one-of', value: ['italian', 'french'] });
		expect(toFilter(draft('#Vegan', 'has'), fields)).toEqual({ field: '#Vegan', operator: 'has', value: null });
	});

	it('returns a message for an empty or bad value', () => {
		expect(toFilter(draft('calories', 'lt', ''), fields)).toBeTypeOf('string');
		expect(toFilter(draft('calories', 'between', '1', ''), fields)).toBeTypeOf('string');
		expect(toFilter(draft('cuisine', 'contains', ' '), fields)).toBeTypeOf('string');
	});

	it('round-trips a saved filter through the draft', () => {
		for (const f of [
			{ field: 'calories', operator: 'between', value: [100, 500] },
			{ field: 'cuisine', operator: 'one-of', value: ['italian', 'french'] },
			{ field: 'lastMade', operator: 'within-last', value: 7 },
			{ field: '#Vegan', operator: 'not-has', value: null }
		]) {
			expect(toFilter(fromFilter(f), fields)).toEqual(f);
		}
	});

	it('keeps the operator when the new field type has it, else takes the first', () => {
		expect(withField(draft('calories', 'between', '1', '2'), 'lastMade', fields)).toEqual(draft('lastMade', 'between', '1', '2'));
		expect(withField(draft('calories', 'gt', '1'), '#Vegan', fields)).toEqual(draft('#Vegan', 'has'));
	});

	it('phrases directions like the plugin', () => {
		expect(directionPhrase('lastMade', 'date', 'favor-low')).toBe('Less recent lastMade');
		expect(directionPhrase('favorite', 'boolean', 'favor-high')).toBe('Has favorite');
		expect(directionPhrase('cookedCount', 'number', 'favor-none')).toBe('No cookedCount');
	});

	it('moves items within bounds only', () => {
		expect(moveItem([1, 2, 3], 1, -1)).toEqual([2, 1, 3]);
		expect(moveItem([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
		expect(moveItem([1, 2, 3], 2, 1)).toEqual([1, 2, 3]);
	});
});
