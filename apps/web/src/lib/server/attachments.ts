/**
 * Image attachments: files in `<data>/images` and image files next to the
 * recipes in `<data>/recipes`. Obsidian notes name attachments by file name
 * (`![[photo.jpg]]`, `image: photo.jpg`), so a reference resolves by path first
 * and by name second, like Obsidian's link resolution.
 *
 * URLs: `/images/<path relative to its root>`, each segment URI-encoded. The
 * image route looks in `images/` first and `recipes/` second, the same order
 * as the scan below, so the URL and the route agree. (A file whose relative
 * path exists in both roots is served from `images/`.)
 */
import { listFiles } from './recipe-store.ts';
import { resolveImageTarget } from '@dishdown/core';

/** Extensions the image route serves, with their content types. */
export const IMAGE_TYPES: Readonly<Record<string, string>> = {
	avif: 'image/avif',
	bmp: 'image/bmp',
	gif: 'image/gif',
	jpeg: 'image/jpeg',
	jpg: 'image/jpeg',
	png: 'image/png',
	svg: 'image/svg+xml',
	webp: 'image/webp'
};

export function imageExtension(path: string): string | null {
	const ext = path.match(/\.([^./]+)$/)?.[1]?.toLowerCase();
	return ext !== undefined && Object.hasOwn(IMAGE_TYPES, ext) ? ext : null;
}

export type AttachmentRoot = 'images' | 'recipes';

export interface Attachment {
	root: AttachmentRoot;
	/** Relative to its root, "/" separated. */
	path: string;
}

const ABSOLUTE_URL_RE = /^https?:\/\//i;

export function imageUrl(relPath: string): string {
	return '/images/' + relPath.split('/').map((s) => encodeURIComponent(s)).join('/');
}

export function safeDecode(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

/** "a/./b/../c" -> "a/c"; null when it climbs out of the root or is absolute. */
function normaliseRelative(path: string): string | null {
	if (path.includes('\0') || path.includes('\\') || path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return null;
	const out: string[] = [];
	for (const part of path.split('/')) {
		if (part === '' || part === '.') continue;
		if (part === '..') {
			if (out.length === 0) return null;
			out.pop();
			continue;
		}
		out.push(part);
	}
	return out.length > 0 ? out.join('/') : null;
}

export class AttachmentIndex {
	/** "images:<path>" and "recipes:<path>", exact spelling. */
	private exact = new Set<string>();
	/** Lower-cased NFC file name -> attachments, images root first, then shorter paths. */
	private byName = new Map<string, Attachment[]>();
	/** Changes whenever the set of files changes. */
	signature = '';

	constructor(
		private readonly imagesDir: string,
		private readonly recipesDir: string
	) {}

	/** Rescans both roots. Returns true when the set of files changed. */
	async scan(): Promise<boolean> {
		const accept = (p: string) => imageExtension(p) !== null;
		const [images, recipes] = await Promise.all([listFiles(this.imagesDir, accept), listFiles(this.recipesDir, accept)]);
		const all: Attachment[] = [
			...images.map((f): Attachment => ({ root: 'images', path: f.path })),
			...recipes.map((f): Attachment => ({ root: 'recipes', path: f.path }))
		];
		const signature = all.map((a) => `${a.root}:${a.path}`).join('\n');
		if (signature === this.signature) return false;

		this.signature = signature;
		this.exact = new Set(all.map((a) => `${a.root}:${a.path}`));
		this.byName = new Map();
		for (const a of all) {
			const name = a.path.slice(a.path.lastIndexOf('/') + 1).normalize('NFC').toLowerCase();
			const list = this.byName.get(name) ?? [];
			list.push(a);
			this.byName.set(name, list);
		}
		for (const list of this.byName.values()) {
			list.sort((x, y) => (x.root === y.root ? x.path.length - y.path.length || (x.path < y.path ? -1 : 1) : x.root === 'images' ? -1 : 1));
		}
		return true;
	}

	private has(root: AttachmentRoot, path: string): boolean {
		return this.exact.has(`${root}:${path}`);
	}

	/**
	 * Resolves an image reference from a note to an attachment. `value` is a
	 * frontmatter value or a body reference: "photo.jpg", "![[photo.jpg]]",
	 * "Attachments/photo.jpg", "photo%20one.jpg". `recipePath` is the note's
	 * path relative to the recipes folder. Order: next to the note, then
	 * `images/<value>`, then `recipes/<value>`, then by file name anywhere.
	 */
	resolve(value: string, recipePath: string): Attachment | null {
		const raw = resolveImageTarget(value).split(/[?#]/, 1)[0] ?? '';
		const target = normaliseRelative(safeDecode(raw).replace(/^\.\//, ''));
		if (!target || imageExtension(target) === null) return null;

		const slash = recipePath.lastIndexOf('/');
		const recipeDir = slash > 0 ? recipePath.slice(0, slash) : '';
		const besideNote = recipeDir ? normaliseRelative(`${recipeDir}/${target}`) : target;
		if (besideNote && this.has('recipes', besideNote)) return { root: 'recipes', path: besideNote };
		// A path relative to the data folder: "images/cooked/x.jpg" (cook history photos).
		if (target.startsWith('images/') && this.has('images', target.slice(7))) return { root: 'images', path: target.slice(7) };
		if (this.has('images', target)) return { root: 'images', path: target };
		if (this.has('recipes', target)) return { root: 'recipes', path: target };

		const name = target.slice(target.lastIndexOf('/') + 1).normalize('NFC').toLowerCase();
		return this.byName.get(name)?.[0] ?? null;
	}

	/** The URL for an image reference: an external http(s) URL as is, else /images/..., else null. */
	resolveUrl(value: string, recipePath: string): string | null {
		const trimmed = value.trim();
		if (ABSOLUTE_URL_RE.test(trimmed)) return trimmed;
		const found = this.resolve(trimmed, recipePath);
		return found ? imageUrl(found.path) : null;
	}
}
