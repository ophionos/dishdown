import { describe, expect, it } from 'vitest';
import type { PlanEntryView } from '#lib/plan-types.ts';
import { entryTitle, formatMealMinutes, recipeHref, slotKey } from './plan-view.ts';

function entry(over: Partial<PlanEntryView> = {}): PlanEntryView {
	return {
		id: 1,
		date: '2026-11-30',
		mealTypeId: 1,
		recipe: { path: 'Sopa.md', title: 'Sopa', slug: 'sopa', totalTime: 30, servings: 4, multiplier: 1, nutrition: null },
		label: null,
		scale: 1,
		redomPortions: null,
		leftoversOf: null,
		onList: false,
		...over
	};
}

describe('slotKey', () => {
	it('names a day and a meal type', () => {
		expect(slotKey('2026-11-30', 2)).toBe('2026-11-30:2');
	});

	it('names the queue and a missing meal type', () => {
		expect(slotKey(null, null)).toBe('queue:none');
	});
});

describe('formatMealMinutes', () => {
	it('shows minutes under an hour', () => {
		expect(formatMealMinutes(45)).toBe('45 min');
	});

	it('shows whole hours without minutes', () => {
		expect(formatMealMinutes(120)).toBe('2h');
	});

	it('shows hours and two-digit minutes', () => {
		expect(formatMealMinutes(90)).toBe('1h30');
		expect(formatMealMinutes(65)).toBe('1h05');
	});
});

describe('entryTitle', () => {
	it('takes the recipe title', () => {
		expect(entryTitle(entry())).toBe('Sopa');
	});

	it('takes the label of a custom meal', () => {
		expect(entryTitle(entry({ recipe: null, label: 'Pizza out' }))).toBe('Pizza out');
	});

	it('is empty without a recipe or a label', () => {
		expect(entryTitle(entry({ recipe: null, label: null }))).toBe('');
	});
});

describe('recipeHref', () => {
	it('links the recipe', () => {
		expect(recipeHref(entry())).toBe('/recipes/sopa');
	});

	it('adds the scale when it is not 1', () => {
		expect(recipeHref(entry({ scale: 1.5 }))).toBe('/recipes/sopa?scale=1.5');
	});

	it('leaves the scale out for leftovers', () => {
		expect(recipeHref(entry({ scale: 2, leftoversOf: { id: 3, date: null, title: 'Sopa' } }))).toBe('/recipes/sopa');
	});

	it('encodes the slug', () => {
		expect(recipeHref(entry({ recipe: { ...entry().recipe!, slug: 'a b' } }))).toBe('/recipes/a%20b');
	});

	it('is null without a slug', () => {
		expect(recipeHref(entry({ recipe: { ...entry().recipe!, slug: null } }))).toBeNull();
		expect(recipeHref(entry({ recipe: null, label: 'x' }))).toBeNull();
	});
});
