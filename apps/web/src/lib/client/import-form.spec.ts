import { describe, expect, it } from 'vitest';
import type { ExtractedRecipe } from '@dishdown/core';
import { TIME_ERRORS } from '#lib/recipe-edit-types.ts';
import { createRequestFromForm, emptyNewRecipeForm, formFromImport, hasContent, nutrientFromText } from './import-form.ts';

const IMPORTED: ExtractedRecipe = {
	title: 'Bacalhau à Brás',
	description: 'Um clássico.',
	heroImage: 'https://example.pt/bras.jpg',
	servings: '4 porções',
	prepTime: 20,
	cookTime: null,
	totalTime: 45,
	ingredientGroups: [{ name: null, items: ['400 g de bacalhau'] }, { name: 'Para servir', items: ['salsa'] }],
	instructionGroups: [{ name: null, items: ['Desfie o bacalhau.', 'Junte os ovos.'] }],
	notesGroups: [],
	sourceUrl: 'https://example.pt/r',
	calories: 520,
	protein: 32.5,
	fat: null,
	carbs: 0
};

describe('formFromImport', () => {
	it('fills the form and keeps the folder and the format', () => {
		const form = formFromImport({ ...emptyNewRecipeForm(), folder: 'Peixe', recipeMd: false, notes: 'old' }, IMPORTED);
		expect(form.folder).toBe('Peixe');
		expect(form.recipeMd).toBe(false);
		expect(form.ingredients).toBe('400 g de bacalhau\n## Para servir\nsalsa');
		expect(form.steps).toBe('Desfie o bacalhau.\nJunte os ovos.');
		expect([form.prepTime, form.cookTime, form.totalTime]).toEqual(['20', '', '45']);
		expect([form.calories, form.protein, form.fat, form.carbs]).toEqual(['520', '32.5', '', '0']);
		expect(form.notes).toBe('');
		expect(form.image).toBe('https://example.pt/bras.jpg');
	});

	it('converts US measures to metric (#37)', () => {
		const form = formFromImport(emptyNewRecipeForm(), {
			...IMPORTED,
			ingredientGroups: [{ name: null, items: ['1 cup flour', '1 tbsp sugar'] }],
			instructionGroups: [{ name: null, items: ['Bake at 350°F.'] }]
		});
		expect(form.ingredients).toBe('240 ml flour (1 cup)\n1 tbsp sugar');
		expect(form.steps).toBe('Bake at 175 °C (350 °F).');
	});

	it('gives back the groups and the numbers in the request', () => {
		const req = createRequestFromForm(formFromImport(emptyNewRecipeForm(), IMPORTED));
		if (typeof req === 'string') throw new Error(req);
		expect(req.ingredients).toEqual(IMPORTED.ingredientGroups);
		expect([req.calories, req.protein, req.fat, req.carbs]).toEqual([520, 32.5, null, 0]);
		expect(req.sourceUrl).toBe('https://example.pt/r');
	});
});

describe('nutrition text', () => {
	it('reads a decimal comma and refuses text', () => {
		expect(nutrientFromText(' 1,5 ')).toBe(1.5);
		expect(nutrientFromText('')).toBeNull();
		expect(nutrientFromText('abc')).toBeUndefined();
		expect(nutrientFromText('-3')).toBeUndefined();
		expect(createRequestFromForm({ ...emptyNewRecipeForm(), title: 'X', fat: 'muito' })).toBe('The fat value must be a number.');
	});
});

describe('time fields', () => {
	it('refuses a time that is not a duration, naming the field', () => {
		const form = { ...emptyNewRecipeForm(), title: 'X' };
		expect(createRequestFromForm({ ...form, cookTime: 'abc' })).toBe(TIME_ERRORS.cookTime);
		expect(createRequestFromForm({ ...form, prepTime: '1h30', cookTime: '45', totalTime: '1 hora e 30 minutos' })).toMatchObject({
			prepTime: '1h30',
			totalTime: '1 hora e 30 minutos'
		});
	});

	it('lets every number an import can produce through, including 0', () => {
		for (const n of [0, 1, 7.5, 90, 2880]) {
			const form = formFromImport(emptyNewRecipeForm(), { ...IMPORTED, prepTime: n, cookTime: n, totalTime: n });
			expect(typeof createRequestFromForm(form), String(n)).toBe('object');
		}
	});
});

describe('hasContent', () => {
	it('ignores the folder and the format', () => {
		expect(hasContent({ ...emptyNewRecipeForm(), folder: 'Peixe', recipeMd: false })).toBe(false);
		expect(hasContent({ ...emptyNewRecipeForm(), sourceUrl: 'https://x.pt' })).toBe(true);
	});

	it('counts a tag as content', () => {
		expect(hasContent({ ...emptyNewRecipeForm(), tags: ['Vegan'] })).toBe(true);
	});
});

describe('tags in the create request', () => {
	it('starts with no tags, and an import does not change the tags', () => {
		expect(emptyNewRecipeForm().tags).toEqual([]);
		const form = formFromImport({ ...emptyNewRecipeForm(), tags: ['Vegan'] }, IMPORTED);
		expect(form.tags).toEqual(['Vegan']);
	});

	it('sends the tags of the form', () => {
		const req = createRequestFromForm({ ...emptyNewRecipeForm(), title: 'X', tags: ['Vegan', 'Pasta'] });
		expect(typeof req === 'string' ? req : req.tags).toEqual(['Vegan', 'Pasta']);
	});
});
