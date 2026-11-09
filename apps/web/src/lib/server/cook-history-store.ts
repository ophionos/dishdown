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
import { COOK_PHOTO_DIR, MAX_PHOTO_BYTES, PHOTO_PATH, PHOTO_TYPES, type CookHistoryView, type HistoryOp } from '#lib/history-types.ts';
import type { IndexedRecipe, RecipeIndex } from './recipe-index.ts';
import type { RecipeStore } from './recipe-store.ts';

export class HistoryOpError extends Error {
	constructor(
		message: string,
		readonly status = 400
	) {
		super(message);
	}
}

/** The first bytes of each accepted photo type. */
function sniffPhoto(bytes: Uint8Array): string | null {
	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
	if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
	const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
	if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
	return null;
}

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
	/** One write per note at a time: path -> the tail of its queue. */
	private queues = new Map<string, Promise<unknown>>();

	constructor(
		private readonly index: RecipeIndex,
		private readonly store: RecipeStore,
		private readonly settings: RecipeBoxSettings,
		private readonly dataDir: string
	) {}

	/** Applies one operation to the recipe with this slug and returns its new history. */
	async apply(slug: string, op: HistoryOp, userId: string | null): Promise<CookHistoryView[]> {
		const recipe = this.index.bySlug(slug);
		if (!recipe) throw new HistoryOpError('Recipe not found.', 404);
		const path = recipe.path;
		if (op.op !== 'delete' && 'photo' in op && op.photo) await this.requirePhoto(op.photo);

		const dropped = await this.serial(path, async () => {
			let text: string;
			try {
				text = await this.store.read(path);
			} catch {
				throw new HistoryOpError('The recipe file is gone.', 404);
			}
			const { data, error } = parseFrontmatter(text);
			if (error) throw new HistoryOpError(`The note's frontmatter does not parse, so it was not changed: ${error}`, 409);
			const before: CookHistoryEntry[] = readCookHistory(data);
			let entries = before;
			switch (op.op) {
				case 'add':
					entries = [...entries, { id: newCookHistoryId(), date: op.date, note: op.note, photo: op.photo, by: userId }];
					break;
				case 'edit': {
					const old = entries.find((e) => e.id === op.id);
					if (!old) throw new HistoryOpError('That entry is no longer in the history.', 404);
					entries = entries.map((e) =>
						e.id === op.id ? { ...e, date: op.date, note: op.note, photo: op.photo === undefined ? e.photo : op.photo } : e
					);
					break;
				}
				case 'delete':
					if (!entries.some((e) => e.id === op.id)) throw new HistoryOpError('That entry is no longer in the history.', 404);
					entries = entries.filter((e) => e.id !== op.id);
					break;
			}
			let next: string;
			try {
				next = writeCookHistory(text, entries, this.settings);
			} catch (e) {
				if (e instanceof FrontmatterWriteError) throw new HistoryOpError(`The note was not changed: ${e.message}`, 409);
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
		if (bytes.length === 0) throw new HistoryOpError('The photo is empty.');
		if (bytes.length > MAX_PHOTO_BYTES) throw new HistoryOpError(`The photo is larger than ${MAX_PHOTO_BYTES / 1024} KB.`, 413);
		const sniffed = sniffPhoto(bytes);
		const declared = contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
		if (!sniffed || sniffed !== declared) throw new HistoryOpError('The photo must be a JPEG, WebP or PNG image.', 415);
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
			throw new HistoryOpError('The photo is not on the server. Upload it again.');
		}
	}

	private serial<T>(path: string, task: () => Promise<T>): Promise<T> {
		const previous = this.queues.get(path) ?? Promise.resolve();
		const run = previous.then(task, task);
		const tail = run.catch(() => undefined);
		this.queues.set(path, tail);
		void tail.then(() => {
			if (this.queues.get(path) === tail) this.queues.delete(path);
		});
		return run;
	}
}
