/**
 * The pantry page (#114): its data and its operations on `pantry.md`. Shared
 * by the server (`PantryStore.applyPage`, `POST /api/pantry`) and the page.
 * Every op that names a line or a heading carries it as the page read it
 * (index and text); a different text there is a conflict.
 */
import type { PantryGroup, PantryLineRef, PantryUseRow } from '@dishdown/core';
import { isScaleInRange, SCALE_RANGE_MESSAGE } from '#lib/scale-range.ts';
import { parseRequestId, REQUEST_ID_MESSAGE } from '#lib/request-id.ts';

export interface PantryPageData {
	/** The groups of pantry.md; the first has no heading. */
	groups: PantryGroup[];
	/** The whole note with LF line breaks, for the Markdown editor. */
	text: string;
	/** SHA-256 of the file as read ('' text when it is missing): the base of a Markdown save. */
	sha256: string;
	/** False when pantry.md does not exist yet. */
	exists: boolean;
}

export type PantryPageOp =
	/**
	 * Adds `- <item>` to a group (its heading), or to the items without a group (null).
	 * The heading is found by its text where it is now; when it is gone, the item
	 * goes to the items without a group. `requestId` (#136): the server skips an
	 * id it applied before, so a queued add sent twice adds one line.
	 */
	| { op: 'add'; group: PantryLineRef | null; item: string; requestId?: string }
	/** Removes the line with this text: at its index, else the nearest line with the same text (#136); none is a conflict. */
	| { op: 'remove'; line: PantryLineRef }
	/** Replaces the item of a line after its marker (an amount change is `*500 g* arroz` or `arroz`). */
	| { op: 'set'; line: PantryLineRef; item: string }
	| { op: 'move'; line: PantryLineRef; group: PantryLineRef | null }
	| { op: 'addGroup'; name: string }
	| { op: 'renameGroup'; group: PantryLineRef; name: string }
	/** Replaces the whole note when it is still the version with SHA-256 `base`. */
	| { op: 'markdown'; base: string; text: string };

/** A row of "Take from the pantry" (#132) that the user kept: the ingredient's key and the pantry line as the dialog read it. */
export interface PantryUsePick {
	key: string;
	line: PantryLineRef;
}

/** `GET /api/pantry/use?slug=&scale=` (#132): what cooking the recipe at that scale can take. */
export interface PantryUsePlan {
	rows: PantryUseRow[];
	/** The recipe locale, for the amounts. */
	locale: string;
}

/** `POST /api/pantry/use` (#132). */
export type PantryUseOp =
	/** Takes the kept rows; the server makes the plan again from the recipe and the file. */
	| { op: 'take'; slug: string; scale: number; kept: PantryUsePick[] }
	| { op: 'undo'; id: string };

/** The answer of a `take`: the undo id, or null when nothing changed. */
export interface PantryUseAnswer {
	undo: string | null;
}

const MAX_PICKS = 200;
const UNDO_ID = /^[A-Za-z0-9_-]{8,32}$/;

/** A PantryUseOp from untrusted JSON, or an error message. */
export function parsePantryUseOp(input: unknown): PantryUseOp | string {
	if (typeof input !== 'object' || input === null) return 'The body must be a JSON object.';
	const o = input as Record<string, unknown>;
	switch (o.op) {
		case 'take': {
			if (!isText(o.slug)) return '"slug" must be a non-empty string.';
			if (!isScaleInRange(o.scale)) return SCALE_RANGE_MESSAGE;
			if (!Array.isArray(o.kept) || o.kept.length > MAX_PICKS) return `"kept" must be a list of at most ${MAX_PICKS} rows.`;
			const kept: PantryUsePick[] = [];
			for (const k of o.kept as unknown[]) {
				const r = typeof k === 'object' && k !== null ? (k as Record<string, unknown>) : null;
				const line = r ? lineRef(r.line) : null;
				if (!r || !isText(r.key) || !line) return '"kept" rows must be { "key": an item key, "line": { "index", "text" } }.';
				kept.push({ key: r.key, line });
			}
			return { op: 'take', slug: o.slug, scale: o.scale, kept };
		}
		case 'undo':
			if (typeof o.id !== 'string' || !UNDO_ID.test(o.id)) return '"id" must be an undo id from a take.';
			return { op: 'undo', id: o.id };
		default:
			return `Unknown "op": ${JSON.stringify(o.op)}.`;
	}
}

const MAX_TEXT = 500;
const MAX_NOTE = 1_000_000;
const SHA = /^[0-9a-f]{64}$/;

function isText(v: unknown, max = MAX_TEXT): v is string {
	return typeof v === 'string' && v.trim().length > 0 && v.length <= max;
}

function lineRef(v: unknown): PantryLineRef | null {
	if (typeof v !== 'object' || v === null) return null;
	const o = v as Record<string, unknown>;
	if (!Number.isSafeInteger(o.index) || (o.index as number) < 0) return null;
	if (typeof o.text !== 'string' || o.text.length > MAX_TEXT) return null;
	return { index: o.index as number, text: o.text };
}

const LINE_MESSAGE = '"line" must be { "index": a line number, "text": the line }.';
const GROUP_MESSAGE = '"group" must be null or { "index": a line number, "text": the heading }.';

/** A PantryPageOp from untrusted JSON, or an error message. */
export function parsePantryPageOp(input: unknown): PantryPageOp | string {
	if (typeof input !== 'object' || input === null) return 'The body must be a JSON object.';
	const o = input as Record<string, unknown>;
	switch (o.op) {
		case 'add': {
			const group = o.group === null ? null : lineRef(o.group);
			if (o.group !== null && group === null) return GROUP_MESSAGE;
			if (!isText(o.item)) return `"item" must be 1 to ${MAX_TEXT} characters.`;
			const requestId = parseRequestId(o.requestId);
			if (requestId === false) return REQUEST_ID_MESSAGE;
			return requestId === undefined ? { op: 'add', group, item: o.item } : { op: 'add', group, item: o.item, requestId };
		}
		case 'remove': {
			const line = lineRef(o.line);
			return line ? { op: 'remove', line } : LINE_MESSAGE;
		}
		case 'set': {
			const line = lineRef(o.line);
			if (!line) return LINE_MESSAGE;
			if (!isText(o.item)) return `"item" must be 1 to ${MAX_TEXT} characters.`;
			return { op: 'set', line, item: o.item };
		}
		case 'move': {
			const line = lineRef(o.line);
			if (!line) return LINE_MESSAGE;
			const group = o.group === null ? null : lineRef(o.group);
			if (o.group !== null && group === null) return GROUP_MESSAGE;
			return { op: 'move', line, group };
		}
		case 'addGroup':
			if (!isText(o.name)) return `"name" must be 1 to ${MAX_TEXT} characters.`;
			return { op: 'addGroup', name: o.name };
		case 'renameGroup': {
			const group = lineRef(o.group);
			if (!group) return GROUP_MESSAGE;
			if (!isText(o.name)) return `"name" must be 1 to ${MAX_TEXT} characters.`;
			return { op: 'renameGroup', group, name: o.name };
		}
		case 'markdown':
			if (typeof o.base !== 'string' || !SHA.test(o.base)) return '"base" must be the SHA-256 the page loaded.';
			if (typeof o.text !== 'string' || o.text.length > MAX_NOTE) return `"text" must be a string of at most ${MAX_NOTE} characters.`;
			return { op: 'markdown', base: o.base, text: o.text };
		default:
			return `Unknown "op": ${JSON.stringify(o.op)}.`;
	}
}
