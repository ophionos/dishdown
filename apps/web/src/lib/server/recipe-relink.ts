/**
 * Follows a note that was renamed or moved outside Dishdown (in Obsidian, or
 * by a sync tool), so its plan entries and list items keep their recipe.
 *
 * After each index sync: every note that the plan or the list refers to and
 * that is in the index has its content hash saved in `recipe_ref`. A referred
 * note that is gone is linked to a new path when exactly one note that nothing
 * refers to has the saved hash. A rename does not change the bytes, so the
 * match never guesses; a note that was also edited is not matched.
 */
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './db.ts';
import type { RecipeIndex, SyncResult } from './recipe-index.ts';

const TABLES = ['plan_entry', 'grocery_contribution', 'share_link'] as const;

export interface Relinked {
	from: string;
	to: string;
}

export class RecipeRelinker {
	constructor(
		private readonly db: DatabaseSync,
		private readonly index: RecipeIndex,
		/**
		 * Called after a run that followed a rename, or whose sync added, changed or removed
		 * a note that is referred to (#173): its title or slug on open pages may be old.
		 * `moves` is empty when nothing was followed.
		 */
		private readonly onReferencesChanged: (moves: Relinked[]) => void
	) {}

	private referencedPaths(): Set<string> {
		const rows = this.db
			.prepare(
				`SELECT recipe_path AS path FROM plan_entry WHERE recipe_path IS NOT NULL
				 UNION SELECT recipe_path FROM grocery_contribution WHERE recipe_path IS NOT NULL
				 UNION SELECT recipe_path FROM share_link WHERE recipe_path IS NOT NULL`
			)
			.all() as unknown as { path: string }[];
		return new Set(rows.map((r) => r.path));
	}

	/** Saves the hashes, follows the renames it can prove, and answers what moved. */
	run(sync?: SyncResult): Relinked[] {
		const moves: Relinked[] = [];
		let touched = false;
		transaction(this.db, () => {
			const referenced = this.referencedPaths();
			if (sync) touched = [...sync.added, ...sync.changed, ...sync.removed].some((p) => referenced.has(p));
			const saved = new Map(
				(this.db.prepare('SELECT path, hash FROM recipe_ref').all() as unknown as { path: string; hash: string }[]).map((r) => [r.path, r.hash])
			);
			// A note referred to since the last sync has no saved hash yet; the sync
			// that removed it knows its hash.
			for (const [path, hash] of sync?.removedHashes ?? []) if (referenced.has(path) && !saved.has(path)) saved.set(path, hash);
			// Candidates: notes that nothing refers to, by hash. A hash shared by two
			// such notes (a copy) is not unique, so it matches nothing.
			const free = new Map<string, string | null>();
			for (const recipe of this.index.all()) {
				if (referenced.has(recipe.path)) continue;
				free.set(recipe.hash, free.has(recipe.hash) ? null : recipe.path);
			}
			const missing = [...referenced].filter((p) => !this.index.byFilePath(p));
			const missingPerHash = new Map<string, number>();
			for (const path of missing) {
				const hash = saved.get(path);
				if (hash) missingPerHash.set(hash, (missingPerHash.get(hash) ?? 0) + 1);
			}
			for (const from of missing) {
				const hash = saved.get(from);
				const to = hash ? free.get(hash) : undefined;
				if (!hash || !to || missingPerHash.get(hash) !== 1) continue;
				const title = this.index.byFilePath(to)!.title;
				for (const table of TABLES) {
					this.db.prepare(`UPDATE ${table} SET recipe_path = ?, recipe_title = ? WHERE recipe_path = ?`).run(to, title, from);
				}
				referenced.delete(from);
				referenced.add(to);
				moves.push({ from, to });
			}
			// Keep the hash of every referred note that is here; forget the rest.
			const upsert = this.db.prepare('INSERT INTO recipe_ref (path, hash) VALUES (?, ?) ON CONFLICT (path) DO UPDATE SET hash = excluded.hash');
			for (const path of referenced) {
				// A missing note keeps the hash it had, from the table or from this sync.
				const hash = this.index.byFilePath(path)?.hash ?? saved.get(path);
				if (hash) upsert.run(path, hash);
			}
			const remove = this.db.prepare('DELETE FROM recipe_ref WHERE path = ?');
			// A missing note is still referred to, so it keeps its hash: it may come
			// back under a new name in a later sync.
			for (const path of saved.keys()) if (!referenced.has(path)) remove.run(path);
		});
		if (moves.length > 0 || touched) this.onReferencesChanged(moves);
		return moves;
	}
}
