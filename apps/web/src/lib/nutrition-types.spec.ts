import { describe, expect, it } from 'vitest';
import { parseNutritionOp } from './nutrition-types.ts';

const bad = (input: unknown) => expect(typeof parseNutritionOp(input), JSON.stringify(input)).toBe('string');

describe('parseNutritionOp', () => {
	it('refuses a body that is not an object, and an unknown op', () => {
		for (const input of [null, 'estimate', 3, [], {}, { op: 'drop' }]) bad(input);
	});

	it('reads estimate', () => {
		expect(parseNutritionOp({ op: 'estimate', path: 'Arroz.md' })).toEqual({ op: 'estimate', path: 'Arroz.md' });
		for (const path of [undefined, '', '   ', 'a\nb', 3, 'x'.repeat(1001)]) bad({ op: 'estimate', path });
	});

	it('reads search, with the query trimmed', () => {
		expect(parseNutritionOp({ op: 'search', source: 'usda-sr', query: ' rice ' })).toEqual({ op: 'search', source: 'usda-sr', query: 'rice' });
		for (const source of ['', 'USDA', '-x', '../x', 'a'.repeat(41), 3]) bad({ op: 'search', source, query: 'rice' });
		for (const query of ['', ' ', 'a\nb', 'x'.repeat(201), null]) bad({ op: 'search', source: 'usda-sr', query });
	});

	it('reads map and unmap', () => {
		expect(parseNutritionOp({ op: 'map', key: 'arroz carolino', source: 'insa', id: 'IS123' })).toEqual({
			op: 'map',
			key: 'arroz carolino',
			source: 'insa',
			id: 'IS123'
		});
		expect(parseNutritionOp({ op: 'unmap', key: 'ovos', source: 'insa' })).toEqual({ op: 'unmap', key: 'ovos', source: 'insa' });
		bad({ op: 'map', key: '', source: 'insa', id: '1' });
		bad({ op: 'map', key: 'a\nb', source: 'insa', id: '1' });
		bad({ op: 'map', key: 'k'.repeat(201), source: 'insa', id: '1' });
		bad({ op: 'map', key: 'ovos', source: 'insa', id: '' });
		bad({ op: 'map', key: 'ovos', source: 'insa' });
		bad({ op: 'unmap', key: 'ovos', source: 'In Sa' });
		bad({ op: 'unmap', source: 'insa' });
	});

	it('reads weight: grams more than 0 and at most 10000, or null; the unit in lower case', () => {
		expect(parseNutritionOp({ op: 'weight', key: 'ovos', unit: '', grams: 55 })).toEqual({ op: 'weight', key: 'ovos', unit: '', grams: 55 });
		expect(parseNutritionOp({ op: 'weight', key: 'alho', unit: 'Dente', grams: 10000 })).toMatchObject({ unit: 'dente', grams: 10000 });
		expect(parseNutritionOp({ op: 'weight', key: 'azeite', unit: 'ml', grams: null })).toMatchObject({ grams: null });
		for (const grams of [0, -1, 10000.5, Number.NaN, '5', undefined]) bad({ op: 'weight', key: 'ovos', unit: '', grams });
		bad({ op: 'weight', key: 'ovos', unit: 'a\nb', grams: 5 });
		bad({ op: 'weight', key: 'ovos', unit: 'u'.repeat(41), grams: 5 });
		bad({ op: 'weight', key: 'ovos', grams: 5 });
		bad({ op: 'weight', key: '', unit: '', grams: 5 });
	});

	it('reads sources: ids only, no repeats', () => {
		expect(parseNutritionOp({ op: 'sources', order: ['insa', 'usda-sr'] })).toEqual({ op: 'sources', order: ['insa', 'usda-sr'] });
		expect(parseNutritionOp({ op: 'sources', order: [] })).toEqual({ op: 'sources', order: [] });
		bad({ op: 'sources', order: ['insa', 'insa'] });
		bad({ op: 'sources', order: ['Insa'] });
		bad({ op: 'sources', order: 'insa' });
		bad({ op: 'sources', order: [1] });
	});
});
