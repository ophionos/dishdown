/**
 * Cleanup of `images/imported/`. "Review in the form" on /import uploads the
 * image before /new opens (`RecipeEditStore.saveUpload`); when the user leaves
 * the form without saving, nothing refers to the file. This deletes such files
 * once they are older than a day.
 *
 * A file is in use when the text of any note names it, by path or by file name
 * (Obsidian resolves `image: name.jpg` and `![[name.jpg]]` by name), in any
 * letter case. Notes in the trash count too, so a restored note keeps its image.
 * Only flat files with a server-made name are candidates.
 */
import { readdir, readFile, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { IMPORT_IMAGE_DIR, UPLOAD_PATH } from '#lib/recipe-edit-types.ts';
import { listFiles } from './recipe-store.ts';

/** An upload this old with no note that names it is deleted. */
export const UNUSED_UPLOAD_AGE_MS = 24 * 60 * 60 * 1000;

export interface UploadCleanupDirs {
	dataDir: string;
	recipesDir: string;
	/** `trash/` next to `recipes/` (`FsRecipeStore.trashRoot`). */
	trashDir: string;
	/** Epoch ms. */
	now: number;
}

/**
 * Deletes the unused old uploads and answers their paths, relative to the data
 * folder. When a note cannot be read, it deletes nothing.
 */
export async function deleteUnusedUploads(dirs: UploadCleanupDirs): Promise<string[]> {
	const dir = join(dirs.dataDir, ...IMPORT_IMAGE_DIR.split('/'));
	let entries;
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
		throw e;
	}

	const candidates: string[] = [];
	for (const entry of entries) {
		if (!entry.isFile() || !UPLOAD_PATH.test(`${IMPORT_IMAGE_DIR}/${entry.name}`)) continue;
		try {
			if ((await stat(join(dir, entry.name))).mtimeMs <= dirs.now - UNUSED_UPLOAD_AGE_MS) candidates.push(entry.name);
		} catch {
			// Gone since readdir.
		}
	}
	if (candidates.length === 0) return [];

	const texts: string[] = [];
	for (const root of [dirs.recipesDir, dirs.trashDir]) {
		for (const f of await listFiles(root, (p) => p.toLowerCase().endsWith('.md'), true)) {
			texts.push((await readFile(join(root, ...f.path.split('/')), 'utf8')).toLowerCase());
		}
	}

	const deleted: string[] = [];
	for (const name of candidates) {
		const lower = name.toLowerCase();
		if (texts.some((t) => t.includes(lower))) continue;
		try {
			await unlink(join(dir, name));
			deleted.push(`${IMPORT_IMAGE_DIR}/${name}`);
		} catch {
			// Already gone, or locked: try again on the next run.
		}
	}
	return deleted;
}
