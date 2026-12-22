/**
 * The household's pantry (#33): `pantry.md` in the data folder, outside
 * `recipes/`, so the recipe index never reads it.
 *
 * The store keeps the parsed lines in memory for `GroceryStore.list()`, which
 * applies them when the list is read (nothing about the pantry is stored on
 * the list). `watchPantry` reloads them when the file changes outside the app.
 *
 * Writes follow docs/architecture.md "Writes to notes": one at a time (the
 * per-note queue), the current file is read inside the turn (never the cache),
 * only the one line changes (core's writers), and the new text goes to a temp
 * file whose name starts with "." and is then renamed. When the file does not
 * exist yet, the temp file is `link`ed instead, so a create never overwrites a
 * pantry.md that appeared meanwhile.
 */
import { createHash, randomBytes } from 'node:crypto';
import { watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import {
	addPantryGroup,
	appendPantryLine,
	capitalizeFirst,
	insertPantryItem,
	movePantryItem,
	pantryGroups,
	PantryWriteError,
	renamePantryGroup,
	setPantryItem,
	ingredientKey,
	nameOfKey,
	parsePantry,
	findPantryGroup,
	findPantryLine,
	removePantryLineByText,
	planPantryUse,
	pantryUseEdits,
	takeFromPantry,
	type ContributionLine,
	type DensityOverride,
	type IngredientParserOptions,
	type PantryLine,
	type PantryUseRow
} from '@dishdown/core';
import type { PantryChoice } from '#lib/grocery-types.ts';
import type { PantryPageData, PantryPageOp, PantryUsePick } from '#lib/pantry-types.ts';
import { ListOpError } from './grocery-store.ts';
import type { NoteLocks } from './note-locks.ts';
import { readOrNull, writeDataNote } from './data-note.ts';
import type { RequestClaims } from './op-request.ts';
import { consoleLogger, type Logger } from './recipe-index.ts';

export const PANTRY_FILE = 'pantry.md';

/** How long a take from the pantry (#132) can be undone. The page shows its button for 10 s; this allows a slow answer. */
export const PANTRY_UNDO_TTL_MS = 30_000;
const PANTRY_UNDO_MAX = 20;

/** The title of a new pantry.md, by recipe locale. */
const TITLES: Record<string, string> = { en: 'Pantry', 'pt-PT': 'Despensa' };

export interface PantryRemoveResult {
	changed: boolean;
	/** Several lines match and no line was named: the page asks which one. Nothing was written. */
	choices: PantryChoice[] | null;
}

const LIST_ITEM_RE = /^\s*(?:[-*+]|\d+[.)])\s+\S/;

function sha256(text: string): string {
	return createHash('sha256').update(text, 'utf8').digest('hex');
}

function nameOfLine(line: PantryLine): string {
	return nameOfKey(ingredientKey(line.parsed.name, ''));
}

export class PantryStore {
	readonly path: string;
	private cache: PantryLine[] = [];
	/** The text the cache was parsed from; null when the file is missing. */
	private text: string | null = null;
	/** Only the newest reload sets the cache: an older read can finish later. */
	private reloadSeq = 0;

	/** Takes from the pantry that can still be undone (#132), by id. Lost on a restart. */
	private undos = new Map<string, { before: string; after: string; expiresAt: number }>();

	constructor(
		readonly dataDir: string,
		private readonly parserOptions: IngredientParserOptions,
		private readonly locale: string,
		private readonly locks: NoteLocks,
		/** The clock of the undo expiry, in ms; specs move it. */
		private readonly clock: () => number = () => Date.now()
	) {
		this.path = join(dataDir, PANTRY_FILE);
	}

	lines(): readonly PantryLine[] {
		return this.cache;
	}

	/** Reads pantry.md again (a missing file is an empty pantry). True when its text changed. */
	async reload(): Promise<boolean> {
		const seq = ++this.reloadSeq;
		const text = await readOrNull(this.path);
		if (seq !== this.reloadSeq || text === this.text) return false;
		this.text = text;
		this.cache = text === null ? [] : parsePantry(text, this.parserOptions);
		return true;
	}

	/**
	 * Adds the key's name as a staple (`- Name`). A staple line of that name
	 * already there is enough, so a retried request does not add it twice.
	 * True when the file changed.
	 */
	add(key: string): Promise<boolean> {
		const name = nameOfKey(key);
		return this.write((current) => {
			const exists = parsePantry(current, this.parserOptions).some((l) => l.parsed.quantity === null && nameOfLine(l) === name);
			return exists ? null : appendPantryLine(current, capitalizeFirst(name), TITLES[this.locale] ?? TITLES.en!);
		});
	}

	/**
	 * Adds a staple for each key's name (#113) in one write: one lock turn,
	 * the file read inside it. A name that has a staple line already, or that
	 * an earlier key in `keys` added, is skipped. Answers the keys whose names
	 * it wrote (every key of such a name), in the order of `keys`.
	 */
	async addMany(keys: readonly string[]): Promise<string[]> {
		let addedNames = new Set<string>();
		await this.write((current) => {
			addedNames = new Set();
			const staples = new Set(
				parsePantry(current, this.parserOptions)
					.filter((l) => l.parsed.quantity === null)
					.map(nameOfLine)
			);
			let next = current;
			for (const key of keys) {
				const name = nameOfKey(key);
				if (!name || staples.has(name)) continue;
				staples.add(name);
				addedNames.add(name);
				next = appendPantryLine(next, capitalizeFirst(name), TITLES[this.locale] ?? TITLES.en!);
			}
			return addedNames.size === 0 ? null : next;
		});
		return keys.filter((k) => addedNames.has(nameOfKey(k)));
	}

	/**
	 * Removes the line of the key's name. With several such lines and no
	 * `line`, writes nothing and answers them as choices. `line` names one by
	 * its index and its text as read: the line with that text is removed, at
	 * its index or the nearest one (#136); none with that text is a conflict.
	 */
	async remove(key: string, line?: PantryChoice): Promise<PantryRemoveResult> {
		const name = nameOfKey(key);
		let choices: PantryChoice[] | null = null;
		const changed = await this.write((current) => {
			if (line) return removePantryLineByText(current, line.index, line.text);
			const matches = parsePantry(current, this.parserOptions).filter((l) => nameOfLine(l) === name);
			if (matches.length === 0) return null;
			if (matches.length > 1) {
				choices = matches.map((m) => ({ index: m.index, text: m.text }));
				return null;
			}
			return removePantryLineByText(current, matches[0]!.index, matches[0]!.text);
		});
		return { changed, choices };
	}

	/** The pantry page's data (#114), from the file as it is now (not the cache). */
	async page(): Promise<PantryPageData> {
		const text = await readOrNull(this.path);
		return {
			groups: pantryGroups(text ?? '', this.parserOptions),
			text: (text ?? '').replace(/\r\n/g, '\n'),
			sha256: sha256(text ?? ''),
			exists: text !== null
		};
	}

	/**
	 * Applies one op of the pantry page (#114) in the per-note queue, to the
	 * file read inside the turn. Throws PantryWriteError ("conflict" when the
	 * named line, heading or whole-file version is not the one the page read).
	 * True when the file changed.
	 *
	 * An add and a remove find their line by its text (#136), so a change
	 * queued offline still applies after an outside edit moved lines. An add
	 * with a `requestId` that was applied before changes nothing; the id is
	 * claimed inside the note's turn and freed again when the write fails.
	 *
	 * `exactLine` (the API and MCP, #200): a remove whose text is not at that
	 * line number any more is a conflict, also when another line has the text.
	 */
	async applyPage(op: PantryPageOp, requests?: RequestClaims, exactLine = false): Promise<boolean> {
		const title = TITLES[this.locale] ?? TITLES.en!;
		const id = op.op === 'add' && requests ? op.requestId : undefined;
		let claimed = false;
		try {
			return await this.write((current) => {
				switch (op.op) {
					case 'add': {
						if (id !== undefined) {
							if (!requests!.claim(id)) return null;
							claimed = true;
						}
						const group = op.group && findPantryGroup(current, op.group);
						return insertPantryItem(current, group ?? null, op.item, title);
					}
					case 'remove':
						if (!LIST_ITEM_RE.test(op.line.text)) throw new PantryWriteError('invalid', 'That line is not a pantry item.');
						if (exactLine && findPantryLine(current, op.line.index, op.line.text) !== op.line.index) {
							throw new PantryWriteError('conflict', 'pantry.md changed since it was read.');
						}
						return removePantryLineByText(current, op.line.index, op.line.text);
					case 'set':
						return setPantryItem(current, op.line, op.item);
					case 'move':
						return movePantryItem(current, op.line, op.group);
					case 'addGroup':
						return addPantryGroup(current, op.name, title);
					case 'renameGroup':
						return renamePantryGroup(current, op.group, op.name);
					case 'markdown': {
						if (sha256(current) !== op.base) throw new PantryWriteError('conflict', 'pantry.md changed since the page opened.');
						// The editor works in LF; a CRLF note stays CRLF.
						const lf = op.text.replace(/\r\n/g, '\n');
						return current.includes('\r\n') ? lf.replace(/\n/g, '\r\n') : lf;
					}
				}
			});
		} catch (e) {
			if (claimed && id !== undefined) requests!.release(id);
			throw e;
		}
	}

	/**
	 * What "Mark as cooked" can take (#132): `lines` are the recipe's lines at
	 * the scale cooked, planned against the file as it is now (not the cache).
	 */
	async usePlan(lines: readonly ContributionLine[], overrides: readonly DensityOverride[]): Promise<PantryUseRow[]> {
		const text = await readOrNull(this.path);
		return text === null ? [] : planPantryUse(lines, parsePantry(text, this.parserOptions), overrides);
	}

	/**
	 * Takes the rows the user kept (#132) in one write. The plan is made again
	 * from the file read inside the turn; a kept row that is not in it, or
	 * whose line text differs, is a conflict and nothing is written. Answers
	 * the id of an undo, or null when nothing changed.
	 */
	async take(lines: readonly ContributionLine[], overrides: readonly DensityOverride[], kept: readonly PantryUsePick[]): Promise<string | null> {
		let written: { before: string; after: string } | null = null;
		await this.write((current) => {
			written = null;
			const rows = planPantryUse(lines, parsePantry(current, this.parserOptions), overrides);
			const wanted = new Set<string>();
			for (const pick of kept) {
				const row = rows.find((r) => r.key === pick.key && r.line.index === pick.line.index && r.take !== null);
				if (!row || row.line.text !== pick.line.text) throw new PantryWriteError('conflict', 'pantry.md changed since it was read.');
				wanted.add(`${row.key}\n${row.line.index}`);
			}
			const next = takeFromPantry(current, pantryUseEdits(rows, (r) => wanted.has(`${r.key}\n${r.line.index}`)), this.parserOptions);
			if (next === current) return null;
			written = { before: current, after: next };
			return next;
		});
		if (written === null) return null;
		this.pruneUndos();
		const id = randomBytes(9).toString('base64url');
		this.undos.set(id, { ...(written as { before: string; after: string }), expiresAt: this.clock() + PANTRY_UNDO_TTL_MS });
		while (this.undos.size > PANTRY_UNDO_MAX) this.undos.delete(this.undos.keys().next().value as string);
		return id;
	}

	/**
	 * Undoes a `take` (#132): puts the text before it back, only when pantry.md
	 * is still the text it wrote. Throws ListOpError `undoExpired` (410) for an
	 * unknown or old id, `pantryUndoChanged` (409) when the note changed since.
	 */
	async undoTake(id: string): Promise<void> {
		const entry = this.undos.get(id);
		this.undos.delete(id);
		if (!entry || entry.expiresAt <= this.clock()) throw new ListOpError('undoExpired', 'It is too late to undo this.', 410);
		let changed = false;
		await this.write((current) => {
			changed = current !== entry.after;
			return changed ? null : entry.before;
		});
		if (changed) throw new ListOpError('pantryUndoChanged', 'pantry.md changed since; nothing was undone.', 409);
	}

	private pruneUndos(): void {
		const now = this.clock();
		for (const [id, e] of this.undos) if (e.expiresAt <= now) this.undos.delete(id);
	}

	/** Runs `step` on the current text in the per-note queue and writes its answer (`writeDataNote`). The cache is reloaded in every case. */
	private write(step: (current: string) => string | null): Promise<boolean> {
		return writeDataNote(this.locks, this.dataDir, PANTRY_FILE, step, () => this.reload());
	}
}

/**
 * True for a watch event that can be a change of one of `files` (pantry.md, and
 * aisles.md, #137). An event without a name can be anything.
 */
export function isPantryEvent(filename: string | null | undefined, files: readonly string[] = [PANTRY_FILE]): boolean {
	return !filename || files.includes(filename.toLowerCase());
}

export interface PantryWatchHandle {
	close(): void;
}

/**
 * Watches the data folder (not recursively: the database lives there too) for
 * changes of pantry.md, debounced, and calls `onChange`. Errors are logged.
 */
export function watchPantry(
	dataDir: string,
	onChange: () => Promise<unknown>,
	options: { debounceMs?: number; log?: Logger; files?: readonly string[] } = {}
): PantryWatchHandle {
	const debounceMs = options.debounceMs ?? 150;
	const files = options.files ?? [PANTRY_FILE];
	const log = options.log ?? consoleLogger;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let closed = false;
	let watcher: FSWatcher | null = null;

	const run = (): void => {
		timer = null;
		if (closed) return;
		onChange().catch((e: unknown) => log.error('Could not read pantry.md again.', e));
	};

	try {
		watcher = watch(dataDir, { persistent: false }, (_event, filename) => {
			if (closed || !isPantryEvent(filename, files)) return;
			if (timer) clearTimeout(timer);
			timer = setTimeout(run, debounceMs);
		});
		watcher.on('error', (e) => log.error(`Watcher error on ${dataDir}; pantry.md changes may be missed.`, e));
	} catch (e) {
		log.warn(`Not watching ${dataDir} for pantry.md: ${(e as Error).message}`);
	}

	return {
		close() {
			closed = true;
			if (timer) clearTimeout(timer);
			watcher?.close();
		}
	};
}
