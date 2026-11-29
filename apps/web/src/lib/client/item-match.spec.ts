import { describe, expect, it } from 'vitest';
import { matchItems } from './item-match.ts';

const KNOWN = ['leite', 'batatas', 'pão', 'azeite virgem extra', 'manteiga', 'leite de coco', 'tomate'];

describe('matchItems', () => {
	it('keeps the order of known, a name that starts with the text before one that holds it', () => {
		expect(matchItems(KNOWN, 'le')).toEqual({ prefix: '', names: ['leite', 'leite de coco'] });
		expect(matchItems(KNOWN, 'ma')).toEqual({ prefix: '', names: ['manteiga', 'tomate'] });
	});

	it('ignores case and accents', () => {
		expect(matchItems(KNOWN, 'PA').names).toEqual(['pão']);
		expect(matchItems(KNOWN, 'PAO').names).toEqual([]);
	});

	it('matches the name after an amount and keeps the amount as the prefix', () => {
		expect(matchItems(KNOWN, '2 kg bat')).toEqual({ prefix: '2 kg ', names: ['batatas'] });
		expect(matchItems(KNOWN, '1 l de lei')).toEqual({ prefix: '1 l de ', names: ['leite', 'leite de coco'] });
		expect(matchItems(KNOWN, '½ man')).toEqual({ prefix: '½ ', names: ['manteiga'] });
		expect(matchItems(KNOWN, '3 to')).toEqual({ prefix: '3 ', names: ['tomate'] });
	});

	it('does not take words without an amount as a prefix', () => {
		expect(matchItems(KNOWN, 'molho de toma')).toEqual({ prefix: '', names: [] });
	});

	it('leaves out a name that the text already is, and gives nothing for no text', () => {
		expect(matchItems(KNOWN, 'leite').names).toEqual(['leite de coco']);
		expect(matchItems(KNOWN, '2 kg batatas').names).toEqual([]);
		expect(matchItems(KNOWN, '   ')).toEqual({ prefix: '', names: [] });
		expect(matchItems(KNOWN, '2 ')).toEqual({ prefix: '', names: [] });
	});

	it('does not match a single letter inside a name', () => {
		expect(matchItems(['batatas', 'tomate'], 't').names).toEqual(['tomate']);
	});

	it('gives at most `limit` names', () => {
		const many = Array.from({ length: 20 }, (_, i) => `item ${i}`);
		expect(matchItems(many, 'item').names).toHaveLength(6);
		expect(matchItems(many, 'item', 3).names).toEqual(['item 0', 'item 1', 'item 2']);
	});
});
