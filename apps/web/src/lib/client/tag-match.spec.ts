import { describe, expect, it } from 'vitest';
import { matchTags } from './tag-match.ts';

const KNOWN = ['Dessert', 'Fish', 'Meat', 'Pasta', 'Sides', 'Vegan', 'Vegetarian', 'sobremesa', 'Salada'];

describe('matchTags', () => {
	it('puts a tag that starts with the text before a tag that holds it', () => {
		expect(matchTags(KNOWN, [], 'sa')).toEqual(['Salada', 'sobremesa']);
		expect(matchTags(['Rosa', 'Sauce', 'Salsa'], [], 'sa')).toEqual(['Sauce', 'Salsa', 'Rosa']);
	});

	it('ignores case and accents', () => {
		expect(matchTags(['Sopa', 'Salada de Atum', 'Café'], [], 'CAFE')).toEqual(['Café']);
		expect(matchTags(['Peixe'], [], 'PEI')).toEqual(['Peixe']);
	});

	it('leaves out a tag that is already chosen, whatever its case, and a leading #', () => {
		expect(matchTags(['Vegan', 'Vegetarian'], ['vegan'], 'veg')).toEqual(['Vegetarian']);
		expect(matchTags(['Vegan', 'Vegetarian'], ['#Vegan'], '#veg')).toEqual(['Vegetarian']);
	});

	it('gives at most 8 tags, and the first tags for no text', () => {
		const many = Array.from({ length: 20 }, (_, i) => `tag${String(i).padStart(2, '0')}`);
		expect(matchTags(many, [], 'tag')).toHaveLength(8);
		expect(matchTags(many, [], '')).toEqual(many.slice(0, 8));
	});

	it('gives nothing for text that no tag holds, and lists a tag once', () => {
		expect(matchTags(KNOWN, [], 'zzz')).toEqual([]);
		expect(matchTags(['Food', 'food'], [], 'fo')).toEqual(['Food']);
	});
});
