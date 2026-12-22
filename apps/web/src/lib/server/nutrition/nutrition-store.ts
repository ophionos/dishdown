/**
 * Nutrition tables, the confirmed matches and the source order (#44).
 *
 * - **Tables** are `<data>/nutrition/<id>.json` (core's `NutritionTable`,
 *   format 1) plus the shipped ones (`shipped.ts`). A data-folder file with
 *   the id of a shipped table is used in its place; when it does not validate,
 *   the shipped table is used and the file is listed on /settings with its
 *   reason. Nothing is read at startup. A table is parsed when an estimate or
 *   a search needs it, kept, and every kept table is dropped 10 minutes after
 *   the last use (one unref'd timer). /settings reads each file once and keeps
 *   only a small summary, by path, size and mtime.
 * - **mapping.json** holds the matches the user confirmed (at most one food
 *   per key and source) and the user's gram weights. A missing file is empty.
 *   Writes run one at a time in the `NoteLocks` queue, read the file again
 *   inside their turn, and go to a temp file named `.mapping-….tmp` that is
 *   then renamed. A file that does not validate is never overwritten: the
 *   write is refused (`nutritionMappingInvalid`) and an estimate uses no
 *   matches and no user weights.
 * - **Source order**: `app_setting` `nutrition.sources`, a JSON array of the
 *   enabled ids. Unset: every table, ordered insa, ciqual, usda-sr, then the
 *   rest by id. An id with no valid table is skipped.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { nutritionCandidates, nutritionKey, type GramWeight, type NutritionFood, type NutritionMatch, type NutritionTable } from '@dishdown/core';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import { isRecord } from '#lib/is-record.ts';
import {
	SOURCE_ID,
	type NutritionInvalidFile,
	type NutritionInvalidReason,
	type NutritionSourceRef,
	type NutritionSourcesData,
	type NutritionSourceView
} from '#lib/nutrition-types.ts';
import type { NoteLocks } from '../note-locks.ts';
import { SHIPPED_TABLES } from './shipped.ts';

export const NUTRITION_DIR = 'nutrition';
export const MAPPING_FILE = 'mapping.json';
const MAPPING_LOCK = `${NUTRITION_DIR}/${MAPPING_FILE}`;
const SETTING_SOURCES = 'nutrition.sources';
export const DEFAULT_IDLE_MS = 10 * 60_000;
/** A larger file is not read: SR Legacy is 1.7 MB, so this leaves a wide margin. */
const MAX_TABLE_BYTES = 64 * 1024 * 1024;
/** The default order of the known sources; any other id follows, by id. */
const PREFERRED = ['insa', 'ciqual', 'usda-sr'];

export interface MappingEntry {
	source: string;
	id: string;
}

export interface NutritionMapping {
	format: 1;
	/** By `nutritionKey` (the name part of the grocery key). */
	foods: Record<string, MappingEntry[]>;
	weights: GramWeight[];
}

export interface NutritionMatcher {
	/** The enabled sources that have a table, in order. */
	enabled: string[];
	match(key: string): NutritionMatch | null;
	/** The user's weights from mapping.json (put them before the built-in ones). */
	weights: GramWeight[];
	mappingInvalid: boolean;
	/** The loaded table of an enabled source. */
	table(id: string): NutritionTable | undefined;
}

export class NutritionError extends Error {
	override name = 'NutritionError';
	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly status = 400,
		readonly params?: ErrorParams
	) {
		super(message);
	}
}

export interface NutritionStoreOptions {
	dataDir: string;
	db: DatabaseSync;
	locks: NoteLocks;
	/** Shipped tables by id; specs pass their own small files. Default: `SHIPPED_TABLES`. */
	shipped?: Readonly<Record<string, string>>;
	/** How long tables stay in memory after the last use. Default 10 minutes. */
	idleMs?: number | undefined;
	/** Called after `weight()` changed the household's gram weights (#130): the list shows densities. */
	onWeightsChanged?: (() => void) | undefined;
}

interface Candidate {
	path: string;
	origin: 'shipped' | 'data';
}

type Checked = { ok: true; table: NutritionTable } | { ok: false; reason: NutritionInvalidReason; detail: string };

interface Summary {
	ref: NutritionSourceRef;
	foods: number;
}

interface FileState {
	mtimeMs: number;
	size: number;
	result: { ok: true; summary: Summary } | { ok: false; reason: NutritionInvalidReason; detail: string };
}

interface Loaded {
	path: string;
	mtimeMs: number;
	size: number;
	table: NutritionTable;
	byId: Map<string, NutritionFood>;
}

const EMPTY_MAPPING = (): NutritionMapping => ({ format: 1, foods: {}, weights: [] });

const NUTRIENTS = ['energyKcal', 'protein', 'fat', 'carbs', 'fibre', 'salt'] as const;

/**
 * Checks the shape cheaply: the header strings, and for each food its id,
 * name and group strings, `raw` and every value a number or null. Answers the
 * path of the first wrong field.
 */
export function checkTable(value: unknown): NutritionTable | string {
	if (!isRecord(value)) return '(root)';
	if (value.format !== 1) return 'format';
	for (const k of ['source', 'title', 'version', 'attribution'] as const) if (typeof value[k] !== 'string') return k;
	if (value.language !== undefined && typeof value.language !== 'string') return 'language';
	if (!Array.isArray(value.foods)) return 'foods';
	for (let i = 0; i < value.foods.length; i++) {
		const f: unknown = value.foods[i];
		const at = `foods[${i}]`;
		if (!isRecord(f)) return at;
		if (typeof f.id !== 'string' || f.id === '') return `${at}.id`;
		if (typeof f.name !== 'string') return `${at}.name`;
		if (f.group !== undefined && typeof f.group !== 'string') return `${at}.group`;
		if (f.raw !== undefined && f.raw !== null && typeof f.raw !== 'boolean') return `${at}.raw`;
		const p = f.per100g;
		if (!isRecord(p)) return `${at}.per100g`;
		for (const k of NUTRIENTS) {
			const v = p[k];
			if (v !== null && (typeof v !== 'number' || !Number.isFinite(v))) return `${at}.per100g.${k}`;
		}
	}
	return value as unknown as NutritionTable;
}

/** The mapping from untrusted JSON, or null when it does not validate. */
export function checkMapping(value: unknown): NutritionMapping | null {
	if (!isRecord(value) || value.format !== 1 || !isRecord(value.foods) || !Array.isArray(value.weights)) return null;
	const foods: Record<string, MappingEntry[]> = {};
	for (const [key, list] of Object.entries(value.foods)) {
		if (!Array.isArray(list)) return null;
		const entries: MappingEntry[] = [];
		for (const e of list) {
			if (!isRecord(e) || typeof e.source !== 'string' || !SOURCE_ID.test(e.source) || typeof e.id !== 'string' || e.id === '') return null;
			entries.push({ source: e.source, id: e.id });
		}
		foods[key] = entries;
	}
	const weights: GramWeight[] = [];
	for (const w of value.weights) {
		if (!isRecord(w) || typeof w.key !== 'string' || typeof w.unit !== 'string' || typeof w.grams !== 'number') return null;
		if (!Number.isFinite(w.grams) || w.grams <= 0) return null;
		weights.push({ key: w.key, unit: w.unit, grams: w.grams });
	}
	return { format: 1, foods, weights };
}

export function refOf(table: NutritionTable, id: string): NutritionSourceRef {
	return { id, title: table.title, version: table.version, attribution: table.attribution };
}

function defaultOrder(ids: Iterable<string>): string[] {
	const rank = (id: string) => {
		const i = PREFERRED.indexOf(id);
		return i < 0 ? PREFERRED.length : i;
	};
	return [...ids].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
}

export class NutritionStore {
	readonly dir: string;
	private readonly shipped: Readonly<Record<string, string>>;
	private readonly idleMs: number;
	/** Parsed tables by id; dropped together after `idleMs` without a use. */
	private readonly tables = new Map<string, Loaded>();
	/** The result of reading each file, by path: kept small, survives the drop. */
	private readonly files = new Map<string, FileState>();
	/** One read per file at a time. */
	private readonly reading = new Map<string, Promise<Checked>>();
	private timer: ReturnType<typeof setTimeout> | null = null;
	/** The weights of mapping.json, kept in memory for the unit display (#130). */
	private overrides: readonly GramWeight[] = [];

	constructor(private readonly options: NutritionStoreOptions) {
		this.dir = join(options.dataDir, NUTRITION_DIR);
		this.shipped = options.shipped ?? SHIPPED_TABLES;
		this.idleMs = options.idleMs ?? DEFAULT_IDLE_MS;
	}

	/** The ids of the tables in memory now (for specs and checks). */
	loadedIds(): string[] {
		return [...this.tables.keys()].sort();
	}

	/**
	 * The household's gram weights from mapping.json, from memory (the unit
	 * display reads them on every request). Empty until `loadWeights()` has run,
	 * and when the file does not validate. Only the unit "ml" counts there.
	 */
	densityOverrides(): readonly GramWeight[] {
		return this.overrides;
	}

	/**
	 * Reads mapping.json into memory. Called at startup, after an in-app change, and when
	 * the data-folder watch sees the file change (#166). True when the weights differ.
	 */
	async loadWeights(): Promise<boolean> {
		const { mapping, invalid } = await this.readMapping();
		const next = invalid ? [] : mapping.weights;
		const changed = JSON.stringify(next) !== JSON.stringify(this.overrides);
		this.overrides = next;
		return changed;
	}

	/** Drops the tables and stops the timer. */
	close(): void {
		this.drop();
	}

	// ---- Tables ----

	/** The table of a source, read when needed; null when no file of that id validates. */
	async table(id: string): Promise<NutritionTable | null> {
		return (await this.loaded(id))?.table ?? null;
	}

	/** Up to `limit` foods of one source whose names match the query. */
	async search(source: string, query: string, limit: number): Promise<NutritionFood[]> {
		const table = await this.table(source);
		if (!table) throw unknownSource(source);
		return nutritionCandidates(query, table, limit);
	}

	private async loaded(id: string): Promise<Loaded | null> {
		const candidates = (await this.candidates()).get(id) ?? [];
		for (const c of candidates) {
			const st = await statOrNull(c.path);
			if (!st) continue;
			const cached = this.tables.get(id);
			if (cached && cached.path === c.path && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
				this.touch();
				return cached;
			}
			const checked = await this.read(c.path, st);
			if (!checked.ok) continue;
			const loaded: Loaded = {
				path: c.path,
				mtimeMs: st.mtimeMs,
				size: st.size,
				table: checked.table,
				byId: new Map(checked.table.foods.map((f) => [f.id, f]))
			};
			this.tables.set(id, loaded);
			this.touch();
			return loaded;
		}
		return null;
	}

	/** Reads and checks one file, and notes its summary or its reason. */
	private read(path: string, st: { mtimeMs: number; size: number }): Promise<Checked> {
		const key = `${path}\n${st.mtimeMs}\n${st.size}`;
		let pending = this.reading.get(key);
		if (!pending) {
			pending = this.parse(path, st).finally(() => this.reading.delete(key));
			this.reading.set(key, pending);
		}
		return pending;
	}

	private async parse(path: string, st: { mtimeMs: number; size: number }): Promise<Checked> {
		let checked: Checked;
		if (st.size > MAX_TABLE_BYTES) {
			checked = { ok: false, reason: 'tooLarge', detail: `${st.size} bytes` };
		} else {
			let text: string | null = null;
			try {
				text = await readFile(path, 'utf8');
			} catch (e) {
				checked = { ok: false, reason: 'unreadable', detail: (e as NodeJS.ErrnoException).code ?? 'error' };
			}
			if (text !== null) {
				let value: unknown;
				try {
					value = JSON.parse(text);
					const t = checkTable(value);
					checked = typeof t === 'string' ? { ok: false, reason: 'badShape', detail: t } : { ok: true, table: t };
				} catch (e) {
					checked = { ok: false, reason: 'notJson', detail: (e instanceof Error ? e.message : 'JSON').slice(0, 160) };
				}
			}
		}
		checked ??= { ok: false, reason: 'unreadable', detail: 'error' };
		const id = path.replace(/^.*[\\/]/, '').replace(/\.json$/, '');
		this.files.set(path, {
			mtimeMs: st.mtimeMs,
			size: st.size,
			result: checked.ok
				? { ok: true, summary: { ref: refOf(checked.table, id), foods: checked.table.foods.length } }
				: { ok: false, reason: checked.reason, detail: checked.detail }
		});
		return checked;
	}

	/** The summary of a file from the small cache, else from a read that keeps nothing else. */
	private async describe(path: string): Promise<FileState | null> {
		const st = await statOrNull(path);
		if (!st) return null;
		const known = this.files.get(path);
		if (known && known.mtimeMs === st.mtimeMs && known.size === st.size) return known;
		await this.read(path, st);
		return this.files.get(path) ?? null;
	}

	private touch(): void {
		if (this.timer) clearTimeout(this.timer);
		this.timer = setTimeout(() => this.drop(), this.idleMs);
		this.timer.unref?.();
	}

	private drop(): void {
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
		this.tables.clear();
	}

	/** Every table id with its files: the data folder's first, then the shipped one. */
	private async candidates(): Promise<Map<string, Candidate[]>> {
		const out = new Map<string, Candidate[]>();
		let names: string[] = [];
		try {
			names = await readdir(this.dir);
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
		}
		for (const name of names.sort()) {
			if (name === MAPPING_FILE || !name.endsWith('.json')) continue;
			const id = name.slice(0, -'.json'.length);
			if (!SOURCE_ID.test(id)) continue;
			out.set(id, [{ path: join(this.dir, name), origin: 'data' }]);
		}
		for (const [id, path] of Object.entries(this.shipped)) {
			out.set(id, [...(out.get(id) ?? []), { path, origin: 'shipped' }]);
		}
		return out;
	}

	// ---- Sources and their order ----

	/** The enabled sources that have a valid table, in the order an estimate tries them. */
	async order(): Promise<string[]> {
		const candidates = await this.candidates();
		const out: string[] = [];
		for (const id of this.wanted(candidates)) {
			for (const c of candidates.get(id) ?? []) {
				if ((await this.describe(c.path))?.result.ok) {
					out.push(id);
					break;
				}
			}
		}
		return out;
	}

	/** The saved order, or every id in the default order; ids without files left out. */
	private wanted(candidates: Map<string, Candidate[]>): string[] {
		const saved = this.savedOrder();
		return saved === null ? defaultOrder(candidates.keys()) : saved.filter((id) => candidates.has(id));
	}

	private savedOrder(): string[] | null {
		const row = this.options.db.prepare('SELECT value FROM app_setting WHERE key = ?').get(SETTING_SOURCES) as { value: string } | undefined;
		if (!row) return null;
		try {
			const value: unknown = JSON.parse(row.value);
			if (Array.isArray(value) && value.every((v) => typeof v === 'string')) return value as string[];
		} catch {
			// A broken value counts as unset.
		}
		return null;
	}

	/** Saves the enabled sources in order. Every id must have a file. */
	async setOrder(order: readonly string[]): Promise<NutritionSourcesData> {
		const candidates = await this.candidates();
		const unknown = order.find((id) => !candidates.has(id));
		if (unknown !== undefined) throw unknownSource(unknown);
		this.options.db
			.prepare('INSERT INTO app_setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
			.run(SETTING_SOURCES, JSON.stringify(order));
		return this.sources();
	}

	/** /settings: every valid table (enabled ones first, in order), the files that were not loaded. */
	async sources(): Promise<NutritionSourcesData> {
		const candidates = await this.candidates();
		const views = new Map<string, NutritionSourceView>();
		const invalid: NutritionInvalidFile[] = [];
		for (const [id, list] of candidates) {
			for (const c of list) {
				const state = await this.describe(c.path);
				if (!state) continue;
				if (!state.result.ok) {
					// Only a file name: the page never shows a server path.
					invalid.push({ file: `${id}.json`, reason: state.result.reason, detail: state.result.detail });
					continue;
				}
				if (!views.has(id)) views.set(id, { ...state.result.summary.ref, foods: state.result.summary.foods, origin: c.origin, enabled: false });
			}
		}
		const enabled = this.wanted(candidates).filter((id) => views.has(id));
		for (const id of enabled) views.get(id)!.enabled = true;
		const rest = defaultOrder([...views.keys()].filter((id) => !enabled.includes(id)));
		return {
			sources: [...enabled, ...rest].map((id) => views.get(id)!),
			invalid: invalid.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)),
			mappingInvalid: (await this.readMapping()).invalid
		};
	}

	/** The name and attribution of a table that is loaded or was read before. */
	async ref(id: string): Promise<NutritionSourceRef | null> {
		const t = this.tables.get(id);
		if (t) return refOf(t.table, id);
		for (const c of (await this.candidates()).get(id) ?? []) {
			const state = await this.describe(c.path);
			if (state?.result.ok) return state.result.summary.ref;
		}
		return null;
	}

	/**
	 * Loads the enabled tables and answers the match of a key: the first
	 * enabled source (in order) for which mapping.json has a food for the key
	 * and the table has that food id.
	 */
	async matcher(): Promise<NutritionMatcher> {
		const candidates = await this.candidates();
		const loaded = new Map<string, Loaded>();
		for (const id of this.wanted(candidates)) {
			const l = await this.loaded(id);
			if (l) loaded.set(id, l);
		}
		const { mapping, invalid } = await this.readMapping();
		const enabled = [...loaded.keys()];
		return {
			enabled,
			weights: mapping.weights,
			mappingInvalid: invalid,
			table: (id) => loaded.get(id)?.table,
			match: (key) => {
				const entries = mapping.foods[key];
				if (!entries) return null;
				for (const source of enabled) {
					const entry = entries.find((e) => e.source === source);
					const food = entry && loaded.get(source)?.byId.get(entry.id);
					if (food) return { source, food };
				}
				return null;
			}
		};
	}

	// ---- mapping.json ----

	private get mappingPath(): string {
		return join(this.dir, MAPPING_FILE);
	}

	/** The mapping; empty when the file is missing, and empty with `invalid` when it does not validate. */
	async readMapping(): Promise<{ mapping: NutritionMapping; invalid: boolean }> {
		let text: string;
		try {
			text = await readFile(this.mappingPath, 'utf8');
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { mapping: EMPTY_MAPPING(), invalid: false };
			throw e;
		}
		let value: unknown;
		try {
			value = JSON.parse(text);
		} catch {
			return { mapping: EMPTY_MAPPING(), invalid: true };
		}
		const mapping = checkMapping(value);
		return mapping ? { mapping, invalid: false } : { mapping: EMPTY_MAPPING(), invalid: true };
	}

	/**
	 * Confirms `id` of `source` for the key; replaces the key's earlier food of
	 * that source, and its foods of the enabled sources before it (#225): a match
	 * takes the first source with a food, so the chosen one would not count.
	 */
	async map(key: string, source: string, id: string): Promise<void> {
		const loaded = await this.loaded(source);
		if (!loaded) throw unknownSource(source);
		if (!loaded.byId.has(id)) {
			throw new NutritionError('nutritionFoodUnknown', `The table "${source}" has no food ${id}.`, 400, { source, id });
		}
		const k = nutritionKey(key);
		const order = this.wanted(await this.candidates());
		const replaced = new Set([source, ...order.slice(0, Math.max(0, order.indexOf(source)))]);
		await this.change((m) => {
			m.foods[k] = [...(m.foods[k] ?? []).filter((e) => !replaced.has(e.source)), { source, id }];
		});
	}

	async unmap(key: string, source: string): Promise<void> {
		if (!(await this.candidates()).has(source)) throw unknownSource(source);
		const k = nutritionKey(key);
		await this.change((m) => {
			const rest = (m.foods[k] ?? []).filter((e) => e.source !== source);
			if (rest.length > 0) m.foods[k] = rest;
			else delete m.foods[k];
		});
	}

	/** Sets the grams per piece (`unit` ""), per unit, or per ml for the key; null removes it. */
	async weight(key: string, unit: string, grams: number | null): Promise<void> {
		const k = nutritionKey(key);
		const u = unit.trim().toLowerCase();
		await this.change((m) => {
			m.weights = m.weights.filter((w) => !(nutritionKey(w.key) === k && w.unit.toLowerCase() === u));
			if (grams !== null) m.weights.push({ key: k, unit: u, grams });
		});
		this.options.onWeightsChanged?.();
	}

	/** One change of mapping.json, in the queue, on the file as it is now. */
	private change(step: (mapping: NutritionMapping) => void): Promise<void> {
		return this.options.locks.serial(MAPPING_LOCK, async () => {
			const { mapping, invalid } = await this.readMapping();
			if (invalid) {
				throw new NutritionError('nutritionMappingInvalid', `${MAPPING_LOCK} in the data folder is not valid, so it was not changed.`, 409);
			}
			step(mapping);
			await mkdir(this.dir, { recursive: true });
			const temp = join(this.dir, `.mapping-${randomBytes(6).toString('hex')}.tmp`);
			try {
				await writeFile(temp, `${JSON.stringify(mapping, null, '\t')}\n`, { encoding: 'utf8', flag: 'wx' });
				await rename(temp, this.mappingPath);
			} catch (e) {
				await rm(temp, { force: true });
				throw e;
			}
			this.overrides = mapping.weights;
		});
	}
}

function unknownSource(source: string): NutritionError {
	return new NutritionError('nutritionSourceUnknown', `There is no nutrition table "${source}".`, 400, { source });
}

async function statOrNull(path: string): Promise<{ mtimeMs: number; size: number } | null> {
	try {
		const st = await stat(path);
		return st.isFile() ? { mtimeMs: st.mtimeMs, size: st.size } : null;
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
		throw e;
	}
}
