import { describe, expect, it } from 'vitest';
import type { PantryGroup, PantryItemView } from '@dishdown/core';
import { filterPantryGroups, lineKeys, moveTargets, sameLine, setAmountOp } from './pantry-page.ts';

const item = (index: number, amount: string | null, name: string): PantryItemView => ({
	index,
	text: amount ? `- *${amount}* ${name}` : `- ${name}`,
	amount,
	name
});

const groups: PantryGroup[] = [
	{ heading: null, items: [item(0, '1 kg', 'arroz')] },
	{ heading: { index: 2, text: '## Congelador', title: 'Congelador' }, items: [item(3, null, 'Ervilhas'), item(4, '500 g', 'Feijão')] },
	{ heading: { index: 6, text: '## Armário', title: 'Armário' }, items: [item(7, null, 'Azeite')] }
];

describe('filterPantryGroups', () => {
	it('keeps every group when the filter is empty', () => {
		expect(filterPantryGroups(groups, '  ')).toEqual(groups);
	});

	it('matches names without case or accents', () => {
		const out = filterPantryGroups(groups, 'FEIJAO');
		expect(out).toHaveLength(1);
		expect(out[0]!.items.map((i) => i.name)).toEqual(['Feijão']);
	});

	it('matches the amount and drops groups with no match', () => {
		const out = filterPantryGroups(groups, '1 kg');
		expect(out.map((g) => g.heading?.title ?? null)).toEqual([null]);
	});

	it('finds an accented name from an unaccented filter', () => {
		expect(filterPantryGroups(groups, 'armario')).toEqual([]);
		expect(filterPantryGroups(groups, 'azeite')).toHaveLength(1);
	});
});

describe('setAmountOp', () => {
	const line = item(3, '1 kg', 'arroz');

	it('builds a set op with the new amount', () => {
		expect(setAmountOp(line, ' 500 g ')).toEqual({
			op: 'set',
			line: { index: 3, text: '- *1 kg* arroz' },
			item: '*500 g* arroz'
		});
	});

	it('clears the amount when the field is empty', () => {
		expect(setAmountOp(line, '   ')).toEqual({
			op: 'set',
			line: { index: 3, text: '- *1 kg* arroz' },
			item: 'arroz'
		});
	});
});

describe('moveTargets', () => {
	it('leaves out the group the item is in', () => {
		expect(moveTargets(groups, 1).map((g) => g.heading?.title ?? null)).toEqual([null, 'Armário']);
		expect(moveTargets(groups, 0).map((g) => g.heading?.title ?? null)).toEqual(['Congelador', 'Armário']);
	});
});

describe('sameLine (#223)', () => {
	const arroz = { index: 1, text: '- *1 kg* arroz' };

	it('follows a line that moved', () => {
		const lines = [item(0, '1 kg', 'arroz'), item(1, null, 'massa')];
		expect(sameLine(lines, arroz)).toBe(lines[0]);
	});

	it('takes the nearest of two equal lines', () => {
		const lines = [item(0, null, 'sal'), item(2, '1 kg', 'arroz'), item(9, '1 kg', 'arroz')];
		expect(sameLine(lines, arroz)).toBe(lines[1]);
		expect(sameLine(lines, { ...arroz, index: 8 })).toBe(lines[2]);
	});

	it('is null when the line is gone, or changed, or nothing is open', () => {
		expect(sameLine([item(1, '2 kg', 'arroz')], arroz)).toBeNull();
		expect(sameLine([], arroz)).toBeNull();
		expect(sameLine([item(1, '1 kg', 'arroz')], null)).toBeNull();
	});

	it('leaves out a line that is not in the note yet', () => {
		expect(sameLine([{ ...item(-1, '1 kg', 'arroz'), pending: 'add' }], arroz)).toBeNull();
	});
});

describe('lineKeys (#223)', () => {
	it('gives a line the same key when lines before it come or go', () => {
		const before = lineKeys(['## A', '## B', '## B']);
		expect(new Set(before).size).toBe(3);
		expect(lineKeys(['## Novo', '## A', '## B', '## B']).slice(1)).toEqual(before);
	});
});
