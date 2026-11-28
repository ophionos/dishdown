import { describe, expect, it } from 'vitest';
import { findByTitle, matchRecipes } from './recipe-match.ts';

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
