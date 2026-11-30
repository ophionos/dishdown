import { describe, expect, it } from 'vitest';
import { defaultActive, findByTitle, matchRecipes } from './recipe-match.ts';

const options = [
	{ slug: 'bacalhau-a-bras', title: 'Bacalhau à Brás' },
	{ slug: 'bras-de-legumes', title: 'Brás de legumes' },
	{ slug: 'arroz-de-tomate', title: 'Arroz de tomate com ovo' },
	{ slug: 'arroz-doce', title: 'Arroz doce rápido' },
	{ slug: 'pao', title: 'Bifanas no pão' }
];

const titles = (text: string) => matchRecipes(options, text).map((o) => o.title);

describe('matchRecipes', () => {
	it('ignores accents and case', () => {
		expect(titles('bras')).toEqual(['Brás de legumes', 'Bacalhau à Brás']);
		expect(titles('PAO')).toEqual(['Bifanas no pão']);
	});

	it('needs every word, in any order', () => {
		expect(titles('bras bacalhau')).toEqual(['Bacalhau à Brás']);
		expect(titles('arroz ovo')).toEqual(['Arroz de tomate com ovo']);
	});

	it('puts a title that starts with the text first, then word starts, then the rest', () => {
		expect(titles('arroz d')).toEqual(['Arroz de tomate com ovo', 'Arroz doce rápido']);
		expect(titles('oce')).toEqual(['Arroz doce rápido']);
		// "rápido" starts with it; "Brás" only holds it.
		expect(titles('ra')).toEqual(['Arroz doce rápido', 'Bacalhau à Brás', 'Brás de legumes']);
	});

	it('answers nothing for empty text or punctuation only', () => {
		expect(titles('')).toEqual([]);
		expect(titles('  - ')).toEqual([]);
	});

	it('keeps to the limit', () => {
		expect(matchRecipes(options, 'a', 2)).toHaveLength(2);
	});
});

describe('findByTitle', () => {
	it('finds a title typed without accents or in another case', () => {
		expect(findByTitle(options, 'bacalhau a bras')?.slug).toBe('bacalhau-a-bras');
		expect(findByTitle(options, '  ARROZ DOCE RÁPIDO ')?.slug).toBe('arroz-doce');
	});

	it('does not match part of a title', () => {
		expect(findByTitle(options, 'Arroz doce')).toBeUndefined();
		expect(findByTitle(options, '')).toBeUndefined();
	});
});

describe('defaultActive', () => {
	const pick = (text: string) => defaultActive(matchRecipes(options, text), text);

	it('highlights the first match when the text starts its title', () => {
		expect(pick('arroz d')).toBe(0);
		expect(pick('Bacalhau')).toBe(0);
	});

	it('ignores accents and case in the prefix', () => {
		expect(defaultActive([{ slug: 's', title: 'Salada de grão e atum' }], 'salada de grao')).toBe(0);
		expect(pick('BRAS')).toBe(0);
	});

	it('highlights nothing when the text is inside the title, not at its start', () => {
		expect(pick('legumes')).toBe(-1);
		expect(pick('oce')).toBe(-1);
	});

	it('highlights nothing for empty text or no matches', () => {
		expect(pick('')).toBe(-1);
		expect(pick('   ')).toBe(-1);
		expect(pick('zzz')).toBe(-1);
		expect(defaultActive([], 'arroz')).toBe(-1);
	});

	it('ignores leading and trailing spaces', () => {
		expect(pick('  arroz d  ')).toBe(0);
	});
});
