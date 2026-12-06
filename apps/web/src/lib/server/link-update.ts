/**
 * A rename's update of the links in other notes (#127). Core plans the
 * changes (`planRenameLinks`); this module reads the notes and writes them.
 *
 * Rules (`docs/architecture.md` "Writes to notes"):
 * - Every Markdown note of the data folder is read: `recipes/**`, `pantry.md`,
 *   `aisles.md` and any other `.md`, but nothing in `trash/` and no hidden
 *   file or folder.
 * - Each note is written in its own per-note queue, after the rename's own
 *   turn (never while that turn holds its locks, so two renames cannot wait
 *   on each other). Inside the turn the file is read again; when it is not
 *   the text that was scanned, it is skipped and reported. Only the changed
 *   lines differ; the write is atomic (temp file, then rename).
 * - The renamed note's links to itself are rewritten by the rename's own turn.
 */
import { readFile } from 'node:fs/promises';
import { planRenameLinks, type LinkNote, type RenameLinkPlan } from '@dishdown/core';
import { listFiles, type RecipeStore } from './recipe-store.ts';
import type { NoteLocks } from './note-locks.ts';
import { writeDataNote } from './data-note.ts';
import type { LinkUpdateSummary } from '#lib/recipe-edit-types.ts';

const RECIPES = 'recipes/';

/** A recipe path (relative to `recipes/`) as a path relative to the data folder. */
export function dataPathOfRecipe(path: string): string {
	return RECIPES + path;
}

/** Every Markdown note of the data folder, by its path relative to the data folder. */
export async function scanNotes(dataDir: string): Promise<LinkNote[]> {
	const files = await listFiles(dataDir, (p) => p.toLowerCase().endsWith('.md') && !p.toLowerCase().startsWith('trash/'));
	const notes: LinkNote[] = [];
	for (const f of files) {
		try {
			notes.push({ path: f.path, text: await readFile(`${dataDir}/${f.path}`, 'utf8') });
		} catch {
			// Gone since the listing: it has no links to change.
		}
	}
	return notes;
}

/** The plan of a rename from recipe path `from` to `to`, on the notes as they are now. */
export async function planLinkUpdate(dataDir: string, from: string, to: string): Promise<RenameLinkPlan> {
	return planRenameLinks(await scanNotes(dataDir), dataPathOfRecipe(from), dataPathOfRecipe(to));
}

/**
 * Writes the planned notes, except `except` (the renamed note, written by the
 * rename's own turn). A recipe goes through the recipe store under its recipe
 * path's lock; any other note through `writeDataNote` under its own path.
 */
export async function applyLinkUpdate(
	plan: RenameLinkPlan,
	except: string,
	deps: { locks: NoteLocks; store: RecipeStore; dataDir: string; afterDataNote: () => Promise<unknown> }
): Promise<LinkUpdateSummary> {
	const result: LinkUpdateSummary = {
		notes: 0,
		lines: 0,
		skipped: [],
		unresolved: plan.unresolved.map(({ path, line, text }) => ({ path, line, text }))
	};
	for (const note of plan.notes) {
		if (note.path === except) continue;
		let written = false;
		if (note.path.startsWith(RECIPES)) {
			const path = note.path.slice(RECIPES.length);
			written = await deps.locks.serial(path, async () => {
				let current: string;
				try {
					current = await deps.store.read(path);
				} catch {
					return false;
				}
				if (current !== note.before) return false;
				await deps.store.write(path, note.after);
				return true;
			});
		} else {
			let same = false;
			await writeDataNote(
				deps.locks,
				deps.dataDir,
				note.path,
				(current) => {
					same = current === note.before;
					return same ? note.after : null;
				},
				deps.afterDataNote
			);
			written = same;
		}
		if (written) {
			result.notes++;
			result.lines += note.changes.length;
		} else {
			result.skipped.push(note.path);
		}
	}
	return result;
}

/** What a rename would do, for the edit page's preview: every planned note counts. */
export function summarizePlan(plan: RenameLinkPlan, except: string): LinkUpdateSummary {
	const notes = plan.notes.filter((n) => n.path !== except);
	return {
		notes: notes.length,
		lines: notes.reduce((sum, n) => sum + n.changes.length, 0),
		skipped: [],
		unresolved: plan.unresolved.map(({ path, line, text }) => ({ path, line, text }))
	};
}
