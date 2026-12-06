import { describe, expect, it } from 'vitest';
import { LANGUAGE_COOKIE, LANGUAGE_NAMES, LANGUAGES, languageCookie, parseLanguage } from './languages.ts';
import { MESSAGES, messagesFor } from './index.ts';
import { plural } from './plural.ts';

describe('parseLanguage', () => {
	it('accepts every known language', () => {
		for (const lang of LANGUAGES) expect(parseLanguage(lang)).toBe(lang);
	});

	it('refuses anything else', () => {
		for (const v of [undefined, null, '', 'pt', 'pt-BR', 'PT-pt', 'EN', 'en; x=1', '__proto__', 'toString'])
			expect(parseLanguage(v)).toBeNull();
	});
});

describe('languageCookie', () => {
	it('builds a one year cookie for the whole site, like the theme cookie', () => {
		expect(languageCookie('pt-PT')).toBe(`${LANGUAGE_COOKIE}=pt-PT; Path=/; Max-Age=31536000; SameSite=Lax`);
	});
});

/** Every leaf as "path: kind", so a missing, extra or retyped key shows in the diff. */
function leaves(value: unknown, path = ''): string[] {
	if (typeof value === 'string' || typeof value === 'function') return [`${path}: ${typeof value}`];
	if (typeof value !== 'object' || value === null) return [`${path}: ${String(value)}`];
	return Object.entries(value).flatMap(([key, child]) => leaves(child, path ? `${path}.${key}` : key));
}

function emptyStrings(value: unknown, path = ''): string[] {
	if (typeof value === 'string') return value.trim() === '' ? [path] : [];
	if (typeof value !== 'object' || value === null) return [];
	return Object.entries(value).flatMap(([key, child]) => emptyStrings(child, path ? `${path}.${key}` : key));
}

describe('messages', () => {
	it('has a message set and a name for every language', () => {
		expect(Object.keys(MESSAGES).sort()).toEqual([...LANGUAGES].sort());
		expect(Object.keys(LANGUAGE_NAMES).sort()).toEqual([...LANGUAGES].sort());
		for (const lang of LANGUAGES) expect(messagesFor(lang)).toBe(MESSAGES[lang]);
	});

	it('has the same keys in every language as in English', () => {
		const en = leaves(MESSAGES.en).sort();
		for (const lang of LANGUAGES) expect(leaves(MESSAGES[lang]).sort(), lang).toEqual(en);
	});

	it('has no empty string', () => {
		for (const lang of LANGUAGES) expect(emptyStrings(MESSAGES[lang]), lang).toEqual([]);
	});

	it('counts with the plural rules of each language', () => {
		expect(MESSAGES.en.recipes.count(1)).toBe('1 recipe');
		expect(MESSAGES.en.recipes.count(0)).toBe('0 recipes');
		expect(MESSAGES['pt-PT'].recipes.count(1)).toBe('1 receita');
		// pt-PT (unlike pt-BR) has "other" for 0.
		expect(MESSAGES['pt-PT'].recipes.count(0)).toBe('0 receitas');
		expect(MESSAGES['pt-PT'].recipes.count(2)).toBe('2 receitas');
	});

	it('phrases rule directions like the plugin in English', () => {
		const { direction } = MESSAGES.en.modes;
		expect(direction('servedOn', 'date', 'favor-low')).toBe('Less recent servedOn');
		expect(direction('vegan', 'boolean', 'favor-high')).toBe('Has vegan');
		expect(direction('rating', 'number', 'favor-none')).toBe('No rating');
		expect(direction('', null, 'favor-high')).toBe('More field');
	});

	it('has its own phrases for the fields the cook history writes', () => {
		const { direction } = MESSAGES.en.modes;
		expect(direction('lastMade', 'date', 'favor-low')).toBe('Made longest ago');
		expect(direction('favorite', 'boolean', 'favor-high')).toBe('Favorite');
		expect(direction('cookedCount', 'number', 'favor-none')).toBe('No cook count');
		expect(MESSAGES['pt-PT'].modes.direction('lastMade', 'date', 'favor-none')).toBe('Nunca feita');
	});

	it('says the trash was emptied in other words than the empty trash (#188)', () => {
		for (const language of LANGUAGES) {
			const { trash } = MESSAGES[language];
			for (const n of [0, 1, 2]) expect(trash.emptied(n).startsWith(trash.none)).toBe(false);
		}
		expect(MESSAGES['pt-PT'].trash.emptied(0)).toBe('Lixo esvaziado.');
		expect(MESSAGES['pt-PT'].trash.emptied(1)).toBe('Lixo esvaziado. Foi também apagada 1 imagem que só essas receitas usavam.');
		expect(MESSAGES.en.trash.emptied(0)).toBe('Trash emptied.');
	});
});

describe('plural', () => {
	it('picks one or other by the language', () => {
		const forms = { one: 'one', other: 'other' };
		expect(plural('en', 1, forms)).toBe('one');
		expect(plural('en', 1.5, forms)).toBe('other');
		expect(plural('pt-PT', 1, forms)).toBe('one');
		expect(plural('pt-PT', 0, forms)).toBe('other');
	});
});
