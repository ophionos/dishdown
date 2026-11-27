/**
 * Cook history on the recipe page (DESIGN.md §11 step 6a), shared by the
 * server and the client. Types and one pure validator; safe to import from
 * client code (no yaml).
 */

export interface CookHistoryView {
	id: string;
	/** YYYY-MM-DD. */
	date: string;
	note: string;
	/** The stored path (`images/cooked/...`), or null. */
	photo: string | null;
	/** The URL of the photo, or null when there is none or the file is missing. */
	photoUrl: string | null;
	by: string | null;
}

export type HistoryOp =
	/**
	 * `id`: made by the client (core's newCookHistoryId) and sent again on a
	 * retry; an add whose id is already in the note changes nothing. Without it
	 * the server makes one.
	 */
	| { op: 'add'; id?: string; date: string; note: string; photo: string | null }
	/** `photo`: a path sets it, null removes it, undefined keeps it. */
	| { op: 'edit'; id: string; date: string; note: string; photo?: string | null }
	| { op: 'delete'; id: string };

/** Where uploaded cook photos go, below the data folder. */
export const COOK_PHOTO_DIR = 'images/cooked';
/** The default BODY_SIZE_LIMIT of adapter-node is 512K; a photo must fit in it. */
export const MAX_PHOTO_BYTES = 512 * 1024;
/** The photo types the server accepts, by content type. */
export const PHOTO_TYPES: Readonly<Record<string, string>> = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9-]{1,40}$/;
export const PHOTO_PATH = /^images\/cooked\/[a-z0-9-]{1,60}\.(?:jpg|webp|png)$/;
const MAX_NOTE = 2000;

function isDate(v: unknown): v is string {
	if (typeof v !== 'string' || !DATE.test(v)) return false;
	const d = new Date(`${v}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function note(v: unknown): string | null {
	if (v === undefined || v === null) return '';
	if (typeof v !== 'string') return null;
	const t = v.trim();
	return t.length <= MAX_NOTE ? t : null;
}

function photo(v: unknown): string | null | undefined | false {
	if (v === undefined) return undefined;
	if (v === null) return null;
	return typeof v === 'string' && PHOTO_PATH.test(v) ? v : false;
}

/** A HistoryOp from untrusted JSON, or an error message. */
export function parseHistoryOp(input: unknown): HistoryOp | string {
	if (typeof input !== 'object' || input === null) return 'The body must be a JSON object.';
	const o = input as Record<string, unknown>;
	switch (o.op) {
		case 'add':
		case 'edit': {
			const needsId = o.op === 'edit' || (o.id !== undefined && o.id !== null);
			if (needsId && !(typeof o.id === 'string' && ID.test(o.id))) return '"id" must be an entry id.';
			if (!isDate(o.date)) return '"date" must be a real date, YYYY-MM-DD.';
			const n = note(o.note);
			if (n === null) return `"note" must be text of at most ${MAX_NOTE} characters.`;
			const p = photo(o.photo);
			if (p === false) return `"photo" must be null or a path from the photo upload.`;
			if (o.op === 'add') {
				const add: HistoryOp = { op: 'add', date: o.date, note: n, photo: p ?? null };
				return typeof o.id === 'string' ? { ...add, id: o.id } : add;
			}
			const op: HistoryOp = { op: 'edit', id: o.id as string, date: o.date, note: n };
			if (p !== undefined) op.photo = p;
			return op;
		}
		case 'delete':
			if (!(typeof o.id === 'string' && ID.test(o.id))) return '"id" must be an entry id.';
			return { op: 'delete', id: o.id };
		default:
			return `Unknown "op": ${JSON.stringify(o.op)}.`;
	}
}
