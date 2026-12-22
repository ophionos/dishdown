/**
 * The trash (#129). A delete moves a note to `trash/<stamp>/<path>`
 * (`FsRecipeStore.trash`); this lists those notes, restores one to the folder
 * it came from, and deletes one or all of them for good.
 *
 * - A restore never overwrites: when a note has the name again, it comes back
 *   as `Name (2)` (the first free number), and its `# Title` heading gets the
 *   same suffix (core `renameTitleHeading`). Plan meals and list items point
 *   at the original path, so they link again only when the name is the
 *   original one.
 * - "Delete forever" and "Empty trash" erase the notes, then the images in
 *   `images/` that the erased notes name and no other note names (a note in
 *   `recipes/` or still in the trash). An erased note names an image when its
 *   text has the file name as a whole word, in any letter case, plain or
 *   URL-encoded; another note keeps it when its text has the name anywhere.
 *   When one of the other notes cannot be read, no image is deleted.
 *   Files beside the notes in `recipes/` are never deleted.
 *
 * Each note runs in the per-note queue (`NoteLocks`) under its trash id; a
 * restore also holds the recipe path it starts from, as a create does.
 */
import { readFile, rmdir, unlink } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { renameTitleHeading } from '@dishdown/core';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import { TRASH_STAMP, trashStampTime, type TrashEntry, type TrashRestored, type TrashResult, type TrashOp } from '#lib/trash-types.ts';
import { imageExtension } from './attachments.ts';
import type { GroceryStore } from './grocery-store.ts';
import type { NoteLocks } from './note-locks.ts';
import type { Logger, RecipeIndex } from './recipe-index.ts';
import { titleFromPath } from './recipe-parse.ts';
import { checkRecipePath, listFiles, RecipePathError, type RecipeStore } from './recipe-store.ts';

export class TrashError extends Error {
	override name = 'TrashError';
	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly status: 400 | 404 | 409 | 500,
		readonly params?: ErrorParams
	) {
		super(message);
	}
}

/** A restore tries `Name`, `Name (2)`, ... up to this number. */
const MAX_RESTORE_NUMBER = 99;

const GONE = 'This note is no longer in the trash.';

export interface TrashDirs {
	/** `recipes/` */
	recipesDir: string;
	/** `trash/` (`FsRecipeStore.trashRoot`). */
	trashDir: string;
	/** `images/` */
	imagesDir: string;
}

function folderOf(path: string): string {
	const i = path.lastIndexOf('/');
	return i < 0 ? '' : path.slice(0, i);
}

function isExists(e: unknown): boolean {
	return (e as NodeJS.ErrnoException)?.code === 'EEXIST';
}

function isGone(e: unknown): boolean {
	return (e as NodeJS.ErrnoException)?.code === 'ENOENT';
}

/** `<stamp>/<path>` split, or null when it is not an entry a client may name. */
function splitId(id: string): { stamp: string; path: string } | null {
	const slash = id.indexOf('/');
	if (slash < 0) return null;
	const stamp = id.slice(0, slash);
	const path = id.slice(slash + 1);
	if (!TRASH_STAMP.test(stamp)) return null;
	try {
		checkRecipePath(path);
	} catch (e) {
		if (e instanceof RecipePathError) return null;
		throw e;
	}
	return { stamp, path };
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The spellings a note may use for an image file name, lower-cased: plain and URL-encoded. */
function nameForms(name: string): string[] {
	const lower = name.normalize('NFC').toLowerCase();
	const encoded = encodeURIComponent(lower).toLowerCase();
	return encoded === lower ? [lower] : [lower, encoded];
}

/** The name as a whole word: after a start, a space, "/", "[", "(", a quote, ":", "=" or "|". */
function namesStrictly(text: string, forms: string[]): boolean {
	return forms.some((f) => new RegExp(`(?:^|[\\s/\\[("'\`:=|<])${escapeRegExp(f)}(?=$|[\\s\\])"'\`|#?>])`).test(text));
}

export class TrashStore {
	constructor(
		private readonly locks: NoteLocks,
		private readonly index: RecipeIndex,
		private readonly store: RecipeStore,
		private readonly grocery: GroceryStore,
		private readonly dirs: TrashDirs,
		private readonly log: Logger
	) {}

	/** Every note in the trash, newest deletion first. Files Dishdown could not restore are left out. */
	async list(): Promise<TrashEntry[]> {
		const files = await listFiles(this.dirs.trashDir, (p) => p.toLowerCase().endsWith('.md'));
		const entries: TrashEntry[] = [];
		for (const f of files) {
			const parts = splitId(f.path);
			if (!parts) continue;
			entries.push({
				id: f.path,
				path: parts.path,
				title: titleFromPath(parts.path),
				folder: folderOf(parts.path),
				deletedAt: trashStampTime(parts.stamp)
			});
		}
		// Stamps are ISO times, so they sort as text: newest first, then by path.
		const stamp = (e: TrashEntry): string => e.id.slice(0, e.id.indexOf('/'));
		return entries.sort((a, b) => (stamp(a) === stamp(b) ? a.path.localeCompare(b.path) : stamp(a) < stamp(b) ? 1 : -1));
	}

	async apply(op: TrashOp): Promise<TrashResult> {
		let restored: TrashRestored | null = null;
		let deletedImages: string[] = [];
		if (op.op === 'restore') restored = await this.restore(op.id);
		else if (op.op === 'delete') deletedImages = await this.erase([op.id]);
		else deletedImages = await this.erase((await this.list()).map((e) => e.id));
		return { entries: await this.list(), restored, deletedImages };
	}

	/** Puts the note back where it was, as `Name (2)` when that name is taken. */
	async restore(id: string): Promise<TrashRestored> {
		const parts = splitId(id);
		if (!parts) throw new TrashError('trashEntryGone', GONE, 404);
		const { path } = parts;
		const folder = folderOf(path);
		const base = path.slice(folder ? folder.length + 1 : 0).replace(/\.md$/i, '');
		const pathFor = (n: number): string => {
			const name = n === 1 ? `${base}.md` : `${base} (${n}).md`;
			return folder ? `${folder}/${name}` : name;
		};
		const file = this.trashFile(id);

		const done = await this.locks.serialAll([this.lockKey(id), pathFor(1)], async () => {
			let text: string;
			try {
				text = await readFile(file, 'utf8');
			} catch (e) {
				if (isGone(e)) throw new TrashError('trashEntryGone', GONE, 404);
				this.log.error(`Could not read trash/${id}.`, e);
				throw new TrashError('trashNotRestored', 'The note could not be read, so it was not restored. Check the file permissions.', 500);
			}
			for (let n = 1; n <= MAX_RESTORE_NUMBER; n++) {
				const target = pathFor(n);
				if ((await this.store.mtime(target)) !== null) continue;
				const out = n === 1 ? text : renameTitleHeading(text, titleFromPath(path), titleFromPath(target));
				try {
					// create() never overwrites, and makes the folder again when it is gone.
					await this.store.create(target, out);
				} catch (e) {
					if (isExists(e)) continue; // taken since the check
					if (e instanceof RecipePathError) throw new TrashError('badFileName', 'The note has a name that a recipe file cannot have.', 400);
					throw e;
				}
				try {
					await unlink(file);
					await this.pruneEmptyFolders(dirname(file));
				} catch (e) {
					// The recipe is back, so the restore is done. The trash still lists its copy.
					if (!isGone(e)) this.log.warn(`Restored ${target}, but could not delete trash/${id}: ${(e as Error).message}`);
				}
				return { path: target, renamed: n > 1 };
			}
			throw new TrashError('nameTaken', 'A recipe with this name already exists in that folder.', 409);
		});

		await this.index.sync();
		// Plan meals and list items of the original path show the recipe again.
		this.grocery.notifyChanged();
		const now = this.index.byFilePath(done.path);
		if (!now) throw new TrashError('readBack', 'The recipe was restored, but it could not be read back. Check the file.', 500, { action: 'restored' });
		return { slug: now.slug, title: now.title, renamed: done.renamed };
	}

	/**
	 * Deletes these trash entries for good, then the images only they named.
	 * Answers the deleted images, relative to the data folder. An entry that is
	 * already gone is refused when it is the only one, and skipped otherwise.
	 * One that is there but cannot be read or deleted stays: the others are
	 * erased first, then this throws `trashNotErased` with the number left (#216).
	 */
	private async erase(ids: string[]): Promise<string[]> {
		const erasedTexts: string[] = [];
		let left = 0;
		for (const id of ids) {
			if (!splitId(id)) throw new TrashError('trashEntryGone', GONE, 404);
			const file = this.trashFile(id);
			const text = await this.locks.serial(this.lockKey(id), async () => {
				let text: string;
				try {
					text = await readFile(file, 'utf8');
					await unlink(file);
				} catch (e) {
					if (isGone(e)) return null;
					this.log.error(`Could not delete trash/${id}.`, e);
					left++;
					return null;
				}
				await this.pruneEmptyFolders(dirname(file));
				return text;
			});
			if (text === null) {
				if (ids.length === 1 && left === 0) throw new TrashError('trashEntryGone', GONE, 404);
				continue;
			}
			erasedTexts.push(text.normalize('NFC').toLowerCase());
		}
		const deleted = erasedTexts.length === 0 ? [] : await this.deleteImagesOnlyNamedBy(erasedTexts);
		if (left > 0) throw new TrashError('trashNotErased', `${left} note(s) in the trash could not be deleted. Check the file permissions.`, 500, { count: left });
		return deleted;
	}

	private async deleteImagesOnlyNamedBy(erasedTexts: string[]): Promise<string[]> {
		const images = await listFiles(this.dirs.imagesDir, (p) => imageExtension(p) !== null);
		const candidates = images
			.map((f) => ({ path: f.path, forms: nameForms(f.path.slice(f.path.lastIndexOf('/') + 1)) }))
			.filter((c) => erasedTexts.some((t) => namesStrictly(t, c.forms)));
		if (candidates.length === 0) return [];

		let kept: string[];
		try {
			kept = await this.keptTexts();
		} catch (e) {
			// A note that is there but cannot be read may name any of them.
			this.log.warn(`No image was deleted with the trash: a note cannot be read (${e instanceof Error ? e.message : String(e)}).`);
			return [];
		}

		const deleted: string[] = [];
		for (const c of candidates) {
			if (kept.some((t) => c.forms.some((f) => t.includes(f)))) continue;
			try {
				await unlink(join(this.dirs.imagesDir, ...c.path.split('/')));
				deleted.push(`images/${c.path}`);
			} catch {
				// Already gone, or locked.
			}
		}
		if (deleted.length > 0) await this.index.sync(); // the attachment scan forgets the files
		return deleted;
	}

	/** The text of every note that is left, in recipes/ and in the trash. Throws when one cannot be read. */
	private async keptTexts(): Promise<string[]> {
		const texts: string[] = [];
		for (const root of [this.dirs.recipesDir, this.dirs.trashDir]) {
			for (const f of await listFiles(root, (p) => p.toLowerCase().endsWith('.md'), true)) {
				try {
					texts.push((await readFile(join(root, ...f.path.split('/')), 'utf8')).normalize('NFC').toLowerCase());
				} catch (e) {
					// Gone since the listing: it names nothing.
					if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
				}
			}
		}
		return texts;
	}

	private lockKey(id: string): string {
		// ":" cannot be in a recipe path, so this never shares a queue with a note.
		return `:trash/${id}`;
	}

	private trashFile(id: string): string {
		const file = resolve(this.dirs.trashDir, ...id.split('/'));
		if (!file.startsWith(resolve(this.dirs.trashDir) + sep)) throw new TrashError('trashEntryGone', GONE, 404);
		return file;
	}

	/** Removes the folders left empty below `trash/`, up to (not including) `trash/` itself. */
	private async pruneEmptyFolders(dir: string): Promise<void> {
		const root = resolve(this.dirs.trashDir);
		let current = resolve(dir);
		while (current.startsWith(root + sep)) {
			try {
				await rmdir(current);
			} catch {
				return; // not empty, or gone
			}
			current = dirname(current);
		}
	}
}
