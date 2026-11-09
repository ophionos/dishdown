import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from './config.ts';

describe('parseConfig', () => {
	it('defaults to ./data from the working directory and English', () => {
		const config = parseConfig({}, '/srv/app');
		expect(config.dataDir).toBe(resolve('/srv/app', 'data'));
		expect(config.recipesDir).toBe(resolve('/srv/app', 'data', 'recipes'));
		expect(config.imagesDir).toBe(resolve('/srv/app', 'data', 'images'));
		expect(config.dbPath).toBe(resolve('/srv/app', 'data', 'dishdown.db'));
		expect(config.locale).toBe('en');
	});

	it('reads DISHDOWN_DATA_DIR and DISHDOWN_LOCALE', () => {
		const config = parseConfig({ DISHDOWN_DATA_DIR: 'examples/data', DISHDOWN_LOCALE: 'pt-PT' }, '/repo');
		expect(config.dataDir).toBe(resolve('/repo', 'examples/data'));
		expect(config.locale).toBe('pt-PT');
	});

	it('treats empty values as unset', () => {
		expect(parseConfig({ DISHDOWN_DATA_DIR: ' ', DISHDOWN_LOCALE: '' }, '/x').locale).toBe('en');
	});

	it('fails fast on an unknown locale with the known ids', () => {
		expect(() => parseConfig({ DISHDOWN_LOCALE: 'pt-BR' })).toThrow(ConfigError);
		expect(() => parseConfig({ DISHDOWN_LOCALE: 'pt-BR' })).toThrow(/DISHDOWN_LOCALE="pt-BR".*en, pt-PT/);
	});
});
