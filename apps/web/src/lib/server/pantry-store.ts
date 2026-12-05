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
import { link, readFile, rename, rm, writeFile } from 'node:fs/promises';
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
	removePantryLine,
	type IngredientParserOptions,
	type PantryLine
} from '@dishdown/core';
import type { PantryChoice } from '#lib/grocery-types.ts';
import type { PantryPageData, PantryPageOp } from '#lib/pantry-types.ts';
import type { NoteLocks } from './note-locks.ts';
import { consoleLogger, type Logger } from './recipe-index.ts';

export const PANTRY_FILE = 'pantry.md';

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

async function readOrNull(path: string): Promise<string | null> {
	try {
		return await readFile(path, 'utf8');
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
		throw e;
	}
}

export class PantryStore {
	readonly path: string;
	private cache: PantryLine[] = [];
	/** The text the cache was parsed from; null when the file is missing. */
	private text: string | null = null;
	/** Only the newest reload sets the cache: an older read can finish later. */
	private reloadSeq = 0;

	constructor(
		readonly dataDir: string,
		private readonly parserOptions: IngredientParserOptions,
		private readonly locale: string,
		private readonly locks: NoteLocks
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
	 * its index and its text as read; a different text there is a conflict.
	 */
	async remove(key: string, line?: PantryChoice): Promise<PantryRemoveResult> {
		const name = nameOfKey(key);
		let choices: PantryChoice[] | null = null;
		const changed = await this.write((current) => {
			if (line) return removePantryLine(current, line.index, line.text);
			const matches = parsePantry(current, this.parserOptions).filter((l) => nameOfLine(l) === name);
			if (matches.length === 0) return null;
			if (matches.length > 1) {
				choices = matches.map((m) => ({ index: m.index, text: m.text }));
				return null;
			}
			return removePantryLine(current, matches[0]!.index, matches[0]!.text);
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
	 */
	applyPage(op: PantryPageOp): Promise<boolean> {
		const title = TITLES[this.locale] ?? TITLES.en!;
		return this.write((current) => {
			switch (op.op) {
				case 'add':
					return insertPantryItem(current, op.group, op.item, title);
				case 'remove':
					if (!LIST_ITEM_RE.test(op.line.text)) throw new PantryWriteError('invalid', 'That line is not a pantry item.');
					return removePantryLine(current, op.line.index, op.line.text);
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
	}

	/**
	 * Runs `step` on the current text in the per-note queue and writes its
	 * answer atomically. `step` answers null for "no change". True when the
	 * file changed. The cache is reloaded in every case.
	 */
	private write(step: (current: string) => string | null): Promise<boolean> {
		return this.locks.serial(PANTRY_FILE, async () => {
			for (let attempt = 0; ; attempt++) {
				const current = await readOrNull(this.path);
				const next = step(current ?? '');
				if (next === null || next === current) {
					await this.reload();
					return false;
				}
				const temp = join(this.dataDir, `.pantry-${randomBytes(6).toString('hex')}.tmp`);
				try {
					await writeFile(temp, next, { encoding: 'utf8', flag: 'wx' });
					if (current === null) {
						try {
							await link(temp, this.path);
						} catch (e) {
							// Created meanwhile (Obsidian, a sync tool): read it and do the step again, once.
							if ((e as NodeJS.ErrnoException).code === 'EEXIST' && attempt === 0) continue;
							throw e;
						}
					} else {
						await rename(temp, this.path);
					}
				} finally {
					await rm(temp, { force: true });
				}
				await this.reload();
				return true;
			}
		});
	}
}

/** True for a watch event that can be a change of pantry.md (an event without a name can be anything). */
export function isPantryEvent(filename: string | null | undefined): boolean {
	return !filename || filename.toLowerCase() === PANTRY_FILE;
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
	options: { debounceMs?: number; log?: Logger } = {}
): PantryWatchHandle {
	const debounceMs = options.debounceMs ?? 150;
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
			if (closed || !isPantryEvent(filename)) return;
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
