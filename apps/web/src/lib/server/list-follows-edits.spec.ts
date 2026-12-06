/**
 * #187: list amounts follow an edit of a listed or planned recipe. After a sync that
 * added or changed a note, the rows are computed again from the index.
 */
import { cp, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ingredientKey } from '@dishdown/core';
import { startApp, type AppState } from './app-state.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from './test-helpers.ts';

// Writes go to a temp copy of examples/pt-PT, never to examples/ itself.
let dir: string;
let app: AppState;
const MON = '2026-11-09';
const SOPA = 'Sopa de legumes.md'; // RecipeMD, CRLF on disk
const CEBOLA = ingredientKey('cebola', '');
const CENOURA = ingredientKey('cenoura', '');
const CURGETE = ingredientKey('curgete', '');
const file = (name: string) => join(dir, 'recipes', name);

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'dd-follow-'));
	await cp(EXAMPLES_DATA_DIR, dir, { recursive: true, filter: (src) => !src.endsWith('.db') });
	app = await startApp({ env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: 'pt-PT' }, watch: false, log: capturingLogger(), database: ':memory:' });
});

afterEach(async () => {
	app.close();
	await rm(dir, { recursive: true, force: true });
});

/** Edits the note outside the app (as Obsidian would) and syncs. Keeps the CRLF line endings. */
async function editSopa(...pairs: [string, string][]): Promise<void> {
	let text = await readFile(file(SOPA), 'utf8');
	expect(text).toContain('\r\n');
	for (const [from, to] of pairs) {
		expect(text).toContain(from);
		text = text.replace(from, to);
	}
	await writeFile(file(SOPA), text);
	await app.index.sync();
}

const item = (key: string) => app.grocery.list().items.find((i) => i.key === key);
const recipeKeys = () => app.grocery.recipeOnList(SOPA)?.keys ?? null;

function planSopa(scale = 1): number {
	const jantar = app.plan.mealTypes()[1]!.id;
	app.plan.apply({ op: 'addEntry', date: MON, mealTypeId: jantar, slug: 'sopa-de-legumes', label: null, scale }, null);
	app.plan.apply({ op: 'addToList', from: MON, to: MON }, null);
	return app.plan.week(MON).days[0]!.entries[0]!.id;
}

describe('the list follows an edit of a listed recipe (#187)', () => {
	beforeEach(() => {
		app.grocery.apply({ op: 'setRecipe', slug: 'sopa-de-legumes', scale: 2, keys: [CEBOLA, CENOURA] }, null);
	});

	it('recomputes the selected keys at the reader scale, and keeps the check of a changed amount', async () => {
		app.grocery.apply({ op: 'check', key: CEBOLA, checked: true }, null);
		expect(item(CEBOLA)?.quantity).toBe(2);
		const revisions: number[] = [];
		app.grocery.subscribe((r) => revisions.push(r));
		await editSopa(['- *1* cebola', '- *3* cebola']);
		expect(item(CEBOLA)?.quantity).toBe(6);
		expect(item(CEBOLA)?.checked).toBe(true);
		expect(new Set(recipeKeys())).toEqual(new Set([CEBOLA, CENOURA]));
		expect(app.grocery.recipeOnList(SOPA)?.scale).toBe(2);
		expect(revisions).toHaveLength(1);
	});

	it('adds no line the reader did not select, and drops a selected line whose key changed', async () => {
		app.grocery.apply({ op: 'check', key: CENOURA, checked: true }, null);
		await editSopa(['- *1* cenoura', '- *2* nabos'], ['- *1* cebola', '- *1* cebola\r\n- *1* alho francês']);
		expect(recipeKeys()).toEqual([CEBOLA]);
		expect(item(CENOURA)).toBeUndefined();
		expect(item(CURGETE)).toBeUndefined();
		expect(app.grocery.list().items.some((i) => i.key.startsWith('nabo'))).toBe(false);
		expect(app.grocery.list().items.some((i) => i.key.startsWith('alho'))).toBe(false);
		// The check of the key that left is pruned: it does not come back with the key.
		app.grocery.apply({ op: 'add', text: 'cenoura' }, null);
		expect(item(CENOURA)?.checked).toBe(false);
	});

	it('keeps the rows with their last amounts when the note is gone, and follows it when it is back', async () => {
		await rename(file(SOPA), join(dir, 'away.md'));
		await app.index.sync();
		expect(recipeKeys()).toEqual(expect.arrayContaining([CEBOLA, CENOURA]));
		expect(item(CEBOLA)?.quantity).toBe(2);
		const text = (await readFile(join(dir, 'away.md'), 'utf8')).replace('- *1* cebola', '- *2* cebola');
		await rm(join(dir, 'away.md'));
		await writeFile(file(SOPA), text);
		await app.index.sync();
		expect(item(CEBOLA)?.quantity).toBe(4);
	});

	it('writes nothing and notifies nobody when the amounts did not change', async () => {
		planSopa();
		const revisions: number[] = [];
		app.grocery.subscribe((r) => revisions.push(r));
		// A note that nothing refers to: no notice.
		await writeFile(file('Arroz de tomate com ovo.md'), (await readFile(file('Arroz de tomate com ovo.md'), 'utf8')) + '\nMais uma nota.\n');
		await app.index.sync();
		expect(revisions).toHaveLength(0);
		// Rows that match the note are not written again.
		expect(app.grocery.refreshRecipeRows()).toBe(false);
		expect(app.plan.refreshListRows(new Date().toISOString())).toBe(false);
		await editSopa(['Esta receita', 'Esta sopa']);
		expect(app.grocery.refreshRecipeRows()).toBe(false);
		expect(app.plan.refreshListRows(new Date().toISOString())).toBe(false);
		expect(item(CEBOLA)?.quantity).toBe(3);
	});

	it('follows an LF note too', async () => {
		await writeFile(file(SOPA), (await readFile(file(SOPA), 'utf8')).replace(/\r\n/g, '\n').replace('- *1* cebola', '- *5* cebola'));
		await app.index.sync();
		expect(item(CEBOLA)?.quantity).toBe(10);
	});
});

describe('the list follows an edit of a planned recipe (#187)', () => {
	it('takes every line again at the meal scale, and only a new key starts unchecked', async () => {
		planSopa(2);
		app.grocery.apply({ op: 'check', key: CEBOLA, checked: true }, null);
		app.grocery.apply({ op: 'check', key: CENOURA, checked: true }, null);
		await editSopa(['- *1* cebola', '- *3* cebola'], ['- *1* cenoura', '- *1* cenoura\r\n- *1* alho francês']);
		expect(item(CEBOLA)?.quantity).toBe(6);
		expect(item(CEBOLA)?.checked).toBe(true);
		expect(item(CENOURA)?.checked).toBe(true);
		const alho = app.grocery.list().items.find((i) => i.key.startsWith('alho'));
		expect(alho?.quantity).toBe(2);
		expect(alho?.checked).toBe(false);
		expect(app.plan.week(MON).days[0]!.entries[0]!.onList).toBe(true);
	});

	it('drops the meal rows of a line that left the note, with its check', async () => {
		planSopa();
		app.grocery.apply({ op: 'check', key: CURGETE, checked: true }, null);
		await editSopa(['- *1* curgete\r\n', '']);
		expect(item(CURGETE)).toBeUndefined();
		app.grocery.apply({ op: 'add', text: 'curgete' }, null);
		expect(item(CURGETE)?.checked).toBe(false);
	});

	it('keeps the meal rows of a note that is gone', async () => {
		planSopa();
		await rename(file(SOPA), join(dir, 'away.md'));
		await app.index.sync();
		expect(item(CEBOLA)?.quantity).toBe(1);
	});

	it('updates the recipe rows and the meal rows of one note in one notice', async () => {
		planSopa();
		app.grocery.apply({ op: 'setRecipe', slug: 'sopa-de-legumes', scale: 1, keys: [CEBOLA] }, null);
		expect(item(CEBOLA)?.quantity).toBe(2);
		const revisions: number[] = [];
		app.grocery.subscribe((r) => revisions.push(r));
		await editSopa(['- *1* cebola', '- *2* cebola']);
		expect(item(CEBOLA)?.quantity).toBe(4);
		expect(revisions).toHaveLength(1);
	});
});
