import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type AppState } from './app-state.ts';
import { SETTING_CLOCK_FORMAT } from './display-settings.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from './test-helpers.ts';

let app: AppState;

beforeEach(async () => {
	app = await startApp({ env: { DISHDOWN_DATA_DIR: EXAMPLES_DATA_DIR, DISHDOWN_LOCALE: 'pt-PT' }, watch: false, log: capturingLogger(), database: ':memory:' });
});

afterEach(() => app.close());

describe('DisplaySettings', () => {
	it('defaults to 24h', () => {
		expect(app.display.clockFormat()).toBe('24h');
	});

	it('stores the clock format', () => {
		app.display.setClockFormat('12h');
		expect(app.display.clockFormat()).toBe('12h');
		app.display.setClockFormat('24h');
		expect(app.display.clockFormat()).toBe('24h');
	});

	it('reads an unknown stored value as 24h', () => {
		app.display.setClockFormat('12h');
		const db = (app.display as unknown as { db: import('node:sqlite').DatabaseSync }).db;
		db.prepare('UPDATE app_setting SET value = ? WHERE key = ?').run('banana', SETTING_CLOCK_FORMAT);
		expect(app.display.clockFormat()).toBe('24h');
	});
});
