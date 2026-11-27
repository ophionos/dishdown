import { describe, expect, it } from 'vitest';
import { parseListOp } from '#lib/grocery-types.ts';
import { parsePlanOp, weekParam } from './plan-types.ts';
import { isScaleInRange, MAX_SCALE, MIN_SCALE } from './scale-range.ts';

const TODAY = '2026-11-18'; // a Wednesday

describe('weekParam', () => {
	it('gives the Monday of the week that holds the date', () => {
		expect(weekParam('2026-11-15', TODAY)).toBe('2026-11-09');
	});

	it('falls back to this week for a missing, bad or out-of-range date', () => {
		for (const value of [null, 'x', '2026-02-30', '9999-12-31', '0001-01-01', '2200-01-01', '2199-12-31']) {
			expect(weekParam(value, TODAY), String(value)).toBe('2026-11-16');
		}
	});
});

describe('scale range', () => {
	it('is 0.1 to 20 for the plan and the list', () => {
		expect([MIN_SCALE, MAX_SCALE]).toEqual([0.1, 20]);
		expect(isScaleInRange(0.1)).toBe(true);
		expect(isScaleInRange(20)).toBe(true);
		for (const bad of [0, 0.09, 20.5, 100, Number.NaN, '2', null]) expect(isScaleInRange(bad), String(bad)).toBe(false);

		const meal = (scale: number) => ({ op: 'addEntry', date: null, mealTypeId: null, slug: 'a', label: null, scale });
		expect(parsePlanOp(meal(20))).toMatchObject({ scale: 20 });
		expect(typeof parsePlanOp(meal(21))).toBe('string');
		expect(typeof parsePlanOp({ op: 'setScale', id: 1, scale: 0.05 })).toBe('string');
		expect(typeof parseListOp({ op: 'setRecipe', slug: 'a', scale: 50, keys: [] })).toBe('string');
		expect(parseListOp({ op: 'setRecipe', slug: 'a', scale: 0.1, keys: [] })).toMatchObject({ scale: 0.1 });
	});
});
