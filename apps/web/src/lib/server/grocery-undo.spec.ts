import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ingredientKey } from '@dishdown/core';
import { parseListOp, type GroceryOp } from '#lib/grocery-types.ts';
import { startApp, type AppState } from './app-state.ts';
import { ListOpError } from './grocery-store.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from './test-helpers.ts';

let app: AppState;
let clock: Date;

async function start(): Promise<AppState> {
	return startApp({
		env: { DISHDOWN_DATA_DIR: EXAMPLES_DATA_DIR, DISHDOWN_LOCALE: 'pt-PT' },
		watch: false,
		log: capturingLogger(),
		database: ':memory:',
		now: () => clock
	});
}

beforeEach(async () => {
	clock = new Date('2026-11-16T12:00:00.000Z');
	app = await start();
});

afterEach(() => app.close());

const ARROZ = 'arroz-de-tomate-com-ovo';
const SOPA = 'sopa-de-legumes';
const CEBOLA = ingredientKey('cebola', '');
const BATATAS = ingredientKey('batatas', 'kg');

function allKeys(slug: string): string[] {
	const r = app.index.bySlug(slug)!;
	return r.ingredientGroups.flatMap((g) => g.lines.flatMap((l) => (l.parsed ? [ingredientKey(l.parsed.name, l.parsed.unit)] : [])));
}

function apply(op: GroceryOp, user: string | null = null): void {
	app.grocery.apply(op, user);
}

/** The list as the page sees it. */
function view(): string {
	const list = app.grocery.list();
	return JSON.stringify({ items: list.items, recipes: list.recipes, plan: list.plan });
}

/** Every stored column of the rows, without the row id. */
function rawRows(): Record<string, unknown>[] {
	const db = (app.grocery as unknown as { db: DatabaseSync }).db;
	return db
		.prepare(
			`SELECT source_kind, recipe_path, recipe_title, key, name, unit, quantity, scale, plan_entry_id,
			        category_override, created_at, created_by
			 FROM grocery_contribution ORDER BY id`
		)
		.all() as Record<string, unknown>[];
}

function checks(): unknown[] {
	return app.grocery.list().items.map((i) => [i.key, i.checked, i.checkedBy]);
}

function undoOf(op: GroceryOp): string {
	const id = app.grocery.apply(op, null);
	expect(id).toMatch(/^[A-Za-z0-9_-]{8,32}$/);
	return id!;
}

function seed(): void {
	apply({ op: 'setRecipe', slug: ARROZ, scale: 2, keys: allKeys(ARROZ) }, 'ana');
	apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: allKeys(SOPA) }, 'bruno');
	apply({ op: 'add', text: '2 kg batatas' }, 'ana');
	apply({ op: 'add', text: '1 cebola' }, 'bruno');
	apply({ op: 'check', key: BATATAS, checked: true }, 'bruno');
	apply({ op: 'check', key: CEBOLA, checked: true }, 'ana');
}

describe('GroceryStore: undo', () => {
	it.each<[string, () => GroceryOp]>([
		['remove', () => ({ op: 'remove', key: BATATAS })],
		['removeChecked', () => ({ op: 'removeChecked' })],
		['clear', () => ({ op: 'clear' })],
		['removeRecipe', () => ({ op: 'removeRecipe', path: app.index.bySlug(ARROZ)!.path })]
	])('restores every column of the rows and the check states after %s', (_name, makeOp) => {
		seed();
		const before = { view: view(), rows: rawRows(), checks: checks() };
		expect(before.rows.some((r) => r['created_by'] === 'bruno')).toBe(true);
		const id = undoOf(makeOp());
		expect(view()).not.toBe(before.view);
		app.grocery.apply({ op: 'undo', id }, 'carla');
		expect(view()).toBe(before.view);
		expect(rawRows()).toEqual(before.rows);
		expect(checks()).toEqual(before.checks);
	});

	it('restores the rows of the planned meals', () => {
		const [almoco] = app.plan.mealTypes();
		app.plan.apply({ op: 'addEntry', date: '2026-11-09', mealTypeId: almoco!.id, slug: SOPA, label: null, scale: 1 }, null);
		app.plan.apply({ op: 'addToList', from: '2026-11-09', to: '2026-11-09' }, null);
		const before = { view: view(), rows: rawRows() };
		expect(app.grocery.list().plan.meals).toBe(1);
		const id = undoOf({ op: 'removePlan' });
		expect(app.grocery.list().plan.meals).toBe(0);
		app.grocery.apply({ op: 'undo', id }, null);
		expect(view()).toBe(before.view);
		expect(rawRows()).toEqual(before.rows);
	});

	it('does not restore the rows of a planned meal that was removed meanwhile', () => {
		const [almoco] = app.plan.mealTypes();
		app.plan.apply({ op: 'addEntry', date: '2026-11-09', mealTypeId: almoco!.id, slug: SOPA, label: null, scale: 1 }, null);
		app.plan.apply({ op: 'addEntry', date: '2026-11-10', mealTypeId: almoco!.id, slug: ARROZ, label: null, scale: 1 }, null);
		app.plan.apply({ op: 'addToList', from: '2026-11-09', to: '2026-11-10' }, null);
		expect(app.grocery.list().plan.meals).toBe(2);
		const id = undoOf({ op: 'removePlan' });
		const first = app.plan.week('2026-11-09').days.flatMap((d) => d.entries)[0]!;
		app.plan.apply({ op: 'removeEntry', id: first.id }, null);
		app.grocery.apply({ op: 'undo', id }, null);
		expect(app.grocery.list().plan.meals).toBe(1);
	});

	it('does not double a recipe that was added again meanwhile (#195)', () => {
		apply({ op: 'setRecipe', slug: ARROZ, scale: 1, keys: allKeys(ARROZ) });
		const [first] = app.grocery.list().items;
		apply({ op: 'check', key: first!.key, checked: true });
		const id = undoOf({ op: 'removeRecipe', path: app.index.bySlug(ARROZ)!.path });
		apply({ op: 'setRecipe', slug: ARROZ, scale: 2, keys: allKeys(ARROZ) });
		const again = view();
		apply({ op: 'undo', id });
		// The second add stays as it is: its amounts, and nothing checked.
		expect(view()).toBe(again);
	});

	it('brings back only the lines that the second add left out (#195)', () => {
		apply({ op: 'setRecipe', slug: ARROZ, scale: 1, keys: allKeys(ARROZ) });
		const before = app.grocery.list().items;
		const id = undoOf({ op: 'removeRecipe', path: app.index.bySlug(ARROZ)!.path });
		apply({ op: 'setRecipe', slug: ARROZ, scale: 1, keys: [before[0]!.key] });
		apply({ op: 'undo', id });
		expect(app.grocery.list().items.map((i) => [i.key, i.quantity])).toEqual(before.map((i) => [i.key, i.quantity]));
	});

	it('does not double planned meals that were added again meanwhile, after removePlan or clear (#195)', () => {
		const [almoco] = app.plan.mealTypes();
		app.plan.apply({ op: 'addEntry', date: '2026-11-09', mealTypeId: almoco!.id, slug: SOPA, label: null, scale: 1 }, null);
		for (const op of ['removePlan', 'clear'] as const) {
			app.plan.apply({ op: 'addToList', from: '2026-11-09', to: '2026-11-09' }, null);
			const before = view();
			const id = undoOf({ op });
			app.plan.apply({ op: 'addToList', from: '2026-11-09', to: '2026-11-09' }, null);
			apply({ op: 'undo', id });
			expect(view()).toBe(before);
		}
	});

	it('refuses a second undo with the same id, and leaves the list as the first undo made it', () => {
		seed();
		const before = view();
		const id = undoOf({ op: 'clear' });
		app.grocery.apply({ op: 'undo', id }, null);
		let error: unknown;
		try {
			app.grocery.apply({ op: 'undo', id }, null);
		} catch (e) {
			error = e;
		}
		expect(error).toBeInstanceOf(ListOpError);
		expect(error).toMatchObject({ code: 'undoExpired', status: 410 });
		expect(view()).toBe(before);
	});

	it('refuses an unknown id', () => {
		expect(() => app.grocery.apply({ op: 'undo', id: 'AAAAAAAAAAAA' }, null)).toThrow(ListOpError);
	});

	it('answers no undo id when a removal deletes nothing, or for another op', () => {
		expect(app.grocery.apply({ op: 'clear' }, null)).toBeNull();
		expect(app.grocery.apply({ op: 'remove', key: 'nope' }, null)).toBeNull();
		expect(app.grocery.apply({ op: 'removeChecked' }, null)).toBeNull();
		expect(app.grocery.apply({ op: 'removePlan' }, null)).toBeNull();
		expect(app.grocery.apply({ op: 'removeRecipe', path: 'nope.md' }, null)).toBeNull();
		expect(app.grocery.apply({ op: 'add', text: '1 cebola' }, null)).toBeNull();
	});

	it('notifies the subscribers after an undo', () => {
		apply({ op: 'add', text: '1 cebola' });
		const id = undoOf({ op: 'clear' });
		const seen: number[] = [];
		app.grocery.subscribe((r) => seen.push(r));
		app.grocery.apply({ op: 'undo', id }, null);
		expect(seen).toHaveLength(1);
	});

	it('does not bring back the check of a key that other rows keep on the list', () => {
		apply({ op: 'add', text: '1 cebola' });
		apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: [CEBOLA] });
		apply({ op: 'check', key: CEBOLA, checked: true });
		const id = undoOf({ op: 'removeRecipe', path: app.index.bySlug(SOPA)!.path });
		apply({ op: 'check', key: CEBOLA, checked: false });
		app.grocery.apply({ op: 'undo', id }, null);
		expect(app.grocery.list().items.find((i) => i.key === CEBOLA)?.checked).toBe(false);
	});

	describe('"buy anyway" and the shop (#199)', () => {
		/** The stored choices, with who made them and when. */
		function choices(): unknown {
			const db = (app.grocery as unknown as { db: DatabaseSync }).db;
			return {
				buyAnyway: db.prepare('SELECT * FROM grocery_buy_anyway ORDER BY key').all(),
				shops: db.prepare('SELECT * FROM grocery_shop ORDER BY key').all()
			};
		}

		/** The household's shops come from the aisle file, so the row is written directly. */
		function moveToShop(key: string, shop: string): void {
			const db = (app.grocery as unknown as { db: DatabaseSync }).db;
			db.prepare("INSERT INTO grocery_shop (key, shop, set_at, set_by) VALUES (?, ?, 'x', 'ana')").run(key, shop);
		}

		const NONE = { buyAnyway: [], shops: [] };

		it.each<[string, GroceryOp]>([
			['remove', { op: 'remove', key: BATATAS }],
			['removeChecked', { op: 'removeChecked' }],
			['clear', { op: 'clear' }]
		])('come back after %s', (_name, op) => {
			apply({ op: 'add', text: '2 kg batatas' });
			apply({ op: 'check', key: BATATAS, checked: true });
			apply({ op: 'buyAnyway', key: BATATAS, on: true }, 'bruno');
			moveToShop(BATATAS, 'Mercado');
			const before = choices();
			const id = undoOf(op);
			expect(choices()).toEqual(NONE);
			apply({ op: 'undo', id }, 'carla');
			expect(choices()).toEqual(before);
		});

		it('stay as they are for an item that is on the list again', () => {
			apply({ op: 'add', text: '1 cebola' });
			apply({ op: 'buyAnyway', key: CEBOLA, on: true });
			moveToShop(CEBOLA, 'Mercado');
			const id = undoOf({ op: 'clear' });
			apply({ op: 'add', text: '1 cebola' });
			apply({ op: 'undo', id });
			expect(choices()).toEqual(NONE);
		});

		it('do not come back for a key that other rows kept on the list', () => {
			apply({ op: 'add', text: '1 cebola' });
			apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: [CEBOLA] });
			apply({ op: 'buyAnyway', key: CEBOLA, on: true });
			const id = undoOf({ op: 'removeRecipe', path: app.index.bySlug(SOPA)!.path });
			apply({ op: 'buyAnyway', key: CEBOLA, on: false });
			apply({ op: 'undo', id });
			expect(choices()).toEqual(NONE);
		});
	});

	it('accepts an undo before 30 s and refuses it after', () => {
		apply({ op: 'add', text: '1 cebola' });
		const fresh = undoOf({ op: 'clear' });
		clock = new Date(clock.getTime() + 29_000);
		app.grocery.apply({ op: 'undo', id: fresh }, null);
		expect(app.grocery.list().items).toHaveLength(1);

		const old = undoOf({ op: 'clear' });
		clock = new Date(clock.getTime() + 31_000);
		expect(() => app.grocery.apply({ op: 'undo', id: old }, null)).toThrow(/too late/);
		expect(app.grocery.list().items).toHaveLength(0);
	});

	it('keeps at most 50 undos: the oldest go first', () => {
		const ids: string[] = [];
		for (let i = 0; i < 52; i++) {
			apply({ op: 'add', text: `1 item${i}` });
			ids.push(undoOf({ op: 'clear' }));
		}
		expect(() => app.grocery.apply({ op: 'undo', id: ids[0]! }, null)).toThrow(ListOpError);
		expect(() => app.grocery.apply({ op: 'undo', id: ids[51]! }, null)).not.toThrow();
	});
});

describe('parseListOp: undo', () => {
	it('accepts an undo id and refuses a bad one', () => {
		expect(parseListOp({ op: 'undo', id: 'abc_DEF-123x' })).toEqual({ op: 'undo', id: 'abc_DEF-123x' });
		expect(parseListOp({ op: 'undo', id: 'short' })).toMatch(/id/);
		expect(parseListOp({ op: 'undo', id: 'has space here!' })).toMatch(/id/);
		expect(parseListOp({ op: 'undo', id: 12 })).toMatch(/id/);
		expect(parseListOp({ op: 'undo' })).toMatch(/id/);
	});
});
