import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ingredientKey } from '@dishdown/core';
import { parseListOp } from '#lib/grocery-types.ts';
import { ListOpError } from './grocery-store.ts';
import { applyListOp } from './list-op.ts';
import { isPantryEvent } from './pantry-store.ts';
import { startNotesApp } from './test-helpers.ts';

let ctx: Awaited<ReturnType<typeof startNotesApp>> | null = null;

afterEach(async () => {
	await ctx?.cleanup();
	ctx = null;
});

const aislesFile = () => join(ctx!.dir, 'aisles.md');
const categoryOf = (items: { name: string; category: string }[], name: string) => items.find((i) => i.name === name)?.category;

describe('Move to aisle (#137)', () => {
	it('moves the item, writes aisles.md, notifies, and the same name goes there next time (plurals folded)', async () => {
		ctx = await startNotesApp({});
		await applyListOp(ctx!.app, { op: 'add', text: 'cebolas' }, null);
		expect(categoryOf(ctx!.app.grocery.list().items, 'cebolas')).toBe('Frutas e legumes');
		const notified = vi.fn();
		ctx!.app.grocery.subscribe(notified);

		const answer = await applyListOp(ctx!.app, { op: 'setAisle', key: ingredientKey('cebolas', ''), aisle: 'Mercado' }, 'ana');
		expect(categoryOf(answer.items, 'cebolas')).toBe('Mercado');
		expect(answer.aisles).toContain('Mercado');
		expect(answer.aisles.at(-1)).toBe('Outros');
		expect(await readFile(aislesFile(), 'utf8')).toBe('# Corredores\n\n## Mercado\n- Cebolas\n');
		expect(notified).toHaveBeenCalledTimes(1);

		// The list is cleared; "1 cebola" comes back in the household's aisle.
		await applyListOp(ctx!.app, { op: 'clear' }, null);
		const next = await applyListOp(ctx!.app, { op: 'add', text: '1 cebola' }, null);
		expect(categoryOf(next.items, 'cebola')).toBe('Mercado');

		// A retry writes nothing and does not notify.
		await applyListOp(ctx!.app, { op: 'setAisle', key: ingredientKey('cebola', ''), aisle: 'mercado' }, null);
		expect(notified).toHaveBeenCalledTimes(3); // clear and add, not the retry
	});

	it('back to its dictionary aisle removes the override; CRLF and the other lines keep their bytes', async () => {
		ctx = await startNotesApp({});
		const before = '# Corredores\r\n\r\n## Mercado\r\n- Cebolas\r\n- Batatas\r\n';
		await writeFile(aislesFile(), before);
		await ctx!.app.aisles.reload();
		const added = await applyListOp(ctx!.app, { op: 'add', text: 'cebola' }, null);
		expect(categoryOf(added.items, 'cebola')).toBe('Mercado');

		const answer = await applyListOp(ctx!.app, { op: 'setAisle', key: ingredientKey('cebola', ''), aisle: 'Frutas e legumes' }, null);
		expect(categoryOf(answer.items, 'cebola')).toBe('Frutas e legumes');
		expect(await readFile(aislesFile(), 'utf8')).toBe('# Corredores\r\n\r\n## Mercado\r\n- Batatas\r\n');
	});

	it('an edit of aisles.md outside the app applies after a reload', async () => {
		ctx = await startNotesApp({});
		await applyListOp(ctx!.app, { op: 'add', text: 'natas' }, null);
		await writeFile(aislesFile(), '## Frio\n- natas\n');
		expect(await ctx!.app.aisles.reload()).toBe(true);
		expect(categoryOf(ctx!.app.grocery.list().items, 'natas')).toBe('Frio');
	});

	it('refuses an aisles.md that ends in a code block', async () => {
		ctx = await startNotesApp({});
		await writeFile(aislesFile(), '# Corredores\n```\n');
		await expect(applyListOp(ctx!.app, { op: 'setAisle', key: ingredientKey('natas', ''), aisle: 'Frio' }, null)).rejects.toSatisfy(
			(e) => e instanceof ListOpError && e.code === 'aislesFenced'
		);
		expect(await readFile(aislesFile(), 'utf8')).toBe('# Corredores\n```\n');
	});

	it('validates the op', () => {
		expect(parseListOp({ op: 'setAisle', key: 'a|', aisle: '  Frio ' })).toEqual({ op: 'setAisle', key: 'a|', aisle: 'Frio' });
		for (const aisle of ['', ' ', 'a'.repeat(61), 'Frio\nx', '# Frio', '- Frio', 3]) {
			expect(typeof parseListOp({ op: 'setAisle', key: 'a|', aisle })).toBe('string');
		}
		expect(typeof parseListOp({ op: 'setAisle', aisle: 'Frio' })).toBe('string');
	});

	it('the data-folder watch picks up aisles.md', () => {
		const files = ['pantry.md', 'aisles.md'];
		expect(isPantryEvent('aisles.md', files)).toBe(true);
		expect(isPantryEvent('Aisles.MD', files)).toBe(true);
		expect(isPantryEvent('.aisles-abc.tmp', files)).toBe(false);
		expect(isPantryEvent('aisles.md')).toBe(false); // the default stays pantry.md alone
	});
});

describe('Arrange aisles (#145)', () => {
	it('puts the list in the household order, writes aisles.md, and Other stays last', async () => {
		ctx = await startNotesApp({});
		for (const text of ['cebola', 'natas', 'pão', 'parafusos']) await applyListOp(ctx!.app, { op: 'add', text }, null);
		const before = ctx!.app.grocery.list();
		expect(before.aisles.at(-1)).toBe('Outros');
		const notified = vi.fn();
		ctx!.app.grocery.subscribe(notified);

		const wanted = ['Laticínios e ovos', ...before.aisles.filter((a) => a !== 'Laticínios e ovos' && a !== 'Outros')];
		const answer = await applyListOp(ctx!.app, { op: 'arrangeAisles', order: wanted }, null);
		expect(answer.aisles).toEqual([...wanted, 'Outros']);
		expect(answer.items[0]!.name).toBe('natas');
		expect(answer.items.at(-1)!.category).toBe('Outros');
		expect(notified).toHaveBeenCalledTimes(1);
		const text = await readFile(aislesFile(), 'utf8');
		expect(text.startsWith('---\naisleOrder: arranged\n---\n# Corredores\n\n## Laticínios e ovos\n')).toBe(true);

		// The same order again writes nothing.
		await applyListOp(ctx!.app, { op: 'arrangeAisles', order: wanted }, null);
		expect(notified).toHaveBeenCalledTimes(1);

		// After arranging, a new aisle from "Move to aisle" comes before Other.
		const moved = await applyListOp(ctx!.app, { op: 'setAisle', key: ingredientKey('parafusos', ''), aisle: 'Drogaria' }, null);
		expect(moved.aisles.slice(-2)).toEqual(['Drogaria', 'Outros']);
	});

	it('keeps the item lines and CRLF when it moves sections', async () => {
		ctx = await startNotesApp({});
		await writeFile(aislesFile(), '## Mercado\r\n- Cebolas\r\n## Frio\r\n- Natas\r\n');
		await ctx!.app.aisles.reload();
		await applyListOp(ctx!.app, { op: 'arrangeAisles', order: ['Frio', 'Mercado'] }, null);
		expect(await readFile(aislesFile(), 'utf8')).toBe('---\r\naisleOrder: arranged\r\n---\r\n## Frio\r\n- Natas\r\n## Mercado\r\n- Cebolas\r\n');
	});

	it('validates the op', () => {
		expect(parseListOp({ op: 'arrangeAisles', order: [' Frio ', 'Mercado'] })).toEqual({ op: 'arrangeAisles', order: ['Frio', 'Mercado'] });
		expect(typeof parseListOp({ op: 'arrangeAisles', order: 'Frio' })).toBe('string');
		expect(typeof parseListOp({ op: 'arrangeAisles', order: ['# x'] })).toBe('string');
		expect(typeof parseListOp({ op: 'arrangeAisles', order: Array.from({ length: 101 }, (_, i) => `a${i}`) })).toBe('string');
	});
});
