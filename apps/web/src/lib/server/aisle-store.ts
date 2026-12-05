/**
 * The household's aisle overrides (#137): `aisles.md` in the data folder,
 * next to `pantry.md` and outside `recipes/`. Each `## Aisle` heading lists
 * the items that go to that aisle (core `parseAisles`). The list reads the
 * cached overrides on every `list()`; a watch on the data folder reloads them
 * when the file changes outside the app.
 *
 * Writes follow docs/architecture.md "Writes to notes" (`writeDataNote`): the
 * per-note queue, the file read inside the turn, only the item's lines (and a
 * new heading) change, atomic rename.
 */
import { join } from 'node:path';
import {
	capitalizeFirst,
	categoryTable,
	foldForCategory,
	nameOfKey,
	parseAisles,
	setItemAisle,
	type AislesNote,
	type AisleOverride,
	type IngredientParserOptions
} from '@dishdown/core';
import { readOrNull, writeDataNote } from './data-note.ts';
import type { NoteLocks } from './note-locks.ts';

export const AISLES_FILE = 'aisles.md';

/** The title of a new aisles.md, by recipe locale. */
const TITLES: Record<string, string> = { en: 'Aisles', 'pt-PT': 'Corredores' };

const EMPTY: AislesNote = { overrides: [], aisles: [] };

export class AisleStore {
	readonly path: string;
	private note: AislesNote = EMPTY;
	private text: string | null = null;
	/** Only the newest reload sets the cache: an older read can finish later. */
	private reloadSeq = 0;

	constructor(
		readonly dataDir: string,
		private readonly parserOptions: IngredientParserOptions,
		private readonly locale: string,
		private readonly locks: NoteLocks
	) {
		this.path = join(dataDir, AISLES_FILE);
	}

	overrides(): readonly AisleOverride[] {
		return this.note.overrides;
	}

	/** The aisles to offer: the locale's, in list order ("Other" last), then the household's own. */
	names(): string[] {
		const { order, other } = categoryTable(this.locale);
		const known = [...order.filter((a) => a !== other), other];
		const seen = new Set(known.map(foldForCategory));
		const own = this.note.aisles.filter((a) => !seen.has(foldForCategory(a)));
		return [...known.slice(0, -1), ...own, other];
	}

	/** Reads aisles.md again (a missing file has no overrides). True when its text changed. */
	async reload(): Promise<boolean> {
		const seq = ++this.reloadSeq;
		const text = await readOrNull(this.path);
		if (seq !== this.reloadSeq || text === this.text) return false;
		this.text = text;
		this.note = text === null ? EMPTY : parseAisles(text, this.parserOptions);
		return true;
	}

	/** Moves the key's name to `aisle` for the household. True when aisles.md changed. Throws PantryWriteError. */
	set(key: string, aisle: string): Promise<boolean> {
		const name = nameOfKey(key);
		const title = TITLES[this.locale] ?? TITLES.en!;
		return writeDataNote(
			this.locks,
			this.dataDir,
			AISLES_FILE,
			(current) => setItemAisle(current, { name, display: capitalizeFirst(name) }, aisle, this.locale, title, this.parserOptions),
			() => this.reload()
		);
	}
}
