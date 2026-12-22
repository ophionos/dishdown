import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NutritionFood, NutritionTable } from '@dishdown/core';
import { openDatabase } from '../db.ts';
import { NoteLocks } from '../note-locks.ts';
import { NutritionError, NutritionStore } from './nutrition-store.ts';
import { SHIPPED_TABLES } from './shipped.ts';

let dir: string;
let nutritionDir: string;
let db: DatabaseSync;
let stores: NutritionStore[];

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'dd-nutrition-'));
	nutritionDir = join(dir, 'nutrition');
	db = openDatabase(':memory:');
	stores = [];
});

afterEach(async () => {
	vi.useRealTimers();
	for (const s of stores) s.close();
	db.close();
	await rm(dir, { recursive: true, force: true });
});

function food(id: string, name: string, kcal = 100): NutritionFood {
	return { id, name, group: 'g', raw: null, per100g: { energyKcal: kcal, protein: 1, fat: 1, carbs: 1, fibre: 1, salt: 0 } };
}

function table(source: string, foods: NutritionFood[], title = `Table ${source}`): NutritionTable {
	return { format: 1, source, title, version: '1', language: 'pt-PT', attribution: `Source ${source}`, foods };
}

async function put(id: string, value: unknown): Promise<void> {
	await mkdir(nutritionDir, { recursive: true });
	await writeFile(join(nutritionDir, `${id}.json`), typeof value === 'string' ? value : JSON.stringify(value));
}

/** A shipped table in its own folder, so a spec never reads the 1.7 MB file. */
async function shippedFile(value: NutritionTable): Promise<string> {
	const shippedDir = join(dir, 'shipped');
	await mkdir(shippedDir, { recursive: true });
	const path = join(shippedDir, `${value.source}.json`);
	await writeFile(path, JSON.stringify(value));
	return path;
}

function store(options: { shipped?: Record<string, string>; idleMs?: number; onWeightsChanged?: () => void } = {}): NutritionStore {
	const s = new NutritionStore({
		dataDir: dir,
		db,
		locks: new NoteLocks(),
		shipped: options.shipped ?? {},
		idleMs: options.idleMs,
		onWeightsChanged: options.onWeightsChanged
	});
	stores.push(s);
	return s;
}

async function codeOf(run: () => Promise<unknown>): Promise<string> {
	try {
		await run();
	} catch (e) {
		if (e instanceof NutritionError) return e.code;
		throw e;
	}
	throw new Error('not refused');
}

describe('NutritionStore: tables', () => {
	it('reads no table until one is needed, and drops every table 10 minutes after the last use', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
		await put('test-a', table('test-a', [food('1', 'Arroz')]));
		await put('test-b', table('test-b', [food('2', 'Feijão')]));
		const s = store();
		expect(s.loadedIds()).toEqual([]);
		// The settings view reads the files but keeps only a small summary.
		expect((await s.sources()).sources.map((v) => [v.id, v.foods])).toEqual([
			['test-a', 1],
			['test-b', 1]
		]);
		expect(s.loadedIds()).toEqual([]);

		expect((await s.table('test-a'))?.foods).toHaveLength(1);
		expect(s.loadedIds()).toEqual(['test-a']);
		vi.advanceTimersByTime(9 * 60_000);
		await s.table('test-b'); // a use of any table moves the drop
		vi.advanceTimersByTime(9 * 60_000);
		expect(s.loadedIds()).toEqual(['test-a', 'test-b']);
		vi.advanceTimersByTime(60_000);
		expect(s.loadedIds()).toEqual([]);
		expect((await s.table('test-a'))?.foods[0]?.name).toBe('Arroz');
	});

	it('takes the idle time from the options', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
		await put('test-a', table('test-a', [food('1', 'Arroz')]));
		const s = store({ idleMs: 1000 });
		await s.table('test-a');
		vi.advanceTimersByTime(1000);
		expect(s.loadedIds()).toEqual([]);
	});

	it('reads a changed file again', async () => {
		await put('test-a', table('test-a', [food('1', 'Arroz')]));
		const s = store();
		expect((await s.table('test-a'))?.foods).toHaveLength(1);
		await put('test-a', table('test-a', [food('1', 'Arroz'), food('2', 'Arroz agulha cru')]));
		expect((await s.table('test-a'))?.foods).toHaveLength(2);
	});

	it('uses a data-folder file with the id of a shipped table in its place', async () => {
		const shipped = { 'usda-sr': await shippedFile(table('usda-sr', [food('1', 'Rice')], 'Shipped')) };
		const s = store({ shipped });
		expect((await s.table('usda-sr'))?.title).toBe('Shipped');
		expect((await s.sources()).sources).toMatchObject([{ id: 'usda-sr', origin: 'shipped', title: 'Shipped', enabled: true }]);

		await put('usda-sr', table('usda-sr', [food('1', 'Rice'), food('2', 'Beans')], 'Newer'));
		expect((await s.table('usda-sr'))?.title).toBe('Newer');
		expect((await s.sources()).sources).toMatchObject([{ id: 'usda-sr', origin: 'data', title: 'Newer', foods: 2 }]);
	});

	it('lists a file that does not validate with its reason, and does not load it', async () => {
		await put('test-a', table('test-a', [food('1', 'Arroz')]));
		await put('broken', '{ "format": 1,');
		const shape = table('shape', [food('1', 'Arroz')]);
		(shape.foods[0]!.per100g as unknown as Record<string, unknown>).fat = '1';
		await put('shape', shape);
		await put('old', { ...table('old', []), format: 2 });
		await put('Not An Id', table('x', [])); // not a table id: ignored
		await writeFile(join(nutritionDir, 'notes.txt'), 'x');

		const s = store();
		const data = await s.sources();
		expect(data.sources.map((v) => v.id)).toEqual(['test-a']);
		expect(data.invalid).toEqual([
			{ file: 'broken.json', reason: 'notJson', detail: expect.any(String) },
			{ file: 'old.json', reason: 'badShape', detail: 'format' },
			{ file: 'shape.json', reason: 'badShape', detail: 'foods[0].per100g.fat' }
		]);
		expect(await s.table('broken')).toBeNull();
		expect(await s.table('shape')).toBeNull();
		expect(s.loadedIds()).toEqual([]);
		expect(await s.order()).toEqual(['test-a']);
	});

	it('falls back to the shipped table when its data-folder override does not validate', async () => {
		const shipped = { 'usda-sr': await shippedFile(table('usda-sr', [food('1', 'Rice')], 'Shipped')) };
		await put('usda-sr', '[]');
		const s = store({ shipped });
		expect((await s.table('usda-sr'))?.title).toBe('Shipped');
		const data = await s.sources();
		expect(data.sources).toMatchObject([{ id: 'usda-sr', origin: 'shipped' }]);
		expect(data.invalid).toMatchObject([{ file: 'usda-sr.json', reason: 'badShape' }]);
	});

	it('searches one table', async () => {
		await put('test-a', table('test-a', [food('1', 'Arroz cozido'), { ...food('2', 'Arroz agulha cru'), raw: true }, food('3', 'Feijão')]));
		const s = store();
		expect((await s.search('test-a', 'arroz', 20)).map((f) => f.id)).toEqual(['2', '1']);
		expect(await codeOf(() => s.search('nope', 'arroz', 20))).toBe('nutritionSourceUnknown');
	});

	it('loads and validates the shipped USDA SR Legacy table', async () => {
		const s = store({ shipped: { ...SHIPPED_TABLES } });
		const usda = await s.table('usda-sr');
		expect(usda?.source).toBe('usda-sr');
		expect(usda?.foods).toHaveLength(7793);
	});
});

describe('NutritionStore: source order', () => {
	it('enables every table by default: insa, ciqual, usda-sr, then the rest by id', async () => {
		const shipped = { 'usda-sr': await shippedFile(table('usda-sr', [])) };
		for (const id of ['zzz', 'abc', 'ciqual', 'insa']) await put(id, table(id, []));
		const s = store({ shipped });
		expect(await s.order()).toEqual(['insa', 'ciqual', 'usda-sr', 'abc', 'zzz']);
	});

	it('keeps a saved order, skips an id that has no table, and refuses an unknown id', async () => {
		for (const id of ['insa', 'test-a', 'test-b']) await put(id, table(id, []));
		const s = store();
		const data = await s.setOrder(['test-b', 'insa']);
		expect(data.sources.map((v) => [v.id, v.enabled])).toEqual([
			['test-b', true],
			['insa', true],
			['test-a', false]
		]);
		expect(await s.order()).toEqual(['test-b', 'insa']);
		await rm(join(nutritionDir, 'insa.json'));
		expect(await s.order()).toEqual(['test-b']);
		expect(await codeOf(() => s.setOrder(['test-a', 'nope']))).toBe('nutritionSourceUnknown');
		expect(await s.order()).toEqual(['test-b']);
		await s.setOrder([]);
		expect(await s.order()).toEqual([]);
	});
});

describe('NutritionStore: mapping.json', () => {
	const mappingPath = () => join(nutritionDir, 'mapping.json');
	const mappingFile = async () => JSON.parse(await readFile(mappingPath(), 'utf8'));

	beforeEach(async () => {
		await put('test-a', table('test-a', [food('a1', 'Arroz carolino'), food('a2', 'Arroz agulha')]));
		await put('test-b', table('test-b', [food('b1', 'Rice')]));
	});

	it('is empty when the file is missing', async () => {
		expect(await store().readMapping()).toEqual({ mapping: { format: 1, foods: {}, weights: [] }, invalid: false });
	});

	it('keeps at most one food per key and source, and leaves no temp file', async () => {
		const s = store();
		await s.map('arroz', 'test-a', 'a1');
		await s.map('arroz', 'test-b', 'b1');
		await s.map('arroz', 'test-a', 'a2');
		expect((await mappingFile()).foods).toEqual({
			arroz: [
				{ source: 'test-b', id: 'b1' },
				{ source: 'test-a', id: 'a2' }
			]
		});
		await s.unmap('arroz', 'test-b');
		await s.unmap('arroz', 'test-a');
		expect(await mappingFile()).toEqual({ format: 1, foods: {}, weights: [] });
		expect((await readdir(nutritionDir)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
	});

	it('refuses an unknown source or food id', async () => {
		const s = store();
		expect(await codeOf(() => s.map('arroz', 'nope', 'a1'))).toBe('nutritionSourceUnknown');
		expect(await codeOf(() => s.map('arroz', 'test-a', 'b1'))).toBe('nutritionFoodUnknown');
		expect(await codeOf(() => s.unmap('arroz', 'nope'))).toBe('nutritionSourceUnknown');
	});

	it('adds, replaces and removes a gram weight by key and unit', async () => {
		const s = store();
		await s.weight('ovos', '', 50);
		await s.weight('alho', 'dente', 4);
		await s.weight('ovos', '', 60);
		expect((await mappingFile()).weights).toEqual([
			{ key: 'alho', unit: 'dente', grams: 4 },
			{ key: 'ovos', unit: '', grams: 60 }
		]);
		await s.weight('alho', 'dente', null);
		expect((await mappingFile()).weights).toEqual([{ key: 'ovos', unit: '', grams: 60 }]);
	});

	it('reads the file again before each change, and runs changes one at a time', async () => {
		const s = store();
		await s.map('arroz', 'test-a', 'a1');
		// An edit outside the app (a sync tool) between two changes is kept.
		const edited = await mappingFile();
		edited.weights.push({ key: 'ovos', unit: '', grams: 52 });
		await writeFile(mappingPath(), JSON.stringify(edited));
		await Promise.all([s.map('rice', 'test-b', 'b1'), s.weight('alho', 'dente', 5), s.map('arroz agulha', 'test-a', 'a2')]);
		const after = await mappingFile();
		expect(Object.keys(after.foods).sort()).toEqual(['arroz', 'arroz agulha', 'rice']);
		expect(after.weights).toEqual([
			{ key: 'ovos', unit: '', grams: 52 },
			{ key: 'alho', unit: 'dente', grams: 5 }
		]);
	});

	it('never overwrites a mapping.json that does not validate', async () => {
		await writeFile(mappingPath(), '{ "format": 1, "foods": [] }');
		const s = store();
		expect(await s.readMapping()).toEqual({ mapping: { format: 1, foods: {}, weights: [] }, invalid: true });
		expect(await codeOf(() => s.map('arroz', 'test-a', 'a1'))).toBe('nutritionMappingInvalid');
		expect(await codeOf(() => s.weight('ovos', '', 50))).toBe('nutritionMappingInvalid');
		expect(await readFile(mappingPath(), 'utf8')).toBe('{ "format": 1, "foods": [] }');
		expect((await s.sources()).mappingInvalid).toBe(true);
	});
});

describe('NutritionStore: density overrides (#130)', () => {
	const mappingPath = () => join(nutritionDir, 'mapping.json');

	it('is empty before the weights are loaded, and when there is no mapping.json', async () => {
		const s = store();
		expect(s.densityOverrides()).toEqual([]);
		await s.loadWeights();
		expect(s.densityOverrides()).toEqual([]);
	});

	it('loads the weights of mapping.json at start', async () => {
		await mkdir(nutritionDir, { recursive: true });
		const weights = [{ key: 'farinha', unit: 'ml', grams: 0.5 }];
		await writeFile(mappingPath(), JSON.stringify({ format: 1, foods: {}, weights }));
		const s = store();
		await s.loadWeights();
		expect(s.densityOverrides()).toEqual(weights);
	});

	it('answers whether a reload changed the weights (#166)', async () => {
		const s = store();
		expect(await s.loadWeights()).toBe(false); // no file: still empty
		await mkdir(nutritionDir, { recursive: true });
		const weights = [{ key: 'farinha', unit: 'ml', grams: 0.5 }];
		await writeFile(mappingPath(), JSON.stringify({ format: 1, foods: {}, weights }));
		expect(await s.loadWeights()).toBe(true);
		expect(s.densityOverrides()).toEqual(weights);
		expect(await s.loadWeights()).toBe(false);
	});

	it('refreshes after a weight change and calls onWeightsChanged', async () => {
		const changed = vi.fn();
		const s = store({ onWeightsChanged: changed });
		await s.loadWeights();
		await s.weight('farinha', 'ML', 0.5);
		expect(s.densityOverrides()).toEqual([{ key: 'farinha', unit: 'ml', grams: 0.5 }]);
		expect(changed).toHaveBeenCalledTimes(1);
		await s.weight('farinha', 'ml', null);
		expect(s.densityOverrides()).toEqual([]);
		expect(changed).toHaveBeenCalledTimes(2);
	});

	it('is empty for a mapping.json that does not validate, and a refused change calls nothing', async () => {
		await mkdir(nutritionDir, { recursive: true });
		await writeFile(mappingPath(), '{ "format": 1, "foods": [] }');
		const changed = vi.fn();
		const s = store({ onWeightsChanged: changed });
		await s.loadWeights();
		expect(s.densityOverrides()).toEqual([]);
		expect(await codeOf(() => s.weight('farinha', 'ml', 0.5))).toBe('nutritionMappingInvalid');
		expect(s.densityOverrides()).toEqual([]);
		expect(changed).not.toHaveBeenCalled();
	});
});

describe('NutritionStore: match resolution', () => {
	beforeEach(async () => {
		await put('test-a', table('test-a', [food('a1', 'Arroz carolino')]));
		await put('test-b', table('test-b', [food('b1', 'Rice')]));
	});

	it('takes the first enabled source that has a food for the key', async () => {
		const s = store();
		await s.map('arroz', 'test-b', 'b1');
		await s.map('arroz', 'test-a', 'a1');
		await s.map('rice', 'test-b', 'b1');
		await s.setOrder(['test-a', 'test-b']);
		let m = await s.matcher();
		expect(m.match('arroz')).toMatchObject({ source: 'test-a', food: { id: 'a1' } });
		expect(m.match('rice')).toMatchObject({ source: 'test-b', food: { id: 'b1' } });
		expect(m.match('feijão')).toBeNull();

		await s.setOrder(['test-b', 'test-a']);
		m = await s.matcher();
		expect(m.match('arroz')).toMatchObject({ source: 'test-b' });
		expect(m.enabled).toEqual(['test-b', 'test-a']);

		await s.setOrder(['test-a']);
		expect((await s.matcher()).match('rice')).toBeNull();
	});

	it('uses the food chosen last, also from a later source (#225)', async () => {
		const s = store();
		await s.setOrder(['test-a', 'test-b']);
		await s.map('arroz', 'test-a', 'a1');
		await s.map('arroz', 'test-b', 'b1');
		expect((await s.matcher()).match('arroz')).toMatchObject({ source: 'test-b', food: { id: 'b1' } });
		// A match of a later source stays, for when the first one is removed or turned off.
		await s.map('arroz', 'test-a', 'a1');
		expect((await s.matcher()).match('arroz')).toMatchObject({ source: 'test-a', food: { id: 'a1' } });
		await s.unmap('arroz', 'test-a');
		expect((await s.matcher()).match('arroz')).toMatchObject({ source: 'test-b', food: { id: 'b1' } });
	});

	it('keeps the match of a source that is off when a food is chosen (#225)', async () => {
		const s = store();
		await s.map('arroz', 'test-a', 'a1');
		await s.setOrder(['test-b']);
		await s.map('arroz', 'test-b', 'b1');
		await s.setOrder(['test-a', 'test-b']);
		expect((await s.matcher()).match('arroz')).toMatchObject({ source: 'test-a' });
	});

	it('skips a mapped food id that the table no longer has', async () => {
		const s = store();
		await s.map('arroz', 'test-b', 'b1');
		await s.map('arroz', 'test-a', 'a1');
		await put('test-a', table('test-a', [food('a9', 'Outro')]));
		expect((await s.matcher()).match('arroz')).toMatchObject({ source: 'test-b', food: { id: 'b1' } });
	});

	it('gives the user weights, and no matches when mapping.json does not validate', async () => {
		const s = store();
		await s.map('arroz', 'test-a', 'a1');
		await s.weight('ovos', '', 50);
		expect((await s.matcher()).weights).toEqual([{ key: 'ovos', unit: '', grams: 50 }]);
		await writeFile(join(nutritionDir, 'mapping.json'), 'nope');
		const m = await s.matcher();
		expect(m.mappingInvalid).toBe(true);
		expect(m.match('arroz')).toBeNull();
		expect(m.weights).toEqual([]);
	});
});
