import { describe, expect, it } from 'vitest';
import type { EditableRecipe } from '@dishdown/core';
import { buildSaveOp, initialForm, isNumberText, textToGroups } from './edit-form.ts';

function recipe(over: Partial<EditableRecipe> = {}): EditableRecipe {
	return {
		format: 'heading',
		ingredients: {
			status: 'eligible',
			groups: [
				{ name: null, items: ['*200 g* farinha'] },
				{ name: 'Cobertura', items: ['*1* limão'], headingLevel: 3 }
			],
			style: { bullet: '-', ordered: false },
			snapshot: 'ING'
		},
		steps: { status: 'eligible', groups: [{ name: null, items: ['Misture.', 'Leve ao forno.'] }], style: { bullet: '-', ordered: true }, snapshot: 'STEPS' },
		notes: { present: false, text: '', snapshot: null },
		image: { value: 'images/bolo.jpg', editable: true },
		prepTime: '15',
		cookTime: '',
		totalTime: '',
		servings: '8',
		nutrition: { caloriesProperty: '', proteinProperty: '', fatProperty: '', carbsProperty: '' },
		...over
	};
}

describe('edit form', () => {
	it('sends nothing when nothing changed', () => {
		const r = recipe();
		expect(buildSaveOp(r, initialForm(r))).toBeNull();
	});

	it('ignores list markers and blank lines the user types', () => {
		const r = recipe();
		const form = initialForm(r);
		form.steps = '1. Misture.\n\n2. Leve ao forno.\n';
		expect(buildSaveOp(r, form)).toBeNull();
	});

	it('sends only the changed section, with its snapshot and style', () => {
		const r = recipe();
		const form = initialForm(r);
		form.steps += '\nSirva.';
		expect(buildSaveOp(r, form)).toEqual({
			op: 'save',
			sections: [{ kind: 'steps', snapshot: 'STEPS', style: { bullet: '-', ordered: true }, groups: [{ name: null, items: ['Misture.', 'Leve ao forno.', 'Sirva.'] }] }],
			fields: {},
			renameTo: null
		});
	});

	it('keeps the heading level of a group by its name', () => {
		const groups = textToGroups('## Cobertura\n*2* limões\n## Nova\nx', recipe().ingredients.groups);
		expect(groups).toEqual([
			{ name: 'Cobertura', items: ['*2* limões'], headingLevel: 3 },
			{ name: 'Nova', items: ['x'] }
		]);
	});

	it('never edits an ineligible section', () => {
		const r = recipe({ steps: { ...recipe().steps, status: 'ineligible' } });
		const form = initialForm(r);
		form.steps = 'other';
		expect(buildSaveOp(r, form)).toBeNull();
	});

	it('adds notes only when there is text, and sends field changes', () => {
		const r = recipe();
		const form = initialForm(r);
		form.notes = '\n\n';
		form.fields.servings = ' 6 ';
		form.nutrition.caloriesProperty = '320';
		expect(buildSaveOp(r, form)).toEqual({ op: 'save', sections: [], fields: { servings: '6', nutrition: { caloriesProperty: '320' } }, renameTo: null });
		form.notes = 'Congela bem.';
		expect(buildSaveOp(r, form)!.sections).toEqual([{ kind: 'notes', snapshot: null, style: { bullet: '-', ordered: false }, notesText: 'Congela bem.' }]);
	});

	it('does not send an image that comes from a body embed', () => {
		const r = recipe({ image: { value: 'x.jpg', editable: false } });
		const form = initialForm(r);
		form.fields.image = 'y.jpg';
		expect(buildSaveOp(r, form)).toBeNull();
	});

	it('sends a rename alone', () => {
		const r = recipe();
		const form = initialForm(r);
		form.renameTo = '  Bolo  ';
		expect(buildSaveOp(r, form)).toMatchObject({ sections: [], renameTo: 'Bolo' });
	});

	it('checks number text', () => {
		expect(isNumberText('')).toBe(true);
		expect(isNumberText(' 12.5 ')).toBe(true);
		expect(isNumberText('lots')).toBe(false);
	});
});
