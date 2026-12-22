import { describe, expect, it } from 'vitest';
import type { PantryUseRow } from '@dishdown/core';
import { amountChange, defaultChecked, keptPicks } from './pantry-use.ts';

function row(over: Partial<PantryUseRow> & { index: number }): PantryUseRow {
	const { index, ...rest } = over;
	return {
		key: `k${index}|`,
		name: `item ${index}`,
		need: { quantity: 300, unit: 'g' },
		line: { index, text: `- *1 kg* item ${index}` },
		have: { quantity: 1, unit: 'kg' },
		take: 0.3,
		left: 0.7,
		...rest
	};
}

const rows = [row({ index: 3 }), row({ index: 5, take: null, left: null }), row({ index: 8, take: 1, left: 0 })];

describe('defaultChecked', () => {
	it('checks the rows that take something, not the rows with no match of units', () => {
		expect(defaultChecked(rows)).toEqual([true, false, true]);
	});
});

describe('keptPicks', () => {
	it('sends the checked rows with their key and line', () => {
		expect(keptPicks(rows, [true, false, true])).toEqual([
			{ key: 'k3|', line: { index: 3, text: '- *1 kg* item 3' } },
			{ key: 'k8|', line: { index: 8, text: '- *1 kg* item 8' } }
		]);
	});

	it('never sends a row that takes nothing, even when it is marked', () => {
		expect(keptPicks(rows, [false, true, false])).toEqual([]);
	});
});

describe('amountChange', () => {
	it('shows the amount before and after', () => {
		expect(amountChange(rows[0]!, 'en', 'removed')).toBe('1 kg → 0.7 kg');
	});

	it('uses the decimal comma in pt-PT', () => {
		expect(amountChange(rows[0]!, 'pt-PT', 'acaba')).toBe('1 kg → 0,7 kg');
	});

	it('shows a small take as it is written, not rounded (#196)', () => {
		const small = row({ index: 1, have: { quantity: 12, unit: 'kg' }, take: 0.04, left: 11.96 });
		expect(amountChange(small, 'pt-PT', 'acaba')).toBe('12 kg → 11,96 kg');
	});

	it('says removed when nothing is left', () => {
		expect(amountChange(rows[2]!, 'en', 'removed')).toBe('1 kg → removed');
	});

	it('shows only the amount held when the units do not match', () => {
		expect(amountChange(rows[1]!, 'en', 'removed')).toBe('1 kg');
	});
});
