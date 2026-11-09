/**
 * URL slugs for recipes, derived only from the file path relative to the
 * recipes folder, so a slug survives restarts and edits to the file's content.
 *
 * "Sobremesas/Arroz doce rápido.md" -> "sobremesas-arroz-doce-rapido".
 *
 * Collisions ("Bolo.md" and "bolo.md", or "Arroz doce.md" and "arroz-doce.md")
 * are settled deterministically: the path that sorts first (shorter first, then
 * by code point) keeps the plain slug, and every other path gets
 * "-" + the first 6 hex digits of the SHA-256 of its NFC path. A hash, not an
 * ordinal ("-2"), so a suffixed slug never changes when other files come and
 * go. The one slug that can change is the plain one, when a new colliding path
 * sorts before its holder.
 */
import { createHash } from 'node:crypto';

export function pathHash(relPath: string): string {
	return createHash('sha256').update(relPath.normalize('NFC')).digest('hex').slice(0, 6);
}

/** The plain slug of a path, before collisions. Never empty. */
export function baseSlug(relPath: string): string {
	const slug = relPath
		.normalize('NFC')
		.replace(/\.md$/i, '')
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
	return slug || `recipe-${pathHash(relPath)}`;
}

function comparePaths(a: string, b: string): number {
	if (a.length !== b.length) return a.length - b.length;
	return a < b ? -1 : a > b ? 1 : 0;
}

/** Slug for every path. The result depends only on the set of paths, not their order. */
export function assignSlugs(paths: readonly string[]): Map<string, string> {
	const groups = new Map<string, string[]>();
	for (const path of paths) {
		const base = baseSlug(path);
		const group = groups.get(base);
		if (group) group.push(path);
		else groups.set(base, [path]);
	}

	const result = new Map<string, string>();
	const taken = new Set(groups.keys());
	for (const [base, group] of groups) {
		group.sort(comparePaths);
		group.forEach((path, i) => {
			if (i === 0) {
				result.set(path, base);
				return;
			}
			let slug = `${base}-${pathHash(path)}`;
			// A suffixed slug could equal another file's plain slug; extend the hash.
			for (let n = 8; taken.has(slug) && n <= 64; n += 2) {
				slug = `${base}-${createHash('sha256').update(path.normalize('NFC')).digest('hex').slice(0, n)}`;
			}
			taken.add(slug);
			result.set(path, slug);
		});
	}
	return result;
}
