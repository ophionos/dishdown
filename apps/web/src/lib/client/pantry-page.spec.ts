import { describe, expect, it } from 'vitest';
import type { PantryGroup, PantryItemView } from '@dishdown/core';
import { filterPantryGroups, moveTargets, setAmountOp } from './pantry-page.ts';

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
