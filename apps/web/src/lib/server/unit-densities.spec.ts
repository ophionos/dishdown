import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { densityOf } from '@dishdown/core';
import { load as loadRecipePage } from '../../routes/recipes/[slug]/+page.server.ts';
import { load as loadSharePage } from '../../routes/s/[token]/+page.server.ts';
import type { AppState } from './app-state.ts';
import { recipePageView } from './recipe-view.ts';
import { densitiesFor, recipeDensities } from './unit-densities.ts';
import { startNotesApp } from './test-helpers.ts';

const STATE = Symbol.for('dishdown.app-state');
const NOTE = '# Bolo\n\n---\n\n- *2 chávenas* farinha\n- *1 c. sopa* azeite\n- pimenta\n\n---\n\n1. Misture.\n';

let app: AppState;
let cleanup: () => Promise<void>;

beforeEach(async () => {
	// A temp data folder: the weight tests write nutrition/mapping.json into it.
	({ app, cleanup } = await startNotesApp({ 'Bolo.md': NOTE }));
	// The route loads read the shared state: give them this one.
	(globalThis as Record<symbol, unknown>)[STATE] = Promise.resolve(app);
});

afterEach(async () => {
	delete (globalThis as Record<symbol, unknown>)[STATE];
	await cleanup();
});

describe('densitiesFor', () => {
	it('keeps only the names that have a density, by the exact name', () => {
		const out = densitiesFor(['farinha', 'Farinha', 'azeite', 'pimenta', 'farinha'], []);
		expect(Object.keys(out).sort()).toEqual(['Farinha', 'azeite', 'farinha']);
		expect(out.farinha).toEqual(densityOf('farinha'));
	});

	it('lets a household ml weight win', () => {
		const out = densitiesFor(['farinha', 'pimenta'], [{ key: 'pimenta', unit: 'ml', grams: 0.4 }]);
		expect(out.pimenta).toEqual({ gPerMl: 0.4, weighed: false });
		expect(out.farinha).toEqual(densityOf('farinha'));
	});
});

describe('recipeDensities', () => {
	it('covers the ingredient lines of a recipe, and leaves out a name without one', () => {
		const recipe = recipePageView(app.index, 'bolo', 'pt-PT')!;
		const out = recipeDensities(recipe, []);
		expect(Object.keys(out).sort()).toEqual(['azeite', 'farinha']);
	});
});

describe('the recipe page load (#130)', () => {
	it('returns the densities of the recipe, and follows a household weight', async () => {
		const event = { params: { slug: 'bolo' }, depends: () => undefined, locals: { userId: null, role: 'full' } } as unknown as Parameters<typeof loadRecipePage>[0];
		const before = (await loadRecipePage(event)) as { densities: Record<string, unknown> };
		expect(before.densities.farinha).toEqual(densityOf('farinha'));
		expect(before.densities.pimenta).toBeUndefined();
		await app.nutrition.weight('pimenta', 'ml', 0.4);
		await app.nutrition.weight('farinha', 'ml', 0.5);
		const after = (await loadRecipePage(event)) as { densities: Record<string, { gPerMl: number }> };
		expect(after.densities.farinha?.gPerMl).toBe(0.5);
		expect(after.densities.pimenta?.gPerMl).toBe(0.4);
	});

	it('gives a share page the densities too', async () => {
		const link = app.shares.create('bolo', '7d', null);
		const out = (await loadSharePage({ params: { token: link.token } } as unknown as Parameters<typeof loadSharePage>[0])) as {
			densities: Record<string, unknown>;
		};
		expect(out.densities.azeite).toEqual(densityOf('azeite'));
	});
});
