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

	it('notifies the list subscribers when an effective feature changes (#171)', () => {
		const revisions: number[] = [];
		app.grocery.subscribe((r) => revisions.push(r));
		app.features.set('pantry', false);
		expect(revisions).toHaveLength(1);
		app.features.set('pantry', false); // no change
		expect(revisions).toHaveLength(1);
		app.features.set('list', false); // the pantry is already off; the list goes off
		expect(revisions).toHaveLength(2);
		app.features.set('pantry', true); // own setting only: the list is still off
		expect(revisions).toHaveLength(2);
	});

	it('keeps a pantry that is off, off, when the list returns', () => {
		app.features.set('pantry', false);
		app.features.set('list', false);
		app.features.set('list', true);
		expect(app.features.effective().pantry).toBe(false);
	});
});
