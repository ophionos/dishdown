import { describe, expect, it } from 'vitest';
import type { PlanDay, PlanEntryView } from '#lib/plan-types.ts';
import { dayNutrition, weekNutrition } from './plan-nutrition.ts';

type Saved = { calories: number | null; protein: number | null; fat: number | null; carbs: number | null };

function meal(nutrition: Saved | null | 'custom', over: Partial<PlanEntryView> = {}): PlanEntryView {
	return {
		id: 1,
		date: '2026-11-30',
		mealTypeId: 1,
		recipe:
			nutrition === 'custom'
				? null
				: { path: 'A.md', title: 'A', slug: 'a', totalTime: null, servings: 2, multiplier: 1, nutrition },
		label: nutrition === 'custom' ? 'Takeaway' : null,
		scale: 1,
		redomPortions: null,
		leftoversOf: null,
		onList: false,
		...over
	};
}

const full = (calories: number, protein: number, fat: number, carbs: number): Saved => ({ calories, protein, fat, carbs });
const day = (date: string, entries: PlanEntryView[]): PlanDay => ({ date, windows: [], entries });

describe('dayNutrition', () => {
	it('is null for a day with no meal', () => {
		expect(dayNutrition(day('2026-11-30', []))).toBeNull();
	});

	it('sums each nutrient over the meals', () => {
		const d = day('2026-11-30', [meal(full(500, 20, 10, 60)), meal(full(700, 30, 20, 80))]);
		expect(dayNutrition(d)).toEqual({ calories: 1200, protein: 50, fat: 30, carbs: 140, missing: 0, counted: 2 });
	});

	it('ignores scale, Redom portions and the multiplier', () => {
		const m = meal(full(500, 20, 10, 60), { scale: 3, redomPortions: 2 });
		m.recipe!.multiplier = 2;
		expect(dayNutrition(day('2026-11-30', [m]))).toEqual({ calories: 500, protein: 20, fat: 10, carbs: 60, missing: 0, counted: 1 });
	});

	it('counts a partial meal as missing but adds its present values', () => {
		const d = day('2026-11-30', [meal(full(500, 20, 10, 60)), meal({ calories: 300, protein: null, fat: 5, carbs: null })]);
		expect(dayNutrition(d)).toEqual({ calories: 800, protein: 20, fat: 15, carbs: 60, missing: 1, counted: 2 });
	});

	it('counts a custom meal (label only) as missing', () => {
		const d = day('2026-11-30', [meal(full(500, 20, 10, 60)), meal('custom')]);
		expect(dayNutrition(d)).toEqual({ calories: 500, protein: 20, fat: 10, carbs: 60, missing: 1, counted: 1 });
	});

	it('counts a meal with at least one value', () => {
		const d = day('2026-11-30', [meal({ calories: null, protein: 3, fat: null, carbs: null }), meal({ calories: null, protein: null, fat: null, carbs: null })]);
		expect(dayNutrition(d)).toEqual({ calories: 0, protein: 3, fat: 0, carbs: 0, missing: 2, counted: 1 });
	});

	it('counts a recipe that left the index as missing', () => {
		expect(dayNutrition(day('2026-11-30', [meal(null)]))).toEqual({ calories: 0, protein: 0, fat: 0, carbs: 0, missing: 1, counted: 0 });
	});

	it('counts a leftovers entry with a recipe as one serving', () => {
		const leftovers = meal(full(500, 20, 10, 60), { leftoversOf: { id: 9, date: '2026-11-29', title: 'A' } });
		const d = day('2026-11-30', [meal(full(500, 20, 10, 60)), leftovers]);
		expect(dayNutrition(d)).toEqual({ calories: 1000, protein: 40, fat: 20, carbs: 120, missing: 0, counted: 2 });
	});

	it('does not count an entry without a date', () => {
		const d = day('2026-11-30', [meal(full(500, 20, 10, 60), { date: null })]);
		expect(dayNutrition(d)).toBeNull();
	});
});

describe('weekNutrition', () => {
	it('is null for a week with no meal', () => {
		expect(weekNutrition([day('2026-11-30', []), day('2026-12-01', [])])).toBeNull();
		expect(weekNutrition([])).toBeNull();
	});

	it('averages over the days that have a meal', () => {
		const days = [
			day('2026-11-30', [meal(full(1000, 40, 20, 100))]),
			day('2026-12-01', []),
			day('2026-12-02', [meal(full(500, 20, 10, 50)), meal(full(1000, 10, 10, 50))])
		];
		expect(weekNutrition(days)).toEqual({ calories: 1250, protein: 35, fat: 20, carbs: 100, days: 2, missing: 0 });
	});

	it('sums the missing meals of the days, and averages only days with a value (unknown is not zero)', () => {
		const days = [day('2026-11-30', [meal('custom')]), day('2026-12-01', [meal('custom'), meal(null), meal(full(100, 1, 1, 1))])];
		expect(weekNutrition(days)).toEqual({ calories: 100, protein: 1, fat: 1, carbs: 1, days: 1, missing: 3 });
	});

	it('has no day to average when no meal has a value', () => {
		const days = [day('2026-11-30', [meal('custom')]), day('2026-12-01', [meal(null)])];
		expect(weekNutrition(days)).toEqual({ calories: 0, protein: 0, fat: 0, carbs: 0, days: 0, missing: 2 });
	});
});
