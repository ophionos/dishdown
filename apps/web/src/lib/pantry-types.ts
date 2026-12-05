/**
 * The pantry page (#114): its data and its operations on `pantry.md`. Shared
 * by the server (`PantryStore.applyPage`, `POST /api/pantry`) and the page.
 * Every op that names a line or a heading carries it as the page read it
 * (index and text); a different text there is a conflict.
 */
import type { PantryGroup, PantryLineRef } from '@dishdown/core';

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
	/** Adds `- <item>` to a group (its heading), or to the items without a group (null). */
	| { op: 'add'; group: PantryLineRef | null; item: string }
	| { op: 'remove'; line: PantryLineRef }
	/** Replaces the item of a line after its marker (an amount change is `*500 g* arroz` or `arroz`). */
	| { op: 'set'; line: PantryLineRef; item: string }
	| { op: 'move'; line: PantryLineRef; group: PantryLineRef | null }
	| { op: 'addGroup'; name: string }
	| { op: 'renameGroup'; group: PantryLineRef; name: string }
	/** Replaces the whole note when it is still the version with SHA-256 `base`. */
	| { op: 'markdown'; base: string; text: string };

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
			return { op: 'add', group, item: o.item };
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
