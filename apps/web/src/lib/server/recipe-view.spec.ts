import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildRecipeView, recipePageView } from './recipe-view.ts';
import { note, startNotesApp } from './test-helpers.ts';

describe('recipe view: listLines (#36)', () => {
	let ctx: Awaited<ReturnType<typeof startNotesApp>>;

	beforeAll(async () => {
		ctx = await startNotesApp({
			'Molho holandês.md': note(['- *3* gemas', '- *100 g* de manteiga']),
			'Prato.md': note(['- *½* [[Molho holandês]]', '- *4* ovos'])
		});
	});
	afterAll(() => ctx.cleanup());

	const names = (lines: { parsed: { name: string }; factor: number; via: string | null }[]) =>
		lines.map((l) => [l.parsed.name, l.factor, l.via]);

	it('expands a reference on a normal view', () => {
		const view = recipePageView(ctx.app.index, 'prato', 'pt-PT')!;
		expect(names(view.listLines)).toEqual([
			['gemas', 0.5, 'Molho holandês'],
			['manteiga', 0.5, 'Molho holandês'],
			['ovos', 1, null]
		]);
		// The page still shows the line as written.
		expect(view.ingredientGroups[0]!.lines[0]!.raw).toBe('- *½* [[Molho holandês]]');
	});

	it('gives only the recipe own lines on a share view', () => {
		const recipe = ctx.app.index.bySlug('prato')!;
		const view = buildRecipeView(ctx.app.index, recipe, 'pt-PT', { mapImage: (u) => u });
		expect(view.listLines.map((l) => [l.parsed.name, l.via])).toEqual([
			['[[molho holandês]]', null],
			['ovos', null]
		]);
	});
});

describe('recipe view: usedIn (#128)', () => {
	let ctx: Awaited<ReturnType<typeof startNotesApp>>;

	beforeAll(async () => {
		ctx = await startNotesApp({
			'Molho holandês.md': note(['- *3* gemas']),
			'Prato.md': note(['- *½* [[Molho holandês]]'])
		});
	});
	afterAll(() => ctx.cleanup());

	it('lists the users on a normal view', () => {
		const view = recipePageView(ctx.app.index, 'molho-holandes', 'pt-PT')!;
		expect(view.usedIn).toEqual([{ slug: 'prato', title: 'Prato' }]);
	});

	it('is empty on a share view', () => {
		const recipe = ctx.app.index.bySlug('molho-holandes')!;
		const view = buildRecipeView(ctx.app.index, recipe, 'pt-PT', { mapImage: (u) => u });
		expect(view.usedIn).toEqual([]);
	});
});
