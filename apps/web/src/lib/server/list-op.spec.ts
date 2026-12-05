import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ingredientKey } from '@dishdown/core';
import { ListOpError } from './grocery-store.ts';
import { applyListOp } from './list-op.ts';
import { startNotesApp } from './test-helpers.ts';

let ctx: Awaited<ReturnType<typeof startNotesApp>>;

afterEach(async () => {
	await ctx.cleanup();
});

const ARROZ = ingredientKey('arroz', 'kg');
const SAL = ingredientKey('sal', '');

async function refusal(run: () => Promise<unknown>): Promise<{ code: string; status: number }> {
	try {
		await run();
	} catch (e) {
		if (e instanceof ListOpError) return { code: e.code, status: e.status };
		throw e;
	}
	throw new Error('not refused');
}

describe('applyListOp', () => {
	it('runs a list op through the GroceryStore and answers the list with its undo', async () => {
		ctx = await startNotesApp({});
		await applyListOp(ctx.app, { op: 'add', text: 'sal' }, null);
		const answer = await applyListOp(ctx.app, { op: 'remove', key: SAL }, null);
		expect(answer.items).toEqual([]);
		expect(answer.undo).toMatch(/^[\w-]+$/);
	});

	it('adds to the pantry, notifies, and answers the list with the item covered', async () => {
		ctx = await startNotesApp({});
		await applyListOp(ctx.app, { op: 'add', text: 'sal' }, null);
		const notified = vi.fn();
		ctx.app.grocery.subscribe(notified);
		const answer = await applyListOp(ctx.app, { op: 'pantryAdd', key: SAL }, 'ana');
		expect(await readFile(join(ctx.dir, 'pantry.md'), 'utf8')).toBe('# Despensa\n\n- Sal\n');
		expect(answer.items[0]?.pantry?.state).toBe('covered');
		expect(answer.pantryChoices).toBeUndefined();
		expect(notified).toHaveBeenCalledTimes(1);
		// A retry adds nothing and does not notify.
		await applyListOp(ctx.app, { op: 'pantryAdd', key: SAL }, 'ana');
		expect(await readFile(join(ctx.dir, 'pantry.md'), 'utf8')).toBe('# Despensa\n\n- Sal\n');
		expect(notified).toHaveBeenCalledTimes(1);
	});

	it('adds the checked items to the pantry, skips covered ones, and answers the keys it added', async () => {
		ctx = await startNotesApp({});
		await writeFile(join(ctx.dir, 'pantry.md'), '- Sal\n');
		await ctx.app.pantry.reload();
		for (const text of ['sal', '2 kg arroz', 'pimenta', 'azeite']) await applyListOp(ctx.app, { op: 'add', text }, null);
		const PIMENTA = ingredientKey('pimenta', '');
		for (const key of [SAL, ARROZ, PIMENTA]) await applyListOp(ctx.app, { op: 'check', key, checked: true }, null);
		const notified = vi.fn();
		ctx.app.grocery.subscribe(notified);
		const answer = await applyListOp(ctx.app, { op: 'pantryAddChecked' }, null);
		expect(answer.pantryAdded).toEqual([ARROZ, PIMENTA]);
		expect(await readFile(join(ctx.dir, 'pantry.md'), 'utf8')).toBe('- Sal\n- Arroz\n- Pimenta\n');
		expect(notified).toHaveBeenCalledTimes(1);
		// Nothing checked is left that the pantry does not cover.
		const again = await applyListOp(ctx.app, { op: 'pantryAddChecked' }, null);
		expect(again.pantryAdded).toEqual([]);
		expect(notified).toHaveBeenCalledTimes(1);
		// The offer removes only those keys, and only while they are checked.
		const removed = await applyListOp(ctx.app, { op: 'removeChecked', keys: [ARROZ, PIMENTA] }, null);
		expect(removed.items.map((i) => i.key).sort()).toEqual([ingredientKey('azeite', ''), SAL].sort());
		expect(removed.undo).toMatch(/^[\w-]+$/);
	});

	it('answers the choices for an ambiguous remove, then removes the chosen line', async () => {
		ctx = await startNotesApp({});
		const before = '- *1 kg* arroz\n- *500 g* arroz\n';
		await writeFile(join(ctx.dir, 'pantry.md'), before);
		await ctx.app.pantry.reload();
		await applyListOp(ctx.app, { op: 'add', text: '2 kg arroz' }, null);
		const asked = await applyListOp(ctx.app, { op: 'pantryRemove', key: ARROZ }, null);
		expect(asked.pantryChoices).toEqual([
			{ index: 0, text: '- *1 kg* arroz' },
			{ index: 1, text: '- *500 g* arroz' }
		]);
		expect(await readFile(join(ctx.dir, 'pantry.md'), 'utf8')).toBe(before);
		const done = await applyListOp(ctx.app, { op: 'pantryRemove', key: ARROZ, line: { index: 0, text: '- *1 kg* arroz' } }, null);
		expect(done.pantryChoices).toBeUndefined();
		expect(await readFile(join(ctx.dir, 'pantry.md'), 'utf8')).toBe('- *500 g* arroz\n');
		expect(done.items[0]?.pantry).toMatchObject({ state: 'partial', toBuy: 1.5 });
	});

	it('answers a changed line as a conflict (409), and a line in a code block as pantryFenced', async () => {
		ctx = await startNotesApp({});
		await writeFile(join(ctx.dir, 'pantry.md'), '- Sal\n```\n- Arroz\n```\n');
		await ctx.app.pantry.reload();
		expect(await refusal(() => applyListOp(ctx.app, { op: 'pantryRemove', key: SAL, line: { index: 0, text: '- Pimenta' } }, null))).toEqual({
			code: 'conflict',
			status: 409
		});
		expect(await refusal(() => applyListOp(ctx.app, { op: 'pantryRemove', key: ARROZ, line: { index: 2, text: '- Arroz' } }, null))).toEqual({
			code: 'pantryFenced',
			status: 400
		});
	});
});
