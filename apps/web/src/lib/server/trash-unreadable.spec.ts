import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from './app-state.ts';
import { note, startNotesApp } from './test-helpers.ts';

// #194: a read error, which file modes cannot make for a test that runs as root.
const failing = vi.hoisted(() => ({ code: null as string | null, op: 'readFile', file: 'Guardada.md' }));
vi.mock('node:fs/promises', async (original) => {
	const real = await original<typeof import('node:fs/promises')>();
	const mayFail =
		(op: 'readFile' | 'unlink') =>
		(path: unknown, ...rest: unknown[]): unknown =>
			failing.code !== null && failing.op === op && String(path).endsWith(failing.file)
				? Promise.reject(Object.assign(new Error(`${failing.code}: test`), { code: failing.code }))
				: (real[op] as (...args: unknown[]) => unknown)(path, ...rest);
	return { ...real, readFile: mayFail('readFile'), unlink: mayFail('unlink') };
});

const ID = '2026-11-01T10-00-00-000Z/Apagada.md';
const TEXT = `![[foto.jpg]]\r\n${note(['- 1 ovo'], '\r\n')}`;
let app: AppState;
let dir: string;
let cleanup: () => Promise<void>;

beforeEach(async () => {
	Object.assign(failing, { code: null, op: 'readFile', file: 'Guardada.md' });
	({ app, dir, cleanup } = await startNotesApp({ 'Guardada.md': TEXT }));
	await mkdir(join(dir, 'images'), { recursive: true });
	await writeFile(join(dir, 'images', 'foto.jpg'), 'img');
	await mkdir(join(dir, 'trash', '2026-11-01T10-00-00-000Z'), { recursive: true });
	await writeFile(join(dir, 'trash', ID), TEXT);
});

afterEach(() => cleanup());

it.each(['EACCES', 'EBUSY', 'EIO'])('deletes no image when a kept note fails to read with %s', async (code) => {
	failing.code = code;
	const result = await app.trash.apply({ op: 'delete', id: ID });
	expect(result).toEqual({ entries: [], restored: null, deletedImages: [] });
	expect(existsSync(join(dir, 'images', 'foto.jpg'))).toBe(true);
});

it('takes a note that is gone since the listing as naming nothing', async () => {
	failing.code = 'ENOENT';
	const result = await app.trash.apply({ op: 'delete', id: ID });
	expect(result.deletedImages).toEqual(['images/foto.jpg']);
});

// #216: a trash file that is there, but cannot be read or deleted, is not "gone".
describe('a trash file that fails', () => {
	const inTrash = () => existsSync(join(dir, 'trash', ID));

	it.each(['readFile', 'unlink'])('refuses "Delete forever" when %s fails, and keeps the note', async (op) => {
		Object.assign(failing, { code: 'EACCES', op, file: 'Apagada.md' });
		await expect(app.trash.apply({ op: 'delete', id: ID })).rejects.toMatchObject({ code: 'trashNotErased', status: 500, params: { count: 1 } });
		expect(inTrash()).toBe(true);
	});

	it('empties what it can, erases the images of those notes, then says how many are left', async () => {
		await writeFile(join(dir, 'images', 'outra.jpg'), 'img');
		await writeFile(join(dir, 'trash', '2026-11-01T10-00-00-000Z', 'Outra.md'), `![[outra.jpg]]\n${note(['- 1 ovo'])}`);
		Object.assign(failing, { code: 'EBUSY', op: 'unlink', file: 'Apagada.md' });
		await expect(app.trash.apply({ op: 'empty' })).rejects.toMatchObject({ code: 'trashNotErased', params: { count: 1 } });
		expect((await app.trash.list()).map((e) => e.id)).toEqual([ID]);
		expect(existsSync(join(dir, 'images', 'outra.jpg'))).toBe(false);
		expect(existsSync(join(dir, 'images', 'foto.jpg'))).toBe(true);
	});

	it('refuses a restore of a note that cannot be read', async () => {
		Object.assign(failing, { code: 'EACCES', file: 'Apagada.md' });
		await expect(app.trash.restore(ID)).rejects.toMatchObject({ code: 'trashNotRestored', status: 500 });
		expect(inTrash()).toBe(true);
	});

	it('answers the restored recipe when only its trash file cannot be deleted', async () => {
		// Only the file in trash/: the restore's own temp file must stay deletable.
		Object.assign(failing, { code: 'EACCES', op: 'unlink', file: join('2026-11-01T10-00-00-000Z', 'Apagada.md') });
		expect(await app.trash.restore(ID)).toMatchObject({ title: 'Apagada', renamed: false });
		expect(inTrash()).toBe(true);
	});
});
