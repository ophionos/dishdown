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

	it('defaults the UI language to English, separate from the locale', () => {
		expect(parseConfig({}).language).toBe('en');
		expect(parseConfig({ DISHDOWN_LOCALE: 'pt-PT' }).language).toBe('en');
		expect(parseConfig({ DISHDOWN_LANGUAGE: ' ' }).language).toBe('en');
	});

	it('reads DISHDOWN_LANGUAGE without changing the locale', () => {
		const config = parseConfig({ DISHDOWN_LANGUAGE: 'pt-PT' });
		expect(config.language).toBe('pt-PT');
		expect(config.locale).toBe('en');
	});

	it('fails fast on an unknown language with the known ids', () => {
		expect(() => parseConfig({ DISHDOWN_LANGUAGE: 'pt-BR' })).toThrow(ConfigError);
		expect(() => parseConfig({ DISHDOWN_LANGUAGE: 'pt' })).toThrow(/DISHDOWN_LANGUAGE="pt".*en, pt-PT/);
	});
});

describe('parseConfig: AI import (#43)', () => {
	it('is off without DISHDOWN_AI_URL, also when the other two are set', () => {
		expect(parseConfig({}).ai).toBeNull();
		expect(parseConfig({ DISHDOWN_AI_URL: ' ' }).ai).toBeNull();
		expect(parseConfig({ DISHDOWN_AI_MODEL: 'm', DISHDOWN_AI_KEY: 'k' }).ai).toBeNull();
	});

	it('is on with a URL and a model; the key is optional and the trailing slash goes', () => {
		expect(parseConfig({ DISHDOWN_AI_URL: 'http://192.168.1.20:1234/v1/', DISHDOWN_AI_MODEL: ' gemma ' }).ai).toEqual({
			url: 'http://192.168.1.20:1234/v1',
			model: 'gemma',
			key: null
		});
		expect(parseConfig({ DISHDOWN_AI_URL: 'https://api.example.com/v1', DISHDOWN_AI_MODEL: 'm', DISHDOWN_AI_KEY: ' sk-1 ' }).ai).toEqual({
			url: 'https://api.example.com/v1',
			model: 'm',
			key: 'sk-1'
		});
		expect(parseConfig({ DISHDOWN_AI_URL: 'http://h/v1', DISHDOWN_AI_MODEL: 'm', DISHDOWN_AI_KEY: '' }).ai?.key).toBeNull();
	});

	it('fails fast on a URL without a model', () => {
		expect(() => parseConfig({ DISHDOWN_AI_URL: 'http://h/v1' })).toThrow(ConfigError);
		expect(() => parseConfig({ DISHDOWN_AI_URL: 'http://h/v1', DISHDOWN_AI_MODEL: ' ' })).toThrow(/DISHDOWN_AI_MODEL/);
	});

	it('fails fast on a URL that is not http or https, and never names the key', () => {
		for (const url of ['ftp://h/v1', 'localhost:1234/v1', 'not a url']) {
			expect(() => parseConfig({ DISHDOWN_AI_URL: url, DISHDOWN_AI_MODEL: 'm' })).toThrow(ConfigError);
			expect(() => parseConfig({ DISHDOWN_AI_URL: url, DISHDOWN_AI_MODEL: 'm', DISHDOWN_AI_KEY: 'sk-secret' })).toThrow(
				expect.objectContaining({ message: expect.not.stringContaining('sk-secret') })
			);
		}
	});
});
