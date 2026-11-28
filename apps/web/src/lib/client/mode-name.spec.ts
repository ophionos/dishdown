import { describe, expect, it } from 'vitest';
import { BUILTIN_MODE_IDS } from '@dishdown/core';
import { modeName } from './mode-name.ts';
import en from '#lib/i18n/messages/en.ts';
import pt from '#lib/i18n/messages/pt-PT.ts';

const names = { [BUILTIN_MODE_IDS.goTo]: 'As minhas receitas de sempre' };

describe('modeName', () => {
	it('translates a built-in mode that still has its shipped name', () => {
		expect(modeName({ id: BUILTIN_MODE_IDS.goTo, name: 'My Go-to recipes' }, names)).toBe('As minhas receitas de sempre');
	});

	it('keeps a name the reader gave a built-in mode', () => {
		expect(modeName({ id: BUILTIN_MODE_IDS.goTo, name: 'Favoritas' }, names)).toBe('Favoritas');
	});

	it('keeps the name of a mode the reader made', () => {
		expect(modeName({ id: 'custom-1', name: 'My Go-to recipes' }, names)).toBe('My Go-to recipes');
	});

	it('falls back to the stored name when the language has no name for it', () => {
		expect(modeName({ id: BUILTIN_MODE_IDS.findNew, name: 'Find new recipes' }, names)).toBe('Find new recipes');
	});

	it('every language names every built-in mode', () => {
		for (const id of Object.values(BUILTIN_MODE_IDS)) {
			expect(en.modes.builtinNames[id]).toBeTruthy();
			expect(pt.modes.builtinNames[id]).toBeTruthy();
		}
	});
});

describe('modes.direction for the built-in fields', () => {
	it('phrases lastMade, favorite and cookedCount without the raw key', () => {
		for (const msgs of [en, pt]) {
			for (const field of ['lastMade', 'favorite', 'cookedCount']) {
				for (const d of ['favor-high', 'favor-low', 'favor-none'] as const) {
					// "favorite" is also an English word: compare with the generic phrase.
					expect(msgs.modes.direction(field, null, d)).not.toBe(msgs.modes.direction(`${field}X`, null, d).replace(`${field}X`, field));
					expect(msgs.modes.direction(field, null, d)).not.toMatch(/lastMade|cookedCount/);
				}
			}
		}
	});

	it('keeps the key for any other field', () => {
		expect(pt.modes.direction('rating', 'number', 'favor-high')).toBe('Mais rating');
		expect(en.modes.direction('rating', 'number', 'favor-high')).toBe('More rating');
	});
});
