/**
 * Serves image files for GET /images/[...path], from `<data>/images` first and
 * from the recipes folder second (Obsidian attachments sit next to notes).
 *
 * Path checks, in order: reject NUL, backslashes, absolute paths, drive
 * letters, empty, "." and ".." segments; allow only image extensions; resolve
 * inside the root and check with path.relative that it stays inside; resolve
 * symlinks with realpath and check again; require a regular file.
 */
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { IMAGE_TYPES, imageExtension } from './attachments.ts';

export interface ImageRoots {
	imagesDir: string;
	recipesDir: string;
}

/** The segments of a safe relative path, or null. `path` is the decoded route parameter. */
export function safeImageSegments(path: string): string[] | null {
	if (!path || path.length > 1024) return null;
	if (path.includes('\0') || path.includes('\\')) return null;
	if (path.startsWith('/') || isAbsolute(path) || /^[a-zA-Z]:/.test(path)) return null;
	const segments = path.split('/');
	for (const segment of segments) {
		if (segment === '' || segment === '.' || segment === '..') return null;
		// A segment that still looks encoded was double-encoded: refuse it.
		if (/%(?:2e|2f|5c|00)/i.test(segment)) return null;
		if (/[\u0000-\u001f\u007f]/.test(segment)) return null;
	}
	if (imageExtension(path) === null) return null;
	return segments;
}

function inside(root: string, target: string): boolean {
	const rel = relative(root, target);
	return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..');
}

/** The real absolute path of an image file under one of the roots, or null. */
export async function findImageFile(roots: ImageRoots, path: string): Promise<string | null> {
	const segments = safeImageSegments(path);
	if (!segments) return null;
	for (const root of [roots.imagesDir, roots.recipesDir]) {
		const candidate = resolve(root, ...segments);
		if (!inside(root, candidate)) continue;
		try {
			const [realRoot, realFile] = await Promise.all([realpath(root), realpath(candidate)]);
			if (!inside(realRoot, realFile)) continue;
			if ((await stat(realFile)).isFile()) return realFile;
		} catch {
			// Not in this root.
		}
	}
	return null;
}

const NOT_FOUND = () =>
	new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });

/** The full response for an image request. 404 for anything unsafe or absent. */
export async function serveImage(roots: ImageRoots, path: string, request: Request): Promise<Response> {
	const file = await findImageFile(roots, path);
	if (!file) return NOT_FOUND();

	const ext = imageExtension(file);
	if (!ext) return NOT_FOUND();
	const info = await stat(file);
	const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;

	const headers = new Headers({
		'content-type': IMAGE_TYPES[ext]!,
		// Not `public`: behind basic auth, that would let a shared cache keep a household image (#81).
		'cache-control': 'private, max-age=3600, stale-while-revalidate=86400',
		etag,
		'last-modified': new Date(info.mtimeMs).toUTCString(),
		'x-content-type-options': 'nosniff'
	});
	// A same-origin SVG can carry script. This makes it inert when opened directly.
	if (ext === 'svg') headers.set('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");

	if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });

	headers.set('content-length', String(info.size));
	// A stream, not the whole file: an attachment next to a note can be several MB (#81).
	const body = request.method === 'HEAD' ? null : (Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>);
	return new Response(body, { status: 200, headers });
}
