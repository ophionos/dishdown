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
	aisleOrder,
	arrangeAisles,
	capitalizeFirst,
	nameOfKey,
	parseAisles,
	setItemAisle,
	shopOfAisle,
	type AislesNote,
	type ShopPlan,
	type AisleOverride,
	type IngredientParserOptions
} from '@dishdown/core';
import { readOrNull, writeDataNote } from './data-note.ts';
import type { NoteLocks } from './note-locks.ts';

export const AISLES_FILE = 'aisles.md';

/** The title of a new aisles.md, by recipe locale. */
const TITLES: Record<string, string> = { en: 'Aisles', 'pt-PT': 'Corredores' };

const EMPTY: AislesNote = { overrides: [], aisles: [], arranged: false, shops: [], aisleShops: new Map() };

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

	/** The aisles in list order (core `aisleOrder`, #145): the household's arranged order, else the locale's then its own. "Other" last. */
	names(): string[] {
		return aisleOrder(this.locale, this.note);
	}

	/** The household's shops (#138), the default first. Empty: the list has no shops. */
	shops(): string[] {
		return this.note.shops;
	}

	/** The shop of an aisle (#138): its tag, else the default shop; null without shops. */
	shopOf(aisle: string): string | null {
		return shopOfAisle(this.note, aisle);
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

	/**
	 * "Arrange aisles" (#145): the sections of aisles.md in `order`, marked
	 * arranged; with `shops` (#138), also the shop list and each aisle's shop
	 * tag. True when the file changed. Throws PantryWriteError.
	 */
	arrange(order: readonly string[], shops?: ShopPlan): Promise<boolean> {
		const title = TITLES[this.locale] ?? TITLES.en!;
		return writeDataNote(this.locks, this.dataDir, AISLES_FILE, (current) => arrangeAisles(current, order, this.locale, title, shops), () => this.reload());
	}
}
