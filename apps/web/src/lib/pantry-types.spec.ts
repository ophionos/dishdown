import { describe, expect, it } from 'vitest';
import { parsePantryPageOp, parsePantryUseOp } from './pantry-types.ts';

describe('parsePantryUseOp (#132)', () => {
	const KEPT = [{ key: 'arroz|g', line: { index: 3, text: '- *1 kg* arroz' } }];

	it('accepts a take and an undo', () => {
		expect(parsePantryUseOp({ op: 'take', slug: 'bolo', scale: 1.5, kept: KEPT })).toEqual({ op: 'take', slug: 'bolo', scale: 1.5, kept: KEPT });
		expect(parsePantryUseOp({ op: 'take', slug: 'bolo', scale: 1, kept: [] })).toEqual({ op: 'take', slug: 'bolo', scale: 1, kept: [] });
		expect(parsePantryUseOp({ op: 'undo', id: 'abcdEFGH_-12' })).toEqual({ op: 'undo', id: 'abcdEFGH_-12' });
	});

	it('refuses bad input', () => {
		expect(parsePantryUseOp(null)).toEqual(expect.any(String));
		expect(parsePantryUseOp({ op: 'take', slug: '', scale: 1, kept: [] })).toEqual(expect.any(String));
		expect(parsePantryUseOp({ op: 'take', slug: 'bolo', scale: 0, kept: [] })).toEqual(expect.any(String));
		expect(parsePantryUseOp({ op: 'take', slug: 'bolo', scale: 1, kept: [{ key: 'arroz|g' }] })).toEqual(expect.any(String));
		expect(parsePantryUseOp({ op: 'take', slug: 'bolo', scale: 1, kept: [{ key: '', line: KEPT[0]!.line }] })).toEqual(expect.any(String));
		expect(parsePantryUseOp({ op: 'undo', id: 'x' })).toEqual(expect.any(String));
		expect(parsePantryUseOp({ op: 'nope' })).toEqual(expect.any(String));
	});
});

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
