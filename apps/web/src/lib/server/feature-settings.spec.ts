import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type AppState } from './app-state.ts';
import { allFeaturesOn } from '#lib/feature-types.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from './test-helpers.ts';

let app: AppState;

beforeEach(async () => {
	app = await startApp({ env: { DISHDOWN_DATA_DIR: EXAMPLES_DATA_DIR, DISHDOWN_LOCALE: 'pt-PT' }, watch: false, log: capturingLogger(), database: ':memory:' });
});

afterEach(() => app.close());

describe('FeatureSettings', () => {
	it('has everything on by default', () => {
		expect(app.features.own()).toEqual(allFeaturesOn());
		expect(app.features.effective()).toEqual(allFeaturesOn());
	});

	it('stores a setting', () => {
		app.features.set('share', false);
		expect(app.features.own().share).toBe(false);
		expect(app.features.effective().share).toBe(false);
		app.features.set('share', true);
		expect(app.features.own().share).toBe(true);
	});

	it('keeps the own setting of a dependent while its need is off', () => {
		app.features.set('list', false);
		expect(app.features.own().pantry).toBe(true);
		expect(app.features.effective().pantry).toBe(false);
		app.features.set('list', true);
		expect(app.features.effective().pantry).toBe(true);
	});

	it('keeps a pantry that is off, off, when the list returns', () => {
		app.features.set('pantry', false);
		app.features.set('list', false);
		app.features.set('list', true);
		expect(app.features.effective().pantry).toBe(false);
	});
});
