import { describe, expect, it } from 'vitest';
import type { NutrientValues, NutritionAnswer } from '#lib/nutrition-types.ts';
import { attributionRefs, estimateFormValues, shownValues } from './nutrition-estimate.ts';

const values = (v: Partial<NutrientValues>): NutrientValues => ({ energyKcal: null, protein: null, fat: null, carbs: null, fibre: null, salt: null, ...v });

describe('estimateFormValues', () => {
	it('gives the per-serving values: kcal whole, grams with 1 decimal, no null value', () => {
		const answer = { perServing: values({ energyKcal: 343.6, protein: 12.96, fat: 6, carbs: null }), total: values({ energyKcal: 1375 }) };
		expect(estimateFormValues(answer)).toEqual({ caloriesProperty: '344', proteinProperty: '13', fatProperty: '6' });
	});

	it('gives nothing when the note has no servings: the fields are per serving, the total is not', () => {
		expect(estimateFormValues({ perServing: null, total: values({ energyKcal: 900, carbs: 100.04 }) })).toEqual({});
		expect(shownValues({ perServing: null, total: values({ fat: 1 }) })).toEqual({ values: values({ fat: 1 }), perServing: false });
	});
});

describe('attributionRefs', () => {
	const ref = (id: string) => ({ id, title: id, version: '1', attribution: `Source ${id}` });
	it('names the sources used, then every other source whose foods the panel shows', () => {
		const answer = {
			sources: [ref('b')],
			enabled: [ref('a'), ref('b'), ref('c')],
			lines: [{ proposals: [{ source: 'a' }, { source: 'b' }] }, { proposals: [] }]
		} as unknown as NutritionAnswer;
		expect(attributionRefs(answer, []).map((r) => r.id)).toEqual(['b', 'a']);
		expect(attributionRefs(answer, ['c']).map((r) => r.id)).toEqual(['b', 'a', 'c']);
	});
});
