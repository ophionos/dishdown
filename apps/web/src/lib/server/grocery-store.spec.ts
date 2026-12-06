import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ingredientKey, ingredientParserOptions, parsePantry } from '@dishdown/core';
import { parseListOp, type GroceryOp } from '#lib/grocery-types.ts';
import { startApp, type AppState } from './app-state.ts';
import { migrate, openDatabase, SCHEMA_VERSION } from './db.ts';
import { GroceryStore, ListOpError } from './grocery-store.ts';
import { changeStream } from './sse.ts';
import { capturingLogger, EXAMPLES_DATA_DIR, note, startNotesApp } from './test-helpers.ts';

let app: AppState;

beforeEach(async () => {
	app = await startApp({
		env: { DISHDOWN_DATA_DIR: EXAMPLES_DATA_DIR, DISHDOWN_LOCALE: 'pt-PT' },
		watch: false,
		log: capturingLogger(),
		database: ':memory:'
	});
});

afterEach(() => app.close());

const ARROZ = 'arroz-de-tomate-com-ovo';
const SOPA = 'sopa-de-legumes'; // CRLF on disk
const CEBOLA = ingredientKey('cebola', '');
const SAL = ingredientKey('sal', '');

function apply(op: GroceryOp, user: string | null = null) {
	app.grocery.apply(op, user);
	return app.grocery.list();
}

function allKeys(slug: string): string[] {
	const r = app.index.bySlug(slug)!;
	return r.ingredientGroups.flatMap((g) => g.lines.flatMap((l) => (l.parsed ? [ingredientKey(l.parsed.name, l.parsed.unit)] : [])));
}

function item(list: ReturnType<typeof apply>, key: string) {
	return list.items.find((i) => i.key === key);
}

describe('GroceryStore: recipes', () => {
	it('adds a recipe at a scale, recomputing amounts on the server', () => {
		const list = apply({ op: 'setRecipe', slug: ARROZ, scale: 2, keys: allKeys(ARROZ) });
		expect(item(list, ingredientKey('arroz carolino', 'g'))?.quantity).toBe(500);
		expect(item(list, CEBOLA)?.category).toBe('Frutas e legumes');
		expect(list.recipes).toEqual([
			expect.objectContaining({ title: 'Arroz de tomate com ovo', slug: ARROZ, scale: 2 })
		]);
	});

	it('merges two recipes, one of them CRLF, and keeps q.b. salt after one is removed', () => {
		apply({ op: 'setRecipe', slug: ARROZ, scale: 1, keys: allKeys(ARROZ) });
		let list = apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: allKeys(SOPA) });
		expect(allKeys(SOPA).length).toBeGreaterThan(5);
		expect(item(list, CEBOLA)?.quantity).toBe(2);
		expect(item(list, CEBOLA)?.sources.map((s) => s.label)).toEqual(['Arroz de tomate com ovo', 'Sopa de legumes']);
		expect(item(list, SAL)?.quantity).toBeNull();

		list = apply({ op: 'removeRecipe', path: 'Arroz de tomate com ovo.md' });
		expect(item(list, CEBOLA)?.quantity).toBe(1);
		expect(item(list, SAL)).toBeDefined();
		expect(list.recipes.map((r) => r.slug)).toEqual([SOPA]);
	});

	it('replaces a recipe on a second setRecipe, and removes it with no keys', () => {
		apply({ op: 'setRecipe', slug: ARROZ, scale: 1, keys: allKeys(ARROZ) });
		let list = apply({ op: 'setRecipe', slug: ARROZ, scale: 1, keys: [CEBOLA] });
		expect(list.items.map((i) => i.key)).toEqual([CEBOLA]);
		expect(item(list, CEBOLA)?.quantity).toBe(1);
		list = apply({ op: 'setRecipe', slug: ARROZ, scale: 1, keys: [] });
		expect(list.items).toEqual([]);
		expect(list.recipes).toEqual([]);
	});

	it('refuses an unknown recipe', () => {
		expect(() => app.grocery.apply({ op: 'setRecipe', slug: 'nope', scale: 1, keys: [] }, null)).toThrow(ListOpError);
	});
});

describe('GroceryStore: the kept list (#170)', () => {
	it('answers the same frozen list until something changes', () => {
		apply({ op: 'setRecipe', slug: ARROZ, scale: 1, keys: allKeys(ARROZ) });
		const first = app.grocery.list();
		expect(app.grocery.list()).toBe(first);
		expect(Object.isFrozen(first)).toBe(true);

		const after = apply({ op: 'check', key: CEBOLA, checked: true });
		expect(after).not.toBe(first);
		expect(item(after, CEBOLA)?.checked).toBe(true);
		expect(item(first, CEBOLA)?.checked).toBe(false);
	});

	it('builds the list again when the Pantry feature changes', () => {
		const before = app.grocery.list();
		app.features.set('pantry', false);
		expect(app.grocery.list()).not.toBe(before);
	});

	it('gives the recipe page the same entry as the list, from the recipe rows only', () => {
		const path = app.index.bySlug(ARROZ)!.path;
		expect(app.grocery.recipeOnList(path)).toBeNull();
		apply({ op: 'setRecipe', slug: ARROZ, scale: 2, keys: allKeys(ARROZ) });
		apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: allKeys(SOPA) });
		const entry = app.grocery.list().recipes.find((r) => r.path === path);
		expect(entry).toBeDefined();
		expect(app.grocery.recipeOnList(path)).toEqual(entry);
	});

	it('shows the new dates of a planned meal on the list after a move', () => {
		const mealTypeId = app.plan.mealTypes()[0]!.id;
		const { entryId } = app.plan.apply({ op: 'addEntry', date: '2026-11-09', mealTypeId, slug: ARROZ, label: null, scale: 1 }, null);
		app.plan.apply({ op: 'addToList', from: '2026-11-09', to: '2026-11-09' }, null);
		expect(app.grocery.list().plan).toEqual({ meals: 1, from: '2026-11-09', to: '2026-11-09' });
		app.plan.apply({ op: 'moveEntry', id: entryId!, date: '2026-11-11', mealTypeId }, null);
		expect(app.grocery.list().plan).toEqual({ meals: 1, from: '2026-11-11', to: '2026-11-11' });
	});
});

describe('GroceryStore: manual items and checks', () => {
	it('parses a manual item with the locale and merges it with a recipe line', () => {
		apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: allKeys(SOPA) });
		const list = apply({ op: 'add', text: '2 cebola' });
		expect(item(list, CEBOLA)?.quantity).toBe(3);
		expect(item(list, CEBOLA)?.sources.map((s) => s.kind)).toEqual(['recipe', 'manual']);
		// The ported parser keys a plural apart ("cebolas" is not "cebola"), as
		// in the plugin. Recorded here so a parser change shows up.
		expect(item(apply({ op: 'add', text: '2 cebolas' }), CEBOLA)?.quantity).toBe(3);
		const manual = apply({ op: 'add', text: '1 kg de batatas' }).items.find((i) => i.unit === 'kg');
		expect(manual).toMatchObject({ quantity: 1, unit: 'kg', category: 'Frutas e legumes' });
		expect(manual?.sources).toEqual([{ kind: 'manual', label: '', quantity: 1 }]);
	});

	it('refuses a manual item with no name', () => {
		expect(() => app.grocery.apply({ op: 'add', text: '2 kg' }, null)).toThrow(/item name/);
	});

	it('checks idempotently, records who, and broadcasts only real changes', () => {
		apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: allKeys(SOPA) });
		const seen: number[] = [];
		const off = app.grocery.subscribe((r) => seen.push(r));
		let list = apply({ op: 'check', key: CEBOLA, checked: true }, 'ana');
		list = apply({ op: 'check', key: CEBOLA, checked: true }, 'ana');
		expect(item(list, CEBOLA)).toMatchObject({ checked: true, checkedBy: 'ana' });
		expect(seen).toHaveLength(1);
		list = apply({ op: 'check', key: CEBOLA, checked: false });
		expect(item(list, CEBOLA)).toMatchObject({ checked: false, checkedBy: null });
		expect(seen).toHaveLength(2);
		off();
	});

	it('ignores a check on a key that is not on the list (removed on another device)', () => {
		const seen: number[] = [];
		const off = app.grocery.subscribe((r) => seen.push(r));
		expect(() => app.grocery.apply({ op: 'check', key: 'x', checked: true }, null)).not.toThrow();
		expect(app.grocery.list().items).toEqual([]);
		expect(seen).toEqual([]);
		off();
	});

	it('unchecks an item when more of it is added', () => {
		apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: allKeys(SOPA) });
		apply({ op: 'check', key: CEBOLA, checked: true });
		expect(item(apply({ op: 'setRecipe', slug: ARROZ, scale: 1, keys: allKeys(ARROZ) }), CEBOLA)?.checked).toBe(false);
		apply({ op: 'check', key: CEBOLA, checked: true });
		// Saving the same recipe again does not undo the check.
		expect(item(apply({ op: 'setRecipe', slug: ARROZ, scale: 1, keys: allKeys(ARROZ) }), CEBOLA)?.checked).toBe(true);
		expect(item(apply({ op: 'add', text: 'cebola' }), CEBOLA)?.checked).toBe(false);
	});

	it('removes checked items, and a removed key comes back unchecked', () => {
		apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: allKeys(SOPA) });
		apply({ op: 'check', key: CEBOLA, checked: true });
		let list = apply({ op: 'removeChecked' });
		expect(item(list, CEBOLA)).toBeUndefined();
		expect(list.items.length).toBe(allKeys(SOPA).length - 1);
		list = apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: allKeys(SOPA) });
		expect(item(list, CEBOLA)?.checked).toBe(false);
	});

	it('removes only the named keys that are checked', () => {
		apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: allKeys(SOPA) });
		const [other] = allKeys(SOPA).filter((k) => k !== CEBOLA);
		apply({ op: 'check', key: CEBOLA, checked: true });
		apply({ op: 'check', key: other!, checked: true });
		const list = apply({ op: 'removeChecked', keys: [CEBOLA, 'not-checked-or-there'] });
		expect(item(list, CEBOLA)).toBeUndefined();
		expect(item(list, other!)?.checked).toBe(true);
		expect(list.items.length).toBe(allKeys(SOPA).length - 1);
	});

	it('checks all, unchecks all, removes an item and clears', () => {
		apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: allKeys(SOPA) });
		expect(apply({ op: 'checkAll', checked: true }).items.every((i) => i.checked)).toBe(true);
		expect(apply({ op: 'checkAll', checked: false }).items.some((i) => i.checked)).toBe(false);
		expect(item(apply({ op: 'remove', key: CEBOLA }), CEBOLA)).toBeUndefined();
		expect(apply({ op: 'clear' }).items).toEqual([]);
	});
});

describe('GroceryStore: densities (#130)', () => {
	function storeWith(overrides: { key: string; unit: string; grams: number }[]): GroceryStore {
		return new GroceryStore(openDatabase(':memory:'), app.settings, app.index, undefined, undefined, () => overrides);
	}

	it('gives an item with a known food its density, by item key, and none for an unknown one', () => {
		const store = storeWith([]);
		for (const text of ['2 chávenas farinha', 'batatas']) store.apply({ op: 'add', text }, null);
		const list = store.list();
		const flour = list.items.find((i) => i.name === 'farinha')!;
		const potatoes = list.items.find((i) => i.name === 'batatas')!;
		expect(list.densities[flour.key]).toEqual({ gPerMl: expect.closeTo(125 / 236.588, 5), weighed: true });
		expect(list.densities[potatoes.key]).toBeUndefined();
		expect(Object.keys(list.densities)).toEqual([flour.key]);
	});

	it('lets a household ml weight override the built-in density, read when the list is', () => {
		const overrides: { key: string; unit: string; grams: number }[] = [];
		const store = new GroceryStore(openDatabase(':memory:'), app.settings, app.index, undefined, undefined, () => overrides);
		store.apply({ op: 'add', text: '2 chávenas farinha' }, null);
		store.apply({ op: 'add', text: '1 chávena pimenta' }, null);
		overrides.push({ key: 'farinha', unit: 'ml', grams: 0.5 }, { key: 'pimenta', unit: 'ml', grams: 0.4 });
		const list = store.list();
		const flour = list.items.find((i) => i.name === 'farinha')!;
		const pepper = list.items.find((i) => i.name === 'pimenta')!;
		expect(list.densities[flour.key]).toEqual({ gPerMl: 0.5, weighed: true });
		expect(list.densities[pepper.key]).toEqual({ gPerMl: 0.4, weighed: false });
	});

	it('has no densities by default for an empty list', () => {
		expect(storeWith([]).list().densities).toEqual({});
	});
});

describe('the database file', () => {
	let dir: string;
	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), 'dishdown-db-'));
	});
	afterEach(async () => {
		await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
	});

	it('keeps the list across a restart', async () => {
		const env = { DISHDOWN_DATA_DIR: EXAMPLES_DATA_DIR, DISHDOWN_LOCALE: 'pt-PT' };
		const file = join(dir, 'dishdown.db');
		const first = await startApp({ env, watch: false, log: capturingLogger(), database: file });
		first.grocery.apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: [CEBOLA] }, null);
		first.grocery.apply({ op: 'check', key: CEBOLA, checked: true }, 'ana');
		first.close();
		const second = await startApp({ env, watch: false, log: capturingLogger(), database: file });
		expect(second.grocery.list().items).toEqual([expect.objectContaining({ key: CEBOLA, checked: true, checkedBy: 'ana' })]);
		second.close();
	});

	it('sets the schema version and refuses a newer one', () => {
		const db = openDatabase(join(dir, 'a.db'));
		expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
		db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
		expect(() => migrate(db)).toThrow(/newer than this Dishdown/);
		db.close();
		const raw = new DatabaseSync(':memory:');
		migrate(raw);
		migrate(raw); // a second run does nothing
		raw.close();
	});
});

describe('GroceryStore: one item in any unit of its mass or volume (#130)', () => {
	const ARROZ_G = ingredientKey('arroz', 'g');

	it('merges a manual kilogram and grams into one item, in kilograms', () => {
		apply({ op: 'add', text: '1 kg arroz' });
		const list = apply({ op: 'add', text: '200 g arroz' });
		expect(list.items.filter((i) => i.key === ARROZ_G)).toEqual([expect.objectContaining({ quantity: 1.2, unit: 'kg' })]);
	});

	it('accepts a key written before (an old page or a queued op)', () => {
		apply({ op: 'add', text: '1 kg arroz' });
		expect(item(apply({ op: 'check', key: 'arroz|kg', checked: true }), ARROZ_G)?.checked).toBe(true);
		expect(item(apply({ op: 'remove', key: 'arroz|kg' }), ARROZ_G)).toBeUndefined();
	});

	it('migration 13 re-keys stored rows, and resets the check-offs of a changed key once', () => {
		const db = new DatabaseSync(':memory:');
		migrate(db, 12);
		const add = db.prepare("INSERT INTO grocery_contribution (source_kind, key, name, unit, quantity, created_at) VALUES ('manual', ?, ?, ?, ?, 'x')");
		add.run('arroz|kg', 'arroz', 'kg', 1);
		add.run('arroz|g', 'arroz', 'g', 200);
		add.run('leite|chávena', 'leite', 'chávena', 1);
		add.run('leite|fl oz', 'leite', 'fl oz', 2);
		add.run('azeite|c. sopa', 'azeite', 'c. sopa', 2);
		add.run('ovos|', 'ovos', '', 6);
		for (const key of ['arroz|kg', 'azeite|c. sopa', 'ovos|']) db.prepare("INSERT INTO grocery_check (key, checked_at) VALUES (?, 'x')").run(key);
		db.prepare("INSERT INTO grocery_buy_anyway (key, set_at) VALUES ('leite|chávena', 'x')").run();
		db.prepare("INSERT INTO grocery_shop (key, shop, set_at) VALUES ('leite|chávena', 'Mercado', 'x')").run();
		migrate(db);
		expect((db.prepare('SELECT key FROM grocery_contribution ORDER BY id').all() as { key: string }[]).map((r) => r.key)).toEqual([
			'arroz|g',
			'arroz|g',
			'leite|ml',
			'leite|ml',
			'azeite|c. sopa',
			'ovos|'
		]);
		expect((db.prepare('SELECT key FROM grocery_check ORDER BY key').all() as { key: string }[]).map((r) => r.key)).toEqual(['azeite|c. sopa', 'ovos|']);
		expect(db.prepare('SELECT key FROM grocery_buy_anyway').all()).toEqual([]);
		expect(db.prepare('SELECT key FROM grocery_shop').all()).toEqual([]);
		db.close();
	});
});

describe('parseListOp', () => {
	it('accepts valid operations and normalises them', () => {
		expect(parseListOp({ op: 'add', text: '  2 ovos ' })).toEqual({ op: 'add', text: '2 ovos' });
		expect(parseListOp({ op: 'setRecipe', slug: 'a', scale: 1.5, keys: ['k', 'k'] })).toEqual({
			op: 'setRecipe',
			slug: 'a',
			scale: 1.5,
			keys: ['k']
		});
	});

	it('rejects malformed input with a message', () => {
		expect(parseListOp(null)).toMatch(/JSON object/);
		expect(parseListOp({ op: 'check', key: 'k' })).toMatch(/checked/);
		expect(parseListOp({ op: 'check', key: 'k', checked: 'yes' })).toMatch(/checked/);
		expect(parseListOp({ op: 'add', text: '   ' })).toMatch(/text/);
		expect(parseListOp({ op: 'setRecipe', slug: 'a', scale: 0, keys: [] })).toMatch(/scale/);
		expect(parseListOp({ op: 'setRecipe', slug: 'a', scale: 1, keys: [1] })).toMatch(/keys/);
		expect(parseListOp({ op: 'toggle' })).toMatch(/Unknown/);
	});

	it('reads the pantry ops (#33)', () => {
		expect(parseListOp({ op: 'buyAnyway', key: 'sal|', on: true })).toEqual({ op: 'buyAnyway', key: 'sal|', on: true });
		expect(parseListOp({ op: 'buyAnyway', key: 'sal|' })).toMatch(/on/);
		expect(parseListOp({ op: 'pantryAdd', key: 'sal|' })).toEqual({ op: 'pantryAdd', key: 'sal|' });
		expect(parseListOp({ op: 'pantryAdd' })).toMatch(/key/);
		expect(parseListOp({ op: 'pantryAddChecked' })).toEqual({ op: 'pantryAddChecked' });
		expect(parseListOp({ op: 'removeChecked', keys: ['b|', 'a|', 'a|'] })).toEqual({ op: 'removeChecked', keys: ['b|', 'a|'] });
		expect(parseListOp({ op: 'removeChecked', keys: 'a|' })).toMatch(/keys/);
		expect(parseListOp({ op: 'pantryRemove', key: 'sal|' })).toEqual({ op: 'pantryRemove', key: 'sal|' });
		expect(parseListOp({ op: 'pantryRemove', key: 'sal|', line: { index: 3, text: '- Sal' } })).toEqual({
			op: 'pantryRemove',
			key: 'sal|',
			line: { index: 3, text: '- Sal' }
		});
		expect(parseListOp({ op: 'pantryRemove', key: 'sal|', line: { index: -1, text: '- Sal' } })).toMatch(/line/);
		expect(parseListOp({ op: 'pantryRemove', key: 'sal|', line: { index: 1, text: 5 } })).toMatch(/line/);
	});
});

describe('changeStream (SSE)', () => {
	it('sends hello, a change per write, and keepalives, and unsubscribes on abort', async () => {
		const controller = new AbortController();
		// The PlanStore subscribes for good at startup; the SSE stream adds one.
		const base = app.grocery.subscriberCount;
		const res = changeStream(app.grocery, controller.signal, 20);
		expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/);
		const reader = res.body!.getReader();
		const decoder = new TextDecoder();
		let text = '';
		const readUntil = async (pattern: RegExp) => {
			while (!pattern.test(text)) {
				const { value, done } = await reader.read();
				if (done) break;
				text += decoder.decode(value);
			}
		};
		await readUntil(/event: hello/);
		expect(app.grocery.subscriberCount).toBe(base + 1);
		const start = app.grocery.revision;
		expect(start).toBeGreaterThan(1_000_000_000_000); // starts at the clock, not 0
		app.grocery.apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: [CEBOLA] }, null);
		await readUntil(new RegExp(`event: change\\ndata: \\{"revision":${start + 1}\\}`));
		await readUntil(/: keepalive/);
		controller.abort();
		expect(app.grocery.subscriberCount).toBe(base);
	});
});

describe('GroceryStore: request ids', () => {
	const ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

	it('applies an add once when its request is sent again', () => {
		apply({ op: 'add', text: '2 cebola', requestId: ID });
		const again = apply({ op: 'add', text: '2 cebola', requestId: ID });
		expect(item(again, CEBOLA)?.quantity).toBe(2);
	});

	it('applies two adds with different ids, and adds without an id, every time', () => {
		apply({ op: 'add', text: '1 cebola', requestId: ID });
		apply({ op: 'add', text: '1 cebola', requestId: `${ID}x` });
		apply({ op: 'add', text: '1 cebola' });
		expect(item(apply({ op: 'add', text: '1 cebola' }), CEBOLA)?.quantity).toBe(4);
	});

	it('forgets the id of a refused add, so it can be sent again', () => {
		expect(() => app.grocery.apply({ op: 'add', text: '2 kg', requestId: ID }, null)).toThrow(/item name/);
		expect(item(apply({ op: 'add', text: '2 cebola', requestId: ID }), CEBOLA)?.quantity).toBe(2);
	});

	it('parses and checks the request id', () => {
		expect(parseListOp({ op: 'add', text: 'ovos', requestId: ID })).toEqual({ op: 'add', text: 'ovos', requestId: ID });
		expect(parseListOp({ op: 'add', text: 'ovos', requestId: 'short' })).toMatch(/requestId/);
		expect(parseListOp({ op: 'add', text: 'ovos', requestId: 12 })).toMatch(/requestId/);
	});
});

describe('GroceryStore: frequent items (#35)', () => {
	const ID = 'f1e2d3c4b5a60718293a4b5c6d7e8f90';

	it('counts typed names, not amounts, most often first', () => {
		apply({ op: 'add', text: 'leite' });
		apply({ op: 'add', text: '2 kg batatas' });
		apply({ op: 'add', text: 'batatas' });
		apply({ op: 'add', text: '500 g Batatas' });
		expect(app.grocery.frequentItems()).toEqual(['batatas', 'leite']);
	});

	it('puts the most recent first when the counts are equal', () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			vi.setSystemTime(new Date('2026-11-29T10:00:00Z'));
			apply({ op: 'add', text: 'pão' });
			apply({ op: 'add', text: 'leite' });
			vi.setSystemTime(new Date('2026-11-29T10:05:00Z'));
			apply({ op: 'add', text: 'pão' });
			vi.setSystemTime(new Date('2026-11-29T10:06:00Z'));
			apply({ op: 'add', text: 'leite' });
		} finally {
			vi.useRealTimers();
		}
		expect(app.grocery.frequentItems()).toEqual(['leite', 'pão']);
		apply({ op: 'add', text: 'pão' });
		expect(app.grocery.frequentItems(1)).toEqual(['pão']);
	});

	it('counts a retried add once, and not recipe lines or refused adds', () => {
		apply({ op: 'add', text: 'leite', requestId: ID });
		apply({ op: 'add', text: 'leite', requestId: ID });
		apply({ op: 'add', text: 'ovos' });
		apply({ op: 'add', text: 'ovos' });
		apply({ op: 'setRecipe', slug: ARROZ, scale: 1, keys: allKeys(ARROZ) });
		expect(() => app.grocery.apply({ op: 'add', text: '2 kg' }, null)).toThrow(/item name/);
		expect(app.grocery.frequentItems()).toEqual(['ovos', 'leite']);
	});

	it('keeps the history after the list is cleared', () => {
		apply({ op: 'add', text: 'leite' });
		apply({ op: 'clear' });
		expect(app.grocery.list().items).toEqual([]);
		expect(app.grocery.frequentItems()).toEqual(['leite']);
	});
});

describe('GroceryStore: recipe references (#36)', () => {
	const GEMAS = ingredientKey('gemas', '');
	const MANTEIGA = ingredientKey('manteiga', 'g');
	const OVOS = ingredientKey('ovos', '');
	const MOLHO = ['- *3* gemas', '- *100 g* de manteiga'];
	let ctx: Awaited<ReturnType<typeof startNotesApp>>;

	afterEach(() => ctx.cleanup());

	const listOf = () => ctx.app.grocery.list();
	const qty = (key: string) => listOf().items.find((i) => i.key === key)?.quantity;
	const keysOf = () => listOf().items.map((i) => i.key);
	const add = (slug: string, scale: number) => {
		ctx.app.grocery.apply({ op: 'setRecipe', slug, scale, keys: [GEMAS, MANTEIGA, OVOS, ingredientKey('molho holandês', '')] }, null);
		return listOf();
	};

	it('stores the linked recipe scaled by the parent scale times the batches, merged with the parent line', async () => {
		ctx = await startNotesApp({
			'Molho holandês.md': note(MOLHO),
			'Prato.md': note(['- *½* [[Molho holandês]]', '- *2* gemas', '- *4* ovos'])
		});
		add('prato', 2);
		// 2 x 1/2 = one batch of the sauce, plus the parent's own 2 x 2 yolks.
		expect(qty(GEMAS)).toBe(7);
		expect(qty(MANTEIGA)).toBe(100);
		expect(qty(OVOS)).toBe(8);
		expect(keysOf()).not.toContain(ingredientKey('molho holandês', ''));
	});

	it('removes the expanded rows with the parent', async () => {
		ctx = await startNotesApp({
			'Molho holandês.md': note(MOLHO),
			'Prato.md': note(['- [[Molho holandês]]', '- *4* ovos'])
		});
		add('prato', 1);
		expect(keysOf()).toEqual(expect.arrayContaining([GEMAS, MANTEIGA, OVOS]));
		ctx.app.grocery.apply({ op: 'removeRecipe', path: 'Prato.md' }, null);
		expect(listOf().items).toEqual([]);
	});

	it('keeps a reference to a missing note as one row', async () => {
		ctx = await startNotesApp({ 'Prato.md': note(['- *½* [[Molho holandês]]', '- *4* ovos']) });
		const list = add('prato', 1);
		expect(list.items.map((i) => i.key).sort()).toEqual([OVOS, ingredientKey('molho holandês', '')].sort());
		expect(qty(ingredientKey('molho holandês', ''))).toBe(0.5);
	});

	it('keeps a line with a unit as one row', async () => {
		ctx = await startNotesApp({
			'Molho holandês.md': note(MOLHO),
			'Prato.md': note(['- *150 g* [[Molho holandês]]'])
		});
		const keys = [ingredientKey('molho holandês', 'g')];
		ctx.app.grocery.apply({ op: 'setRecipe', slug: 'prato', scale: 1, keys }, null);
		expect(keysOf()).toEqual(keys);
		expect(qty(keys[0]!)).toBe(150);
	});

	it('expands in a CRLF parent', async () => {
		ctx = await startNotesApp({
			'Molho holandês.md': note(MOLHO),
			'Prato.md': note(['- *½* [[Molho holandês]]', '- *4* ovos'], '\r\n')
		});
		expect(ctx.app.index.bySlug('prato')!.hash).toBe(createHash('sha256').update(note(['- *½* [[Molho holandês]]', '- *4* ovos'], '\r\n'), 'utf8').digest('hex'));
		add('prato', 2);
		expect(qty(GEMAS)).toBe(3);
		expect(qty(OVOS)).toBe(8);
	});

	it('keeps only the selected keys of the expansion', async () => {
		ctx = await startNotesApp({
			'Molho holandês.md': note(MOLHO),
			'Prato.md': note(['- [[Molho holandês]]'])
		});
		ctx.app.grocery.apply({ op: 'setRecipe', slug: 'prato', scale: 1, keys: [MANTEIGA] }, null);
		expect(keysOf()).toEqual([MANTEIGA]);
	});
});

describe('GroceryStore: the pantry (#33)', () => {
	const PANTRY = '# Despensa\n\n- Azeite\n- *200 g* arroz\n';
	const ARROZ_KG = ingredientKey('arroz', 'kg');
	const AZEITE = ingredientKey('azeite', 'c. sopa');
	const BATATAS = ingredientKey('batatas', '');

	function storeWith(text: string) {
		const options = ingredientParserOptions(app.settings);
		const pantry = { lines: () => parsePantry(text, options) };
		return new GroceryStore(openDatabase(':memory:'), app.settings, app.index, undefined, pantry);
	}

	function fill(store: GroceryStore): void {
		for (const text of ['1 kg arroz', '2 c. sopa azeite', 'batatas']) store.apply({ op: 'add', text }, null);
	}

	it('marks a covered, a partly covered (kg against g) and an untouched item', () => {
		const store = storeWith(PANTRY);
		fill(store);
		const items = store.list().items;
		const byKey = (key: string) => items.find((i) => i.key === key);
		expect(byKey(AZEITE)?.pantry).toEqual({ state: 'covered', toBuy: null, unitWarning: false, buyAnyway: false, lines: [2] });
		expect(byKey(ARROZ_KG)?.pantry).toEqual({ state: 'partial', toBuy: 0.8, unitWarning: false, buyAnyway: false, lines: [3] });
		expect(byKey(BATATAS)).toBeDefined();
		expect(byKey(BATATAS)!.pantry).toBeUndefined();
	});

	it('does not apply the pantry while the Pantry feature is off (#124)', () => {
		const options = ingredientParserOptions(app.settings);
		const pantry = { lines: () => parsePantry(PANTRY, options) };
		let on = false;
		const store = new GroceryStore(openDatabase(':memory:'), app.settings, app.index, undefined, pantry, undefined, undefined, () => on);
		fill(store);
		expect(store.list().items.every((i) => i.pantry === undefined)).toBe(true);
		expect(store.list().items.find((i) => i.key === AZEITE)).toBeDefined();
		on = true;
		expect(store.list().items.find((i) => i.key === AZEITE)?.pantry?.state).toBe('covered');
	});

	it('lists without a pantry as before', () => {
		const store = new GroceryStore(openDatabase(':memory:'), app.settings, app.index);
		fill(store);
		expect(store.list().items.every((i) => i.pantry === undefined)).toBe(true);
	});

	it('sets and clears buy anyway, and notifies only on a change', () => {
		const store = storeWith(PANTRY);
		fill(store);
		const notified = vi.fn();
		store.subscribe(notified);
		store.apply({ op: 'buyAnyway', key: AZEITE, on: true }, 'ana');
		expect(store.list().items.find((i) => i.key === AZEITE)?.pantry?.buyAnyway).toBe(true);
		store.apply({ op: 'buyAnyway', key: AZEITE, on: true }, 'ana');
		expect(notified).toHaveBeenCalledTimes(1);
		store.apply({ op: 'buyAnyway', key: AZEITE, on: false }, 'ana');
		expect(store.list().items.find((i) => i.key === AZEITE)?.pantry?.buyAnyway).toBe(false);
		expect(notified).toHaveBeenCalledTimes(2);
	});

	it('drops buy anyway when the key leaves the list', () => {
		const store = storeWith(PANTRY);
		fill(store);
		store.apply({ op: 'buyAnyway', key: AZEITE, on: true }, null);
		store.apply({ op: 'remove', key: AZEITE }, null);
		store.apply({ op: 'add', text: '2 c. sopa azeite' }, null);
		expect(store.list().items.find((i) => i.key === AZEITE)?.pantry?.buyAnyway).toBe(false);
	});

	it('ignores buy anyway for a key that is not on the list', () => {
		const store = storeWith(PANTRY);
		store.apply({ op: 'buyAnyway', key: AZEITE, on: true }, null);
		store.apply({ op: 'add', text: '2 c. sopa azeite' }, null);
		expect(store.list().items[0]?.pantry?.buyAnyway).toBe(false);
	});
});

describe('GroceryStore: recipe slugs (#71)', () => {
	let ctx: Awaited<ReturnType<typeof startNotesApp>>;

	afterEach(() => ctx.cleanup());

	it('maps the path of a recipe-page source and of a plan source to its slug', async () => {
		ctx = await startNotesApp({
			'Prato.md': note(['- *4* ovos']),
			'Sopa.md': note(['- *2* cebolas'])
		});
		const [almoco] = ctx.app.plan.mealTypes();
		ctx.app.grocery.apply({ op: 'setRecipe', slug: 'prato', scale: 1, keys: [ingredientKey('ovos', '')] }, null);
		ctx.app.plan.apply({ op: 'addEntry', date: '2026-11-09', mealTypeId: almoco!.id, slug: 'sopa', label: null, scale: 1 }, null);
		ctx.app.plan.apply({ op: 'addToList', from: '2026-11-09', to: '2026-11-09' }, null);
		expect(ctx.app.grocery.list().recipeSlugs).toEqual({ 'Prato.md': 'prato', 'Sopa.md': 'sopa' });
	});

	it('has no entry for a note that is gone, and none for a manual item', async () => {
		ctx = await startNotesApp({ 'Prato.md': note(['- *4* ovos']) });
		ctx.app.grocery.apply({ op: 'setRecipe', slug: 'prato', scale: 1, keys: [ingredientKey('ovos', '')] }, null);
		ctx.app.grocery.apply({ op: 'add', text: 'pão' }, null);
		await rm(join(ctx.dir, 'recipes', 'Prato.md'));
		await ctx.app.index.sync();
		const list = ctx.app.grocery.list();
		expect(list.recipeSlugs).toEqual({});
		expect(list.items.some((i) => i.sources.some((s) => s.path === 'Prato.md'))).toBe(true);
	});
});
