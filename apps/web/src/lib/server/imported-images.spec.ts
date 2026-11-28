import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deleteUnusedUploads, UNUSED_UPLOAD_AGE_MS } from './imported-images.ts';

const NOW = Date.parse('2026-11-28T12:00:00Z');
const OLD = NOW - UNUSED_UPLOAD_AGE_MS - 60_000;
const NEW = NOW - 60_000;

let data: string;
let dirs: { dataDir: string; recipesDir: string; trashDir: string };

function upload(name: string, mtime: number): string {
	const dir = join(data, 'images', 'imported');
	mkdirSync(dir, { recursive: true });
	const file = join(dir, name);
	writeFileSync(file, 'x');
	utimesSync(file, mtime / 1000, mtime / 1000);
	return file;
}

function note(root: string, path: string, text: string): void {
	const file = join(root, ...path.split('/'));
	mkdirSync(join(file, '..'), { recursive: true });
	writeFileSync(file, text);
}

beforeEach(() => {
	data = mkdtempSync(join(tmpdir(), 'dishdown-uploads-'));
	dirs = { dataDir: data, recipesDir: join(data, 'recipes'), trashDir: join(data, 'trash') };
	mkdirSync(dirs.recipesDir);
});

afterEach(() => {
	rmSync(data, { recursive: true, force: true });
});

describe('deleteUnusedUploads', () => {
	it('deletes an old upload that no note names', async () => {
		const file = upload('bolo-1a2b3c4d.jpg', OLD);
		note(dirs.recipesDir, 'Bolo.md', '---\nimage: images/imported/other-00000000.jpg\n---\n');
		expect(await deleteUnusedUploads({ ...dirs, now: NOW })).toEqual(['images/imported/bolo-1a2b3c4d.jpg']);
		expect(existsSync(file)).toBe(false);
	});

	it('keeps an upload younger than the age limit', async () => {
		const file = upload('bolo-1a2b3c4d.jpg', NEW);
		expect(await deleteUnusedUploads({ ...dirs, now: NOW })).toEqual([]);
		expect(existsSync(file)).toBe(true);
	});

	it('keeps an upload that a note names by path, by name, or as a wikilink, in any case', async () => {
		const a = upload('a-11111111.jpg', OLD);
		const b = upload('b-22222222.webp', OLD);
		const c = upload('c-33333333.png', OLD);
		note(dirs.recipesDir, 'A.md', '---\nimage: images/imported/a-11111111.jpg\n---\n');
		note(dirs.recipesDir, 'sub/B.md', '---\r\nimage: B-22222222.WEBP\r\n---\r\n');
		note(dirs.recipesDir, 'C.md', 'Text\n\n![[c-33333333.png]]\n');
		expect(await deleteUnusedUploads({ ...dirs, now: NOW })).toEqual([]);
		for (const f of [a, b, c]) expect(existsSync(f)).toBe(true);
	});

	it('keeps an upload that a note in the trash names, so a restored note keeps its image', async () => {
		const file = upload('bolo-1a2b3c4d.jpg', OLD);
		note(dirs.trashDir, '2026-11-27T10-00-00-000Z/Bolo.md', '---\nimage: images/imported/bolo-1a2b3c4d.jpg\n---\n');
		expect(await deleteUnusedUploads({ ...dirs, now: NOW })).toEqual([]);
		expect(existsSync(file)).toBe(true);
	});

	it('never deletes a file whose name the server did not make', async () => {
		const file = upload('My Photo.JPG', OLD);
		const sub = join(data, 'images', 'imported', 'folder');
		mkdirSync(sub);
		writeFileSync(join(sub, 'x-11111111.jpg'), 'x');
		utimesSync(join(sub, 'x-11111111.jpg'), OLD / 1000, OLD / 1000);
		expect(await deleteUnusedUploads({ ...dirs, now: NOW })).toEqual([]);
		expect(existsSync(file)).toBe(true);
		expect(existsSync(join(sub, 'x-11111111.jpg'))).toBe(true);
	});

	it('answers nothing when the folder does not exist', async () => {
		expect(await deleteUnusedUploads({ ...dirs, now: NOW })).toEqual([]);
	});
});
