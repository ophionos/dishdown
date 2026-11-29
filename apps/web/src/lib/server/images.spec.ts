import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findImageFile, safeImageSegments, serveImage } from './images.ts';
import { AttachmentIndex } from './attachments.ts';

let dir: string;
let roots: { imagesDir: string; recipesDir: string };

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'dishdown-images-'));
	roots = { imagesDir: join(dir, 'data', 'images'), recipesDir: join(dir, 'data', 'recipes') };
	await mkdir(join(roots.imagesDir, 'sub'), { recursive: true });
	await mkdir(join(roots.recipesDir, 'Sobremesas'), { recursive: true });
	await writeFile(join(roots.imagesDir, 'a.png'), 'png-bytes');
	await writeFile(join(roots.imagesDir, 'sub', 'b c.jpg'), 'jpg-bytes');
	await writeFile(join(roots.imagesDir, 'x.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
	await writeFile(join(roots.recipesDir, 'Sobremesas', 'doce.webp'), 'webp-bytes');
	await writeFile(join(roots.recipesDir, 'Sobremesas', 'Doce.md'), '# Doce');
	// Outside both roots, next to the data folder.
	await writeFile(join(dir, 'secret.png'), 'secret');
	await writeFile(join(dir, 'data', 'secret.png'), 'secret');
});

afterAll(async () => {
	await rm(dir, { recursive: true, force: true });
});

const get = (path: string, headers: Record<string, string> = {}) =>
	serveImage(roots, path, new Request('http://localhost/images/x', { headers }));

describe('safeImageSegments', () => {
	it.each([
		'../secret.png',
		'sub/../../secret.png',
		'..',
		'./a.png',
		'sub//b.jpg',
		'/etc/passwd.png',
		'C:/Windows/win.png',
		'c:secret.png',
		'sub\\..\\..\\secret.png',
		'..\\secret.png',
		'a.png\0.png',
		'%2e%2e/secret.png',
		'%2e%2e%2fsecret.png',
		'sub%5c..%5csecret.png',
		'a.png%00.png',
		'',
		'a.md',
		'Sobremesas/Doce.md',
		'a.png.exe',
		'a'
	])('rejects %j', (path) => {
		expect(safeImageSegments(path)).toBeNull();
	});

	it('accepts a plain relative image path', () => {
		expect(safeImageSegments('sub/b c.jpg')).toEqual(['sub', 'b c.jpg']);
		expect(safeImageSegments('A.PNG')).toEqual(['A.PNG']);
	});
});

describe('serveImage', () => {
	it('serves from images/ with the right headers', async () => {
		const res = await get('a.png');
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toBe('image/png');
		expect(res.headers.get('cache-control')).toContain('max-age=3600');
		// Behind basic auth, `public` would let a shared cache keep a household image.
		expect(res.headers.get('cache-control')).toMatch(/^private\b/);
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
		expect(res.headers.get('etag')).toMatch(/^W\/"/);
		expect(await res.text()).toBe('png-bytes');
	});

	it('serves a nested path with a space', async () => {
		const res = await get('sub/b c.jpg');
		expect(res.headers.get('content-type')).toBe('image/jpeg');
		expect(await res.text()).toBe('jpg-bytes');
	});

	it('falls back to an attachment next to the recipes', async () => {
		const res = await get('Sobremesas/doce.webp');
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toBe('image/webp');
	});

	it('never serves a recipe file', async () => {
		expect((await get('Sobremesas/Doce.md')).status).toBe(404);
	});

	it('sandboxes an SVG', async () => {
		const res = await get('x.svg');
		expect(res.headers.get('content-type')).toBe('image/svg+xml');
		expect(res.headers.get('content-security-policy')).toContain('sandbox');
	});

	it('answers 304 to a matching If-None-Match', async () => {
		const first = await get('a.png');
		const second = await get('a.png', { 'if-none-match': first.headers.get('etag')! });
		expect(second.status).toBe(304);
		expect(await second.text()).toBe('');
	});

	it.each(['../secret.png', '../../secret.png', '%2e%2e/secret.png', 'sub%5c..%5c..%5csecret.png', 'missing.png'])(
		'answers 404 to %j',
		async (path) => {
			const res = await get(path);
			expect(res.status).toBe(404);
			expect(await res.text()).toBe('Not found');
		}
	);

	it('answers 404 to an absolute path, even one that exists', async () => {
		expect((await get(join(dir, 'secret.png'))).status).toBe(404);
		expect((await get(join(dir, 'secret.png').replace(/\\/g, '/'))).status).toBe(404);
	});

	it('does not follow a symlink out of the root', async (ctx) => {
		try {
			await symlink(join(dir, 'secret.png'), join(roots.imagesDir, 'link.png'));
		} catch {
			ctx.skip(); // Windows without symlink rights.
			return;
		}
		expect(await findImageFile(roots, 'link.png')).toBeNull();
		expect((await get('link.png')).status).toBe(404);
	});
});

describe('AttachmentIndex', () => {
	it('resolves names like Obsidian: beside the note, images/, recipes/, then by name', async () => {
		const attachments = new AttachmentIndex(roots.imagesDir, roots.recipesDir);
		await attachments.scan();
		expect(attachments.resolveUrl('doce.webp', 'Sobremesas/Doce.md')).toBe('/images/Sobremesas/doce.webp');
		expect(attachments.resolveUrl('![[doce.webp]]', 'Other.md')).toBe('/images/Sobremesas/doce.webp');
		expect(attachments.resolveUrl('b c.jpg', 'Other.md')).toBe('/images/sub/b%20c.jpg');
		expect(attachments.resolveUrl('sub/b%20c.jpg', 'Other.md')).toBe('/images/sub/b%20c.jpg');
		expect(attachments.resolveUrl('A.PNG', 'Other.md')).toBe('/images/a.png');
		expect(attachments.resolveUrl('https://example.com/p.jpg', 'Other.md')).toBe('https://example.com/p.jpg');
		expect(attachments.resolveUrl('../secret.png', 'Other.md')).toBeNull();
		expect(attachments.resolveUrl('Doce.md', 'Other.md')).toBeNull();
		expect(attachments.resolveUrl('javascript:alert(1)', 'Other.md')).toBeNull();
	});
});
