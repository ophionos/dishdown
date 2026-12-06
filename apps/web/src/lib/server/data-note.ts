/**
 * Notes in the data folder next to `recipes/` that the app edits line by line:
 * `pantry.md` (#33) and `aisles.md` (#137). Writes follow docs/architecture.md
 * "Writes to notes": one at a time (the per-note queue), the current file read
 * inside the turn, and the new text in a temp file whose name starts with "."
 * that is then renamed. When the file does not exist yet, the temp file is
 * `link`ed instead, so a create never overwrites a note that appeared meanwhile.
 */
import { randomBytes } from 'node:crypto';
import { link, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { NoteLocks } from './note-locks.ts';

export async function readOrNull(path: string): Promise<string | null> {
	try {
		return await readFile(path, 'utf8');
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
		throw e;
	}
}

/**
 * Runs `step` on the current text of `dataDir/file` (`''` when missing) in the
 * per-note queue of `file`, and writes its answer atomically. `step` answers
 * null for "no change". True when the file changed. `after` runs in the same
 * turn in every case (the stores reload their cache there).
 */
export function writeDataNote(
	locks: NoteLocks,
	dataDir: string,
	file: string,
	step: (current: string) => string | null,
	after: () => Promise<unknown>
): Promise<boolean> {
	const path = join(dataDir, file);
	// The temp file goes beside the note (a note in a folder: in that folder), so the rename stays in one directory.
	const stem = basename(file).replace(/\.md$/i, '');
	return locks.serial(file, async () => {
		for (let attempt = 0; ; attempt++) {
			const current = await readOrNull(path);
			const next = step(current ?? '');
			if (next === null || next === current) {
				await after();
				return false;
			}
			const temp = join(dirname(path), `.${stem}-${randomBytes(6).toString('hex')}.tmp`);
			try {
				await writeFile(temp, next, { encoding: 'utf8', flag: 'wx' });
				if (current === null) {
					try {
						await link(temp, path);
					} catch (e) {
						// Created meanwhile (Obsidian, a sync tool): read it and do the step again, once.
						if ((e as NodeJS.ErrnoException).code === 'EEXIST' && attempt === 0) continue;
						throw e;
					}
				} else {
					await rename(temp, path);
				}
			} finally {
				await rm(temp, { force: true });
			}
			await after();
			return true;
		}
	});
}
