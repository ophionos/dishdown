/**
 * Cook history writes (DESIGN.md §11 step 6a). The history lives in the
 * recipe's frontmatter (§6); core's `writeCookHistory` changes only the
 * frontmatter block and checks what it wrote.
 *
 * Each write reads the file as it is now, changes it and writes it back in
 * the same call, with one write per note at a time. Then it resyncs the index
 * before it answers, so the page that asked sees the new history at once
 * (the plugin's history dialog once showed "no history" because its metadata
 * cache lagged behind the write).
 *
 * A photo file that an edit or a delete leaves without an entry is deleted
 * after the note is written (DESIGN.md §11 step 6, Decided), unless another
 * note still refers to it. Only server-made names under `images/cooked/` are
 * ever deleted.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
	FrontmatterWriteError,
	newCookHistoryId,
	parseFrontmatter,
	readCookHistory,
	writeCookHistory,
	type CookHistoryEntry,
	type RecipeBoxSettings
} from '@dishdown/core';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import { COOK_PHOTO_DIR, MAX_PHOTO_BYTES, PHOTO_PATH, PHOTO_TYPES, type CookHistoryView, type HistoryOp } from '#lib/history-types.ts';
import type { IndexedRecipe, RecipeIndex } from './recipe-index.ts';
import type { RecipeStore } from './recipe-store.ts';
import type { NoteLocks } from './note-locks.ts';
import { sniffImage } from './image-sniff.ts';

/** A refused history op: an English message, the HTTP status, and a code for the page's text (`lib/error-codes.ts`). */
export class HistoryOpError extends Error {
	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly status = 400,
		readonly params?: ErrorParams
	) {
		super(message);
	}
}

const PHOTO = { what: 'photo' } as const;

/** The history of an indexed recipe, newest first, with photo URLs. */
export function cookHistoryView(index: RecipeIndex, recipe: IndexedRecipe): CookHistoryView[] {
	return readCookHistory(recipe.frontmatter).map((e) => ({
		id: e.id,
		date: e.date,
		note: e.note,
		photo: e.photo,
		photoUrl: e.photo ? (index.attachments?.resolveUrl(e.photo, recipe.path) ?? null) : null,
		by: e.by
	}));
}

export class CookHistoryStore {
	constructor(
		private readonly locks: NoteLocks,
		private readonly index: RecipeIndex,
		private readonly store: RecipeStore,
		private readonly settings: RecipeBoxSettings,
		private readonly dataDir: string
	) {}

	/** Applies one operation to the recipe with this slug and returns its new history. */
	async apply(slug: string, op: HistoryOp, userId: string | null): Promise<CookHistoryView[]> {
		const recipe = this.index.bySlug(slug);
		if (!recipe) throw new HistoryOpError('recipeNotFound', 'Recipe not found.', 404);
		const path = recipe.path;
		if (op.op !== 'delete' && 'photo' in op && op.photo) await this.requirePhoto(op.photo);

		const dropped = await this.locks.serial(path, async () => {
			let text: string;
			try {
				text = await this.store.read(path);
			} catch {
				throw new HistoryOpError('recipeNotFound', 'The recipe file is gone.', 404);
			}
			const { data, error } = parseFrontmatter(text);
			if (error) throw new HistoryOpError('frontmatterInvalid', `The note's frontmatter does not parse, so it was not changed: ${error}`, 409, { detail: error });
			const before: CookHistoryEntry[] = readCookHistory(data);
			let entries = before;
			switch (op.op) {
				case 'add':
					// A retry of an add the note already holds: nothing to write.
					if (op.id !== undefined && entries.some((e) => e.id === op.id)) return [];
					entries = [...entries, { id: op.id ?? newCookHistoryId(), date: op.date, note: op.note, photo: op.photo, by: userId }];
					break;
				case 'edit': {
					const old = entries.find((e) => e.id === op.id);
					if (!old) throw new HistoryOpError('historyEntryGone', 'That entry is no longer in the history.', 404);
					entries = entries.map((e) =>
						e.id === op.id ? { ...e, date: op.date, note: op.note, photo: op.photo === undefined ? e.photo : op.photo } : e
					);
					break;
				}
				case 'delete':
					if (!entries.some((e) => e.id === op.id)) throw new HistoryOpError('historyEntryGone', 'That entry is no longer in the history.', 404);
					entries = entries.filter((e) => e.id !== op.id);
					break;
			}
			let next: string;
			try {
				next = writeCookHistory(text, entries, this.settings);
			} catch (e) {
				if (e instanceof FrontmatterWriteError) throw new HistoryOpError('noteNotChanged', `The note was not changed: ${e.message}`, 409, { detail: e.message });
				throw e;
			}
			await this.store.write(path, next);
			const kept = new Set(entries.map((e) => e.photo));
			return [...new Set(before.map((e) => e.photo))].filter((p): p is string => p !== null && !kept.has(p));
		});

		await this.index.sync();
		if (dropped.length > 0) await this.deleteUnusedPhotos(dropped);
		const updated = this.index.byFilePath(path);
		return updated ? cookHistoryView(this.index, updated) : [];
	}

	/**
	 * Saves an uploaded photo under `images/cooked/` with a server-made name and
	 * returns its path for a history op. The bytes must be a JPEG, WebP or PNG.
	 */
	async savePhoto(bytes: Uint8Array, contentType: string | null): Promise<{ path: string; url: string | null }> {
		if (bytes.length === 0) throw new HistoryOpError('uploadEmpty', 'The photo is empty.', 400, PHOTO);
		if (bytes.length > MAX_PHOTO_BYTES) {
			throw new HistoryOpError('uploadTooLarge', `The photo is larger than ${MAX_PHOTO_BYTES / 1024} KB.`, 413, { ...PHOTO, kb: MAX_PHOTO_BYTES / 1024 });
		}
		const sniffed = sniffImage(bytes);
		const declared = contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
		if (!sniffed || sniffed !== declared || !Object.hasOwn(PHOTO_TYPES, sniffed)) throw new HistoryOpError('uploadType', 'The photo must be a JPEG, WebP or PNG image.', 415, PHOTO);
		const name = `${newCookHistoryId()}-${randomBytes(3).toString('hex')}.${PHOTO_TYPES[sniffed]}`;
		const dir = join(this.dataDir, ...COOK_PHOTO_DIR.split('/'));
		await mkdir(dir, { recursive: true });
		await writeFile(join(dir, name), bytes, { flag: 'wx' });
		await this.index.sync(); // the attachment scan learns the new file
		const path = `${COOK_PHOTO_DIR}/${name}`;
		return { path, url: this.index.attachments?.resolveUrl(path, '') ?? null };
	}

	/** Deletes the photo files that no note refers to any more. Runs after the index sync. */
	private async deleteUnusedPhotos(paths: string[]): Promise<void> {
		const used = new Set<string>();
		for (const r of this.index.all()) {
			for (const e of readCookHistory(r.frontmatter)) if (e.photo) used.add(e.photo);
		}
		let deleted = false;
		for (const p of paths) {
			if (!PHOTO_PATH.test(p) || used.has(p)) continue;
			try {
				await unlink(join(this.dataDir, ...p.split('/')));
				deleted = true;
			} catch {
				// Already gone, or locked: the history is saved either way.
			}
		}
		if (deleted) await this.index.sync(); // the attachment scan forgets the file
	}

	private async requirePhoto(path: string): Promise<void> {
		try {
			await stat(join(this.dataDir, ...path.split('/')));
		} catch {
			throw new HistoryOpError('uploadMissing', 'The photo is not on the server. Upload it again.', 400, PHOTO);
		}
	}
}
