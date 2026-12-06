/**
 * The trash (#129), shared by the server and the client. A delete moves a
 * note to `trash/<stamp>/<path>` in the data folder; `/settings` lists those
 * notes, restores one, or deletes one or all for good. No imports.
 */

/** One note in the trash. */
export interface TrashEntry {
	/** `<stamp>/<path>`: the note's place below `trash/`. */
	id: string;
	/** Where the note was, relative to `recipes/`. A restore puts it back there. */
	path: string;
	title: string;
	/** "" for the top of the recipes folder. */
	folder: string;
	/** When it was deleted (ISO), read from the stamp; null when the stamp is not one Dishdown made. */
	deletedAt: string | null;
}

export interface TrashData {
	/** Newest deletion first. */
	entries: TrashEntry[];
}

export type TrashOp =
	| { op: 'restore'; id: string }
	| { op: 'delete'; id: string }
	| { op: 'empty' };

/** What a restore answers: the recipe's slug and title, and whether the name was taken (`Name (2)`). */
export interface TrashRestored {
	slug: string;
	title: string;
	renamed: boolean;
}

/** What `POST /api/trash` answers: the trash now, and the restored recipe after a restore. */
export interface TrashResult extends TrashData {
	restored: TrashRestored | null;
	/** Images deleted with the notes, relative to the data folder. */
	deletedImages: string[];
}

/** A stamp as `FsRecipeStore.trash` writes it: an ISO time with ":" and "." as "-". */
export const TRASH_STAMP = /^[0-9TZ-]{1,40}$/;

/** "2026-11-27T10-00-00-000Z" -> "2026-11-27T10:00:00.000Z"; null for any other stamp. */
export function trashStampTime(stamp: string): string | null {
	const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/.exec(stamp);
	if (!m) return null;
	const iso = `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`;
	return Number.isNaN(Date.parse(iso)) ? null : iso;
}

const MAX_ID = 450;

export function parseTrashOp(input: unknown): TrashOp | string {
	if (typeof input !== 'object' || input === null) return 'The body must be a JSON object.';
	const o = input as Record<string, unknown>;
	switch (o.op) {
		case 'restore':
		case 'delete':
			if (typeof o.id !== 'string' || o.id === '' || o.id.length > MAX_ID) return '"id" must be a trash entry id.';
			return { op: o.op, id: o.id };
		case 'empty':
			return { op: 'empty' };
		default:
			return '"op" must be "restore", "delete" or "empty".';
	}
}
