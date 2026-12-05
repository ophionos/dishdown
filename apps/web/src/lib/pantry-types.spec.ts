import { describe, expect, it } from 'vitest';
import { parsePantryPageOp } from './pantry-types.ts';

const LINE = { index: 3, text: '- *1 kg* arroz' };
const GROUP = { index: 2, text: '## Armário' };
const SHA = 'a'.repeat(64);

describe('parsePantryPageOp', () => {
	it('accepts each op', () => {
		expect(parsePantryPageOp({ op: 'add', group: null, item: 'Sal' })).toEqual({ op: 'add', group: null, item: 'Sal' });
		expect(parsePantryPageOp({ op: 'add', group: GROUP, item: 'Sal' })).toEqual({ op: 'add', group: GROUP, item: 'Sal' });
		expect(parsePantryPageOp({ op: 'remove', line: LINE })).toEqual({ op: 'remove', line: LINE });
		expect(parsePantryPageOp({ op: 'set', line: LINE, item: 'arroz' })).toEqual({ op: 'set', line: LINE, item: 'arroz' });
		expect(parsePantryPageOp({ op: 'move', line: LINE, group: null })).toEqual({ op: 'move', line: LINE, group: null });
		expect(parsePantryPageOp({ op: 'addGroup', name: 'Frigorífico' })).toEqual({ op: 'addGroup', name: 'Frigorífico' });
		expect(parsePantryPageOp({ op: 'renameGroup', group: GROUP, name: 'X' })).toEqual({ op: 'renameGroup', group: GROUP, name: 'X' });
		expect(parsePantryPageOp({ op: 'markdown', base: SHA, text: '' })).toEqual({ op: 'markdown', base: SHA, text: '' });
	});

	it('refuses malformed input with a message', () => {
		expect(parsePantryPageOp(null)).toMatch(/JSON object/);
		expect(parsePantryPageOp({ op: 'add', item: 'Sal' })).toMatch(/group/);
		expect(parsePantryPageOp({ op: 'add', group: null, item: '  ' })).toMatch(/item/);
		expect(parsePantryPageOp({ op: 'remove', line: { index: -1, text: 'x' } })).toMatch(/line/);
		expect(parsePantryPageOp({ op: 'set', line: { index: 1.5, text: 'x' }, item: 'a' })).toMatch(/line/);
		expect(parsePantryPageOp({ op: 'move', line: LINE, group: 'Armário' })).toMatch(/group/);
		expect(parsePantryPageOp({ op: 'renameGroup', group: null, name: 'X' })).toMatch(/group/);
		expect(parsePantryPageOp({ op: 'markdown', base: 'abc', text: '' })).toMatch(/base/);
		expect(parsePantryPageOp({ op: 'markdown', base: SHA })).toMatch(/text/);
		expect(parsePantryPageOp({ op: 'clear' })).toMatch(/Unknown/);
	});
});
