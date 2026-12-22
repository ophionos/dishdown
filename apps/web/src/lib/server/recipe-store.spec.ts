import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listFiles } from './recipe-store.ts';

// #212: a folder that disappears between its parent's listing and its own.
const fault = vi.hoisted(() => ({ folder: '', code: 'ENOENT', times: 0 }));
vi.mock('node:fs/promises', async (original) => {
	const real = await original<typeof import('node:fs/promises')>();
	const readdir = async (path: unknown, options?: { recursive?: boolean }): Promise<unknown> => {
		// A recursive readdir reads the folder too, and rejects as a whole.
		const reads = options?.recursive || basename(String(path)) === fault.folder;
		if (fault.times > 0 && reads) {
			fault.times--;
			throw Object.assign(new Error(`${fault.code}: test`), { code: fault.code });
		}
		return (real.readdir as (...args: unknown[]) => unknown)(path, options);
	};
	return { ...real, readdir };
});

const md = (p: string) => p.endsWith('.md');
let root: string;

beforeEach(async () => {
	fault.times = 0;
	fault.folder = 'Doces';
	fault.code = 'ENOENT';
	root = await mkdtemp(join(tmpdir(), 'dishdown-list-'));
	await mkdir(join(root, 'Doces', 'Bolos'), { recursive: true });
	await mkdir(join(root, '.obsidian'));
	await writeFile(join(root, 'Sopa.md'), 'a');
	await writeFile(join(root, 'Doces', 'Bolos', 'Bolo.md'), 'b');
	await writeFile(join(root, '.obsidian', 'x.md'), 'c');
});

afterEach(() => rm(root, { recursive: true, force: true }));

const paths = async (strict: boolean) => (await listFiles(root, md, strict)).map((f) => f.path);

describe('listFiles', () => {
	it('lists subfolders, not hidden ones, and answers [] for an absent root', async () => {
		expect(await paths(false)).toEqual(['Doces/Bolos/Bolo.md', 'Sopa.md']);
		expect(await listFiles(join(root, 'nada'), md, true)).toEqual([]);
	});

	it.each([false, true])('lists again after a subfolder disappeared during the walk (strict: %s)', async (strict) => {
		fault.times = 1;
		expect(await paths(strict)).toEqual(['Doces/Bolos/Bolo.md', 'Sopa.md']);
	});

	it('keeps the other files when a subfolder stays absent, and throws when strict', async () => {
		fault.times = 3;
		expect(await paths(false)).toEqual(['Sopa.md']);
		fault.times = 3;
		await expect(paths(true)).rejects.toThrow('ENOENT');
	});

	it('throws for a subfolder that cannot be read', async () => {
		fault.code = 'EACCES';
		fault.times = 3;
		await expect(paths(false)).rejects.toThrow('EACCES');
	});
});
