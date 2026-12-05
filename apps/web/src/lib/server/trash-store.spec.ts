import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseTrashOp, trashStampTime } from '#lib/trash-types.ts';
import { startApp, type AppState } from './app-state.ts';
import { textHash } from './recipe-edit-store.ts';
import { TrashError } from './trash-store.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from './test-helpers.ts';

// Writes go to a temp copy of examples/pt-PT, never to examples/ itself.
let dir: string;
let app: AppState;
const SOPA = 'sopa-de-legumes'; // RecipeMD, CRLF on disk, with "# Sopa de legumes"
const recipe = (path: string) => join(dir, 'recipes', ...path.split('/'));

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'dd-trash-'));
	await cp(EXAMPLES_DATA_DIR, dir, { recursive: true, filter: (src) => !src.endsWith('.db') });
	app = await startApp({ env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: 'pt-PT' }, watch: false, log: capturingLogger(), database: ':memory:' });
});

afterEach(async () => {
	app.close();
	await rm(dir, { recursive: true, force: true });
});

async function rejects(p: Promise<unknown>): Promise<TrashError> {
	try {
		await p;
	} catch (e) {
		if (e instanceof TrashError) return e;
		throw e;
	}
	throw new Error('expected a TrashError');
}

/** Deletes a recipe the way the editor does; answers its trash id. */
async function remove(slug: string): Promise<string> {
	const data = await app.editor.load(slug);
	const result = await app.editor.apply(slug, { op: 'delete', base: data.base, renameTo: null });
	return (result as { trash: string }).trash.replace(/^trash\//, '');
}

/** Puts a file in the trash by hand, as an older delete would have. */
async function placeInTrash(id: string, text: string): Promise<void> {
	const file = join(dir, 'trash', ...id.split('/'));
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, text);
}

async function writeImage(path: string): Promise<void> {
	const file = join(dir, 'images', ...path.split('/'));
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, 'img');
}

describe('TrashStore: list', () => {
	it('lists deleted notes newest first, with the folder and the time of the delete', async () => {
		await placeInTrash('2026-11-01T10-00-00-000Z/Sobremesas/Pudim.md', '# Pudim\n');
		await placeInTrash('2026-11-20T08-30-00-000Z/Bolo.md', '# Bolo\n');
		await placeInTrash('old/Bolo.md', '# Bolo\n'); // not one Dishdown made: left out
		const entries = await app.trash.list();
		expect(entries).toEqual([
			{ id: '2026-11-20T08-30-00-000Z/Bolo.md', path: 'Bolo.md', title: 'Bolo', folder: '', deletedAt: '2026-11-20T08:30:00.000Z' },
			{
				id: '2026-11-01T10-00-00-000Z/Sobremesas/Pudim.md',
				path: 'Sobremesas/Pudim.md',
				title: 'Pudim',
				folder: 'Sobremesas',
				deletedAt: '2026-11-01T10:00:00.000Z'
			}
		]);
	});

	it('is empty when there is no trash folder', async () => {
		expect(existsSync(join(dir, 'trash'))).toBe(false);
		expect(await app.trash.list()).toEqual([]);
	});
});

describe('TrashStore: restore', () => {
	it('puts the note back with its bytes (CRLF), and plan meals link again', async () => {
		const before = await readFile(recipe('Sopa de legumes.md'), 'utf8');
		const almoco = app.plan.mealTypes()[0]!.id;
		app.plan.apply({ op: 'addEntry', date: '2026-11-10', mealTypeId: almoco, slug: SOPA, label: null, scale: 1 }, null);
		const id = await remove(SOPA);
		expect(app.plan.week('2026-11-09').days.flatMap((d) => d.entries)[0]!.recipe).toMatchObject({ slug: null });

		const result = await app.trash.apply({ op: 'restore', id });
		expect(result.restored).toEqual({ slug: SOPA, title: 'Sopa de legumes', renamed: false });
		expect(result.entries).toEqual([]);
		expect(await readFile(recipe('Sopa de legumes.md'), 'utf8')).toBe(before);
		expect(existsSync(join(dir, 'trash'))).toBe(true);
		expect(existsSync(join(dir, 'trash', id.split('/')[0]!))).toBe(false); // the empty stamp folder goes
		expect(app.plan.week('2026-11-09').days.flatMap((d) => d.entries)[0]!.recipe).toMatchObject({ slug: SOPA, path: 'Sopa de legumes.md' });
	});

	it('restores as "Name (2)" when the name is taken, with the # Title renamed and CRLF kept', async () => {
		const before = await readFile(recipe('Sopa de legumes.md'), 'utf8');
		const almoco = app.plan.mealTypes()[0]!.id;
		app.plan.apply({ op: 'addEntry', date: '2026-11-10', mealTypeId: almoco, slug: SOPA, label: null, scale: 1 }, null);
		const id = await remove(SOPA);
		const other = '# Sopa de legumes\r\n\r\nOutra sopa.\r\n';
		await writeFile(recipe('Sopa de legumes.md'), other);
		await app.index.sync();

		const result = await app.trash.apply({ op: 'restore', id });
		expect(result.restored).toMatchObject({ title: 'Sopa de legumes (2)', renamed: true });
		const restored = await readFile(recipe('Sopa de legumes (2).md'), 'utf8');
		expect(restored).toBe(before.replace('\r\n# Sopa de legumes\r\n', '\r\n# Sopa de legumes (2)\r\n'));
		expect(restored).not.toBe(before);
		expect(await readFile(recipe('Sopa de legumes.md'), 'utf8')).toBe(other);
		// The meal points at the original path, which is the other note now: no relink to (2).
		const entry = app.plan.week('2026-11-09').days.flatMap((d) => d.entries)[0]!;
		expect(entry.recipe).toMatchObject({ path: 'Sopa de legumes.md' });
		expect(app.index.byFilePath('Sopa de legumes (2).md')?.slug).toBe(result.restored!.slug);
	});

	it('takes the next free number', async () => {
		await placeInTrash('2026-11-01T10-00-00-000Z/Bolo.md', '# Bolo\n\nO antigo.\n');
		await writeFile(recipe('Bolo.md'), '# Bolo\n');
		await writeFile(recipe('Bolo (2).md'), '# Bolo (2)\n');
		await app.index.sync();
		const result = await app.trash.restore('2026-11-01T10-00-00-000Z/Bolo.md');
		expect(result).toMatchObject({ title: 'Bolo (3)', renamed: true });
		expect(await readFile(recipe('Bolo (3).md'), 'utf8')).toBe('# Bolo (3)\n\nO antigo.\n');
	});

	it('makes the folder again when it is gone', async () => {
		await placeInTrash('2026-11-01T10-00-00-000Z/Bebidas/Quentes/Chá.md', '# Chá\r\n\r\n- 1 saqueta de chá\r\n');
		const result = await app.trash.restore('2026-11-01T10-00-00-000Z/Bebidas/Quentes/Chá.md');
		expect(result).toMatchObject({ title: 'Chá', renamed: false });
		expect(await readFile(recipe('Bebidas/Quentes/Chá.md'), 'utf8')).toBe('# Chá\r\n\r\n- 1 saqueta de chá\r\n');
		expect(existsSync(join(dir, 'trash', '2026-11-01T10-00-00-000Z'))).toBe(false);
	});

	it('refuses an entry that is gone (404) and an id outside the trash', async () => {
		const gone = await rejects(app.trash.restore('2026-11-01T10-00-00-000Z/Nada.md'));
		expect(gone).toMatchObject({ code: 'trashEntryGone', status: 404 });
		await writeFile(join(dir, 'secret.md'), '# x\n');
		for (const id of ['2026-11-01T10-00-00-000Z/../../secret.md', '../secret.md', 'secret.md', '2026/.hidden.md']) {
			expect(await rejects(app.trash.restore(id))).toMatchObject({ code: 'trashEntryGone' });
		}
		expect(existsSync(join(dir, 'secret.md'))).toBe(true);
	});

	it('restoring twice at once restores the note once', async () => {
		const id = await remove(SOPA);
		const results = await Promise.allSettled([app.trash.restore(id), app.trash.restore(id)]);
		expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
		expect(existsSync(recipe('Sopa de legumes (2).md'))).toBe(false);
	});
});

describe('TrashStore: delete forever and empty', () => {
	it('erases the note and the images only it names; images another note names stay', async () => {
		await writeImage('cooked/abc-123.jpg');
		await writeImage('Bolo antigo.jpg');
		await writeImage('shared.png');
		await writeImage('a.jpg'); // named by nothing: "banana.jpg" in the note is not "a.jpg"
		await writeFile(recipe('Outra.md'), '# Outra\n\n![[SHARED.png]]\n');
		await placeInTrash(
			'2026-11-01T10-00-00-000Z/Bolo.md',
			'---\r\nimage: images/Bolo%20antigo.jpg\r\ncookHistory:\r\n  - photo: images/cooked/abc-123.jpg\r\n---\r\n![[shared.png]] banana.jpg\r\n'
		);
		await app.index.sync();

		const result = await app.trash.apply({ op: 'delete', id: '2026-11-01T10-00-00-000Z/Bolo.md' });
		expect(result.entries).toEqual([]);
		expect(result.deletedImages.sort()).toEqual(['images/Bolo antigo.jpg', 'images/cooked/abc-123.jpg']);
		expect(existsSync(join(dir, 'trash', '2026-11-01T10-00-00-000Z'))).toBe(false);
		expect(existsSync(join(dir, 'images', 'shared.png'))).toBe(true);
		expect(existsSync(join(dir, 'images', 'a.jpg'))).toBe(true);
	});

	it('keeps an image that a note still in the trash names', async () => {
		await writeImage('pudim.webp');
		await placeInTrash('2026-11-01T10-00-00-000Z/Pudim.md', 'image: pudim.webp\n');
		await placeInTrash('2026-11-02T10-00-00-000Z/Pudim.md', 'image: pudim.webp\n');
		const result = await app.trash.apply({ op: 'delete', id: '2026-11-01T10-00-00-000Z/Pudim.md' });
		expect(result.deletedImages).toEqual([]);
		expect(result.entries.map((e) => e.id)).toEqual(['2026-11-02T10-00-00-000Z/Pudim.md']);
		expect(existsSync(join(dir, 'images', 'pudim.webp'))).toBe(true);
	});

	it('never deletes images beside the notes in recipes/', async () => {
		await placeInTrash('2026-11-01T10-00-00-000Z/Lemon.md', '![[lemon-cake.svg]]\n');
		await rm(recipe('Lemon Yogurt Cake.md')); // the only note that named it
		await app.trash.apply({ op: 'delete', id: '2026-11-01T10-00-00-000Z/Lemon.md' });
		expect(existsSync(recipe('lemon-cake.svg'))).toBe(true);
	});

	it('refuses an entry that is gone (404)', async () => {
		expect(await rejects(app.trash.apply({ op: 'delete', id: '2026-11-01T10-00-00-000Z/Nada.md' }))).toMatchObject({ code: 'trashEntryGone', status: 404 });
	});

	it('empties the trash: every note, then the images only they named', async () => {
		await writeImage('x.jpg');
		const sopa = await remove(SOPA);
		await placeInTrash('2026-11-01T10-00-00-000Z/Sobremesas/Pudim.md', '![](../images/x.jpg)\n');
		await writeFile(join(dir, 'trash', 'notes.txt'), 'not a note');
		const result = await app.trash.apply({ op: 'empty' });
		expect(result.entries).toEqual([]);
		expect(result.deletedImages).toEqual(['images/x.jpg']);
		expect(existsSync(join(dir, 'trash', sopa))).toBe(false);
		expect(existsSync(join(dir, 'trash', 'notes.txt'))).toBe(true); // only notes it listed go
		expect(textHash(await readFile(join(dir, 'trash', 'notes.txt'), 'utf8'))).toBe(textHash('not a note'));
	});

	it('empty with nothing in the trash changes nothing', async () => {
		expect(await app.trash.apply({ op: 'empty' })).toEqual({ entries: [], restored: null, deletedImages: [] });
	});
});

describe('trash types', () => {
	it('parses the ops', () => {
		expect(parseTrashOp({ op: 'restore', id: 'a/b.md' })).toEqual({ op: 'restore', id: 'a/b.md' });
		expect(parseTrashOp({ op: 'delete', id: 'a/b.md' })).toEqual({ op: 'delete', id: 'a/b.md' });
		expect(parseTrashOp({ op: 'empty' })).toEqual({ op: 'empty' });
		expect(typeof parseTrashOp({ op: 'restore' })).toBe('string');
		expect(typeof parseTrashOp({ op: 'restore', id: 'x'.repeat(451) })).toBe('string');
		expect(typeof parseTrashOp({ op: 'purge' })).toBe('string');
		expect(typeof parseTrashOp(null)).toBe('string');
	});

	it('reads the time from a stamp Dishdown made, and nothing else', () => {
		expect(trashStampTime('2026-11-27T10-00-00-000Z')).toBe('2026-11-27T10:00:00.000Z');
		expect(trashStampTime('2026-13-27T10-00-00-000Z')).toBeNull();
		expect(trashStampTime('2026')).toBeNull();
	});
});
