import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppState } from './app-state.ts';
import { note, startNotesApp } from './test-helpers.ts';

// #194: a read error, which file modes cannot make for a test that runs as root.
const failing = vi.hoisted(() => ({ code: null as string | null }));
vi.mock('node:fs/promises', async (original) => {
	const real = await original<typeof import('node:fs/promises')>();
	const readFile = (path: unknown, ...rest: unknown[]): unknown =>
		failing.code !== null && String(path).endsWith('Guardada.md')
			? Promise.reject(Object.assign(new Error(`${failing.code}: test`), { code: failing.code }))
			: (real.readFile as (...args: unknown[]) => unknown)(path, ...rest);
	return { ...real, readFile };
});

const ID = '2026-11-01T10-00-00-000Z/Apagada.md';
const TEXT = `![[foto.jpg]]\r\n${note(['- 1 ovo'], '\r\n')}`;
let app: AppState;
let dir: string;
let cleanup: () => Promise<void>;

beforeEach(async () => {
	failing.code = null;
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
