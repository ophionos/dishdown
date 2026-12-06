import { cp, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ingredientKey } from '@dishdown/core';
import { parsePlanOp, type PlanData, type PlanOp } from '#lib/plan-types.ts';
import { startApp, type AppState } from './app-state.ts';
import { migrate, SCHEMA_VERSION } from './db.ts';
import { PlanOpError, RECIPE_FILE_MISSING } from './plan-store.ts';
import { capturingLogger, EXAMPLES_DATA_DIR, note, startNotesApp } from './test-helpers.ts';

let app: AppState;

const start = (database = ':memory:') =>
	startApp({
		env: { DISHDOWN_DATA_DIR: EXAMPLES_DATA_DIR, DISHDOWN_LOCALE: 'pt-PT' },
		watch: false,
		log: capturingLogger(),
		database
	});

beforeEach(async () => {
	app = await start();
});

afterEach(() => app.close());

const MON = '2026-11-09';
const TUE = '2026-11-10';
const WED = '2026-11-11';
const THU = '2026-11-12';
const SOPA = 'sopa-de-legumes'; // servings 6, CRLF on disk
const ARROZ = 'arroz-de-tomate-com-ovo';
const CEBOLA = ingredientKey('cebola', '');

function types() {
	const [almoco, jantar] = app.plan.mealTypes();
	return { almoco: almoco!.id, jantar: jantar!.id };
}

function apply(op: PlanOp, user: string | null = null): PlanData {
	app.plan.apply(op, user);
	return app.plan.week(MON);
}

function entries(week: PlanData) {
	return [...week.days.flatMap((d) => d.entries), ...week.queue];
}

function addDinner(date: string | null, slug = SOPA): number {
	const before = new Set(entries(app.plan.week(MON)).map((e) => e.id));
	const week = apply({ op: 'addEntry', date, mealTypeId: types().jantar, slug, label: null, scale: 1 });
	return entries(week).find((e) => !before.has(e.id))!.id;
}

function quantity(key: string): number | null | undefined {
	return app.grocery.list().items.find((i) => i.key === key)?.quantity;
}

describe('PlanStore: meal types', () => {
	it('creates the pt-PT defaults once, and not again after they are removed', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'dishdown-plan-'));
		try {
			app.close();
			app = await start(join(dir, 'p.db'));
			expect(app.plan.mealTypes().map((t) => t.name)).toEqual(['Almoço', 'Jantar']);
			for (const t of app.plan.mealTypes()) app.plan.apply({ op: 'removeMealType', id: t.id }, null);
			app.close();
			app = await start(join(dir, 'p.db'));
			expect(app.plan.mealTypes()).toEqual([]);
		} finally {
			app.close();
			await rm(dir, { recursive: true, force: true });
			app = await start();
		}
	});

	it('adds, renames and reorders types, and marks which take leftovers', () => {
		const { almoco, jantar } = types();
		expect(app.plan.mealTypes().map((t) => t.takesLeftovers)).toEqual([true, true]);
		apply({ op: 'addMealType', name: 'Lanche' });
		const lanche = app.plan.mealTypes()[2]!.id;
		apply({ op: 'moveMealType', id: lanche, offset: -1 });
		apply({ op: 'renameMealType', id: jantar, name: 'Ceia' });
		expect(app.plan.mealTypes().map((t) => t.name)).toEqual(['Almoço', 'Lanche', 'Ceia']);
		apply({ op: 'moveMealType', id: almoco, offset: -1 }); // already first: no change
		expect(app.plan.mealTypes()[0]!.id).toBe(almoco);
		apply({ op: 'setTakesLeftovers', id: lanche, takesLeftovers: false });
		expect(app.plan.mealTypes().map((t) => t.takesLeftovers)).toEqual([true, false, true]);
		apply({ op: 'setTakesLeftovers', id: lanche, takesLeftovers: true });
		expect(app.plan.mealTypes()[1]!.takesLeftovers).toBe(true);
		apply({ op: 'removeMealType', id: lanche });
		expect(() => app.plan.apply({ op: 'setTakesLeftovers', id: lanche, takesLeftovers: false }, null)).toThrow(/Unknown meal type/);
	});

	it('refuses to remove a type that meals use', () => {
		addDinner(MON);
		expect(() => app.plan.apply({ op: 'removeMealType', id: types().jantar }, null)).toThrow(/One meal uses this meal type/);
	});
});

describe('PlanStore: the week', () => {
	it('shows Monday to Sunday for any day of the week, with the queue', () => {
		addDinner(TUE);
		apply({ op: 'addEntry', date: null, mealTypeId: null, slug: null, label: 'Pizza fora', scale: 1 });
		const week = app.plan.week('2026-11-15');
		expect(week.from).toBe(MON);
		expect(week.to).toBe('2026-11-15');
		expect(week.days.map((d) => d.date)).toHaveLength(7);
		expect(week.days[1]!.entries.map((e) => e.recipe?.title)).toEqual(['Sopa de legumes']);
		expect(week.days[1]!.entries[0]!.recipe).toMatchObject({ slug: SOPA, servings: 6 });
		expect(week.queue.map((e) => e.label)).toEqual(['Pizza fora']);
		expect(app.plan.week('2026-11-16').days.every((d) => d.entries.length === 0)).toBe(true);
	});

	it('returns the id of the inserted entry for addEntry, and null otherwise (#125)', () => {
		const add = { op: 'addEntry', date: MON, mealTypeId: types().jantar, slug: SOPA, label: null, scale: 1, requestId: 'abcdefghijklmnop' } as const;
		const first = app.plan.apply(add, null);
		expect(first.skipped).toEqual([]);
		expect(first.entryId).toBe(entries(app.plan.week(MON)).find((e) => e.date === MON)!.id);
		// A replay of the same request id inserts nothing.
		expect(app.plan.apply(add, null).entryId).toBeNull();
		expect(entries(app.plan.week(MON))).toHaveLength(1);
		expect(app.plan.apply({ op: 'moveEntry', id: first.entryId!, date: TUE, mealTypeId: null }, null).entryId).toBeNull();
		expect(app.plan.apply({ op: 'removeEntry', id: first.entryId! }, null).entryId).toBeNull();
	});

	it('refuses an unknown recipe or meal type', () => {
		expect(() => app.plan.apply({ op: 'addEntry', date: MON, mealTypeId: null, slug: 'nope', label: null, scale: 1 }, null)).toThrow(
			PlanOpError
		);
		expect(() => app.plan.apply({ op: 'addEntry', date: MON, mealTypeId: 999, slug: SOPA, label: null, scale: 1 }, null)).toThrow(
			/Unknown meal type/
		);
	});

	it('sets, replaces and clears a window per meal type and day', () => {
		const { almoco, jantar } = types();
		apply({ op: 'setWindow', date: MON, mealTypeId: almoco, window: { kind: 'home', start: 810, end: 900 } });
		apply({ op: 'setWindow', date: MON, mealTypeId: jantar, window: { kind: 'away' } });
		let week = apply({ op: 'setWindow', date: MON, mealTypeId: almoco, window: { kind: 'home', start: 780, end: 900 } });
		expect(week.days[0]!.windows).toEqual(
			expect.arrayContaining([
				{ mealTypeId: almoco, window: { kind: 'home', start: 780, end: 900 } },
				{ mealTypeId: jantar, window: { kind: 'away' } }
			])
		);
		week = apply({ op: 'setWindow', date: MON, mealTypeId: jantar, window: null });
		expect(week.days[0]!.windows).toHaveLength(1);
	});
});

describe('PlanStore: default windows (#64)', () => {
	const LUNCH = { kind: 'home', start: 750, end: 840 } as const;
	const OWN = { kind: 'home', start: 720, end: 780 } as const;

	it('stores a default window on a meal type, and clears it', () => {
		const { almoco, jantar } = types();
		expect(app.plan.mealTypes().map((t) => t.defaultWindow)).toEqual([null, null]);
		const before = app.plan.week(MON).revision;
		apply({ op: 'setMealTypeWindow', id: almoco, window: LUNCH });
		expect(app.plan.week(MON).revision).toBe(before + 1);
		expect(app.plan.mealTypes().map((t) => [t.id, t.defaultWindow])).toEqual([
			[almoco, LUNCH],
			[jantar, null]
		]);
		apply({ op: 'setMealTypeWindow', id: almoco, window: null });
		expect(app.plan.mealTypes()[0]!.defaultWindow).toBeNull();
	});

	it('refuses an unknown meal type', () => {
		expect(() => app.plan.apply({ op: 'setMealTypeWindow', id: 999, window: LUNCH }, null)).toThrow(/Unknown meal type/);
	});

	it('gives every day without its own window the default, marked as inherited', () => {
		const { almoco, jantar } = types();
		apply({ op: 'setWindow', date: TUE, mealTypeId: almoco, window: OWN });
		apply({ op: 'setWindow', date: WED, mealTypeId: almoco, window: { kind: 'away' } });
		let week = apply({ op: 'setMealTypeWindow', id: almoco, window: LUNCH });
		const lunch = (i: number) => week.days[i]!.windows.find((w) => w.mealTypeId === almoco);
		expect(lunch(0)).toEqual({ mealTypeId: almoco, window: LUNCH, inherited: true });
		expect(lunch(1)).toEqual({ mealTypeId: almoco, window: OWN });
		expect(lunch(2)).toEqual({ mealTypeId: almoco, window: { kind: 'away' } });
		expect(lunch(6)).toEqual({ mealTypeId: almoco, window: LUNCH, inherited: true });
		expect(week.days.every((d) => d.windows.every((w) => w.mealTypeId !== jantar))).toBe(true);
		// Clear on a day goes back to the default.
		week = apply({ op: 'setWindow', date: TUE, mealTypeId: almoco, window: null });
		expect(lunch(1)).toEqual({ mealTypeId: almoco, window: LUNCH, inherited: true });
	});

	it('answers the default for one slot (suggestions)', () => {
		const { almoco } = types();
		apply({ op: 'setMealTypeWindow', id: almoco, window: LUNCH });
		apply({ op: 'setWindow', date: TUE, mealTypeId: almoco, window: OWN });
		expect(app.plan.window(MON, almoco)).toEqual(LUNCH);
		expect(app.plan.window(TUE, almoco)).toEqual(OWN);
	});

	it('adds the default to the windows of planned meals in a range (feed and API)', () => {
		const { jantar } = types();
		addDinner(TUE);
		addDinner(THU);
		apply({ op: 'setWindow', date: THU, mealTypeId: jantar, window: OWN });
		apply({ op: 'setMealTypeWindow', id: jantar, window: LUNCH });
		expect(app.plan.range(MON, '2026-11-15').windows).toEqual(
			expect.arrayContaining([
				{ date: TUE, mealTypeId: jantar, window: LUNCH, inherited: true },
				{ date: THU, mealTypeId: jantar, window: OWN }
			])
		);
		expect(app.plan.range(MON, '2026-11-15').windows).toHaveLength(2);
		expect(app.plan.since(MON).windows).toHaveLength(2);
	});
});

describe('PlanStore: Redom', () => {
	it('plans the leftovers for the next lunch, moves them along and removes them with the meal', () => {
		const { almoco } = types();
		const dinner = addDinner(MON);
		let week = apply({ op: 'setRedom', id: dinner, portions: 6 });
		const leftovers = week.days[1]!.entries[0]!;
		expect(leftovers).toMatchObject({ mealTypeId: almoco, leftoversOf: { id: dinner, date: MON, title: 'Sopa de legumes' } });

		week = apply({ op: 'moveEntry', id: dinner, date: WED, mealTypeId: types().jantar });
		expect(week.days[3]!.entries.map((e) => e.id)).toEqual([leftovers.id]); // Thursday

		week = apply({ op: 'removeEntry', id: dinner });
		expect(entries(week)).toEqual([]);
	});

	it('puts the leftovers of a lunch in the same day dinner', () => {
		const { almoco, jantar } = types();
		const week0 = apply({ op: 'addEntry', date: MON, mealTypeId: almoco, slug: SOPA, label: null, scale: 1 });
		const lunch = entries(week0)[0]!.id;
		const week = apply({ op: 'setRedom', id: lunch, portions: 2 });
		expect(week.days[0]!.entries.find((e) => e.leftoversOf)).toMatchObject({ mealTypeId: jantar, leftoversOf: { id: lunch } });
	});

	it('skips slots that have a meal, are not at home, or do not take leftovers', () => {
		const { almoco, jantar } = types();
		const week0 = apply({ op: 'addEntry', date: MON, mealTypeId: almoco, slug: SOPA, label: null, scale: 1 });
		const lunch = entries(week0)[0]!.id;
		addDinner(MON, ARROZ); // Monday dinner has a meal
		apply({ op: 'setWindow', date: TUE, mealTypeId: almoco, window: { kind: 'away' } });
		let week = apply({ op: 'setRedom', id: lunch, portions: 2 });
		expect(week.days[1]!.entries.map((e) => [e.mealTypeId, e.leftoversOf?.id])).toEqual([[jantar, lunch]]);

		// Nothing free by the end of the next day: the queue.
		apply({ op: 'setRedom', id: lunch, portions: null });
		apply({ op: 'setTakesLeftovers', id: jantar, takesLeftovers: false });
		week = apply({ op: 'setRedom', id: lunch, portions: 2 });
		expect(week.queue.map((e) => [e.mealTypeId, e.leftoversOf?.id])).toEqual([[null, lunch]]);
	});

	it('places the leftovers again when their slot becomes not at home', () => {
		const { almoco, jantar } = types();
		const dinner = addDinner(MON);
		let week = apply({ op: 'setRedom', id: dinner, portions: 2 });
		expect(week.days[1]!.entries.map((e) => e.mealTypeId)).toEqual([almoco]);
		week = apply({ op: 'setWindow', date: TUE, mealTypeId: almoco, window: { kind: 'away' } });
		expect(week.days[1]!.entries.map((e) => [e.mealTypeId, e.leftoversOf?.id])).toEqual([[jantar, dinner]]);
		week = apply({ op: 'setWindow', date: TUE, mealTypeId: jantar, window: { kind: 'away' } });
		expect(week.days[1]!.entries).toEqual([]);
		expect(week.queue.map((e) => e.leftoversOf?.id)).toEqual([dinner]);

		// A meal in the queue keeps its leftovers in the queue.
		week = apply({ op: 'moveEntry', id: dinner, date: null, mealTypeId: null });
		expect(week.queue.map((e) => e.leftoversOf?.id ?? e.id)).toEqual([dinner, dinner]);
	});

	it('sets a window on several days in one op, and clears them', () => {
		const { almoco, jantar } = types();
		apply({ op: 'setWindow', date: MON, mealTypeId: jantar, window: { kind: 'away' } });
		const before = app.plan.week(MON).revision;
		let week = apply({ op: 'setWindows', mealTypeId: almoco, dates: [MON, TUE, '2026-11-11'], window: { kind: 'home', start: 780, end: 840 } });
		expect(week.revision).toBe(before + 1);
		for (const i of [0, 1, 2]) {
			expect(week.days[i]!.windows).toEqual(
				expect.arrayContaining([{ mealTypeId: almoco, window: { kind: 'home', start: 780, end: 840 } }])
			);
		}
		expect(week.days[3]!.windows).toEqual([]);
		expect(week.days[0]!.windows).toHaveLength(2);
		week = apply({ op: 'setWindows', mealTypeId: almoco, dates: [MON, TUE, '2026-11-11'], window: null });
		expect(week.days[0]!.windows).toEqual([{ mealTypeId: jantar, window: { kind: 'away' } }]);
		expect(week.days[1]!.windows).toEqual([]);
	});

	it('places leftovers again on every day that becomes not at home', () => {
		const { almoco, jantar } = types();
		const dinner = addDinner(MON);
		let week = apply({ op: 'setRedom', id: dinner, portions: 2 });
		expect(week.days[1]!.entries.map((e) => e.mealTypeId)).toEqual([almoco]);
		week = apply({ op: 'setWindows', mealTypeId: almoco, dates: [TUE, '2026-11-11'], window: { kind: 'away' } });
		expect(week.days[1]!.entries.map((e) => [e.mealTypeId, e.leftoversOf?.id])).toEqual([[jantar, dinner]]);
	});

	it('changes nothing for an unknown meal type on several days', () => {
		const before = app.plan.week(MON);
		expect(() => app.plan.apply({ op: 'setWindows', mealTypeId: 999, dates: [MON, TUE], window: { kind: 'away' } }, null)).toThrow(
			/Unknown meal type/
		);
		expect(app.plan.week(MON)).toEqual(before);
	});

	it('ends a Redom, and refuses one on leftovers', () => {
		const dinner = addDinner(MON);
		let week = apply({ op: 'setRedom', id: dinner, portions: 3 });
		const leftovers = week.days[1]!.entries[0]!.id;
		expect(() => app.plan.apply({ op: 'setRedom', id: leftovers, portions: 1 }, null)).toThrow(/Leftovers cannot/);
		week = apply({ op: 'setRedom', id: dinner, portions: null });
		expect(entries(week).map((e) => e.id)).toEqual([dinner]);
		expect(week.days[0]!.entries[0]!.redomPortions).toBeNull();
	});

	it('makes leftovers of a custom meal, with its label, and adds nothing to the list', () => {
		const { almoco, jantar } = types();
		let week = apply({ op: 'addEntry', date: MON, mealTypeId: jantar, slug: null, label: 'Bacalhau da avó', scale: 1 });
		const custom = entries(week)[0]!.id;
		week = apply({ op: 'setRedom', id: custom, portions: 2 });
		const leftovers = week.days[1]!.entries[0]!;
		expect(leftovers).toMatchObject({
			mealTypeId: almoco,
			recipe: null,
			label: 'Bacalhau da avó',
			leftoversOf: { id: custom, date: MON, title: 'Bacalhau da avó' }
		});
		expect(week.days[0]!.entries[0]!.redomPortions).toBe(2);

		apply({ op: 'addToList', from: MON, to: TUE });
		expect(app.grocery.list().items).toEqual([]);

		week = apply({ op: 'moveEntry', id: custom, date: WED, mealTypeId: jantar });
		expect(week.days[3]!.entries.map((e) => [e.id, e.label])).toEqual([[leftovers.id, 'Bacalhau da avó']]);

		week = apply({ op: 'setRedom', id: custom, portions: null });
		expect(entries(week).map((e) => e.id)).toEqual([custom]);
	});

	it('shows the current label of a custom meal on its leftovers', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'dishdown-plan-'));
		try {
			app.close();
			app = await start(join(dir, 'p.db'));
			const { jantar } = types();
			let week = apply({ op: 'addEntry', date: MON, mealTypeId: jantar, slug: null, label: 'Bacalhau', scale: 1 });
			const custom = entries(week)[0]!.id;
			apply({ op: 'setRedom', id: custom, portions: 2 });
			const db = new DatabaseSync(join(dir, 'p.db'));
			try {
				db.prepare('UPDATE plan_entry SET label = ? WHERE id = ?').run('Bacalhau com natas', custom);
			} finally {
				db.close();
			}
			week = app.plan.week(MON);
			expect(week.days[1]!.entries[0]).toMatchObject({
				label: 'Bacalhau com natas',
				leftoversOf: { id: custom, title: 'Bacalhau com natas' }
			});
		} finally {
			app.close();
			await rm(dir, { recursive: true, force: true });
			app = await start();
		}
	});
});

describe('PlanStore: the shopping list', () => {
	it('adds the planned meals in the range, with the Redom factor and without the leftovers', () => {
		const dinner = addDinner(MON); // 1 cebola, servings 6
		apply({ op: 'addEntry', date: '2026-11-20', mealTypeId: types().jantar, slug: SOPA, label: null, scale: 1 }); // outside the range
		apply({ op: 'setRedom', id: dinner, portions: 6 }); // ×2
		const before = app.grocery.revision;
		const week = apply({ op: 'addToList', from: MON, to: '2026-11-15' });
		expect(app.grocery.revision).toBeGreaterThan(before);
		expect(quantity(CEBOLA)).toBe(2); // not 4: the leftovers add nothing
		expect(week.days[0]!.entries[0]!.onList).toBe(true);
		expect(week.days[1]!.entries[0]!.onList).toBe(false);
		expect(app.grocery.list().plan).toEqual({ meals: 1, from: MON, to: MON });
		expect(app.grocery.list().items.find((i) => i.key === CEBOLA)?.sources.map((s) => s.label)).toEqual(['Sopa de legumes']);

		// A second press replaces the rows; it does not add them again.
		apply({ op: 'addToList', from: MON, to: MON });
		expect(quantity(CEBOLA)).toBe(2);
	});

	it('keeps a meal on the list in step with its scale, Redom and removal', () => {
		const dinner = addDinner(MON);
		apply({ op: 'addToList', from: MON, to: MON });
		expect(quantity(CEBOLA)).toBe(1);
		apply({ op: 'setScale', id: dinner, scale: 2 });
		expect(quantity(CEBOLA)).toBe(2);
		apply({ op: 'setRedom', id: dinner, portions: 3 }); // the extra portions are absolute: 2 + 3 / 6 = 2.5
		expect(quantity(CEBOLA)).toBe(2.5);

		app.grocery.apply({ op: 'check', key: CEBOLA, checked: true }, null);
		const before = app.grocery.revision;
		apply({ op: 'removeEntry', id: dinner });
		expect(app.grocery.revision).toBeGreaterThan(before); // the list page hears about it
		expect(app.grocery.list().items).toEqual([]);
		expect(app.grocery.list().plan.meals).toBe(0);
		// The check row of a key that left the list is gone too.
		app.grocery.apply({ op: 'add', text: '1 cebola' }, null);
		expect(app.grocery.list().items.find((i) => i.key === CEBOLA)?.checked).toBe(false);
	});

	it('keeps the Redom portions absolute at a scale above 1', () => {
		const dinner = addDinner(MON); // 1 cebola, servings 6
		apply({ op: 'setScale', id: dinner, scale: 2 });
		apply({ op: 'setRedom', id: dinner, portions: 3 });
		apply({ op: 'addToList', from: MON, to: MON });
		expect(quantity(CEBOLA)).toBe(2.5); // 2 + 3 / 6
		apply({ op: 'setScale', id: dinner, scale: 3 });
		expect(quantity(CEBOLA)).toBe(3.5); // 3 + 3 / 6
		apply({ op: 'setScale', id: dinner, scale: 1 });
		expect(quantity(CEBOLA)).toBe(1.5); // the old value at scale 1
	});

	it('keeps planned rows when the same recipe is added or removed from its page', () => {
		addDinner(MON);
		apply({ op: 'addToList', from: MON, to: MON });
		app.grocery.apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: [CEBOLA] }, null);
		expect(quantity(CEBOLA)).toBe(2);
		expect(app.grocery.list().recipes.map((r) => r.keys)).toEqual([[CEBOLA]]);
		app.grocery.apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: [] }, null);
		expect(quantity(CEBOLA)).toBe(1);
		app.grocery.apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys: [CEBOLA] }, null);
		app.grocery.apply({ op: 'removeRecipe', path: 'Sopa de legumes.md' }, null);
		expect(quantity(CEBOLA)).toBe(1);
		app.grocery.apply({ op: 'removePlan' }, null);
		expect(app.grocery.list().items).toEqual([]);
		expect(app.plan.week(MON).days[0]!.entries).toHaveLength(1); // the plan stays
	});

	it('tells plan pages when a list change takes a meal off the list', () => {
		addDinner(MON);
		apply({ op: 'addToList', from: MON, to: MON });
		const seen: number[] = [];
		const stop = app.plan.subscribe((r) => seen.push(r));
		const before = app.plan.revision;
		app.grocery.apply({ op: 'removePlan' }, null);
		expect(app.plan.revision).toBeGreaterThan(before);
		expect(seen).toEqual([app.plan.revision]);
		expect(app.plan.week(MON).days[0]!.entries[0]!.onList).toBe(false);
		stop();
	});
});

describe('PlanStore: a note that left the index', () => {
	it('refuses a scale or Redom change instead of taking the meal off the list', async () => {
		app.close();
		const dir = await mkdtemp(join(tmpdir(), 'dd-plan-'));
		try {
			await cp(EXAMPLES_DATA_DIR, dir, { recursive: true, filter: (src) => !src.endsWith('.db') });
			app = await startApp({ env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: 'pt-PT' }, watch: false, log: capturingLogger(), database: ':memory:' });
			const dinner = addDinner(MON);
			apply({ op: 'addToList', from: MON, to: MON });
			expect(quantity(CEBOLA)).toBe(1);
			// Gone outside Dishdown (moved out of the folder; a rename is followed, see recipe-relink.spec.ts).
			await rename(join(dir, 'recipes', 'Sopa de legumes.md'), join(dir, 'Sopa.md'));
			await app.index.sync();
			for (const op of [
				{ op: 'setScale', id: dinner, scale: 2 },
				{ op: 'setRedom', id: dinner, portions: 3 }
			] as const) {
				expect(() => app.plan.apply(op, null)).toThrow(RECIPE_FILE_MISSING);
				expect(() => app.plan.apply(op, null)).toThrow(expect.objectContaining({ code: 'planRecipeMissing', status: 409 }));
			}
			const entry = entries(app.plan.week(MON)).find((e) => e.id === dinner)!;
			expect([entry.scale, entry.redomPortions, entry.onList]).toEqual([1, null, true]);
			expect(quantity(CEBOLA)).toBe(1);
			// Removing the meal still works and clears its rows.
			apply({ op: 'removeEntry', id: dinner });
			expect(app.grocery.list().items).toEqual([]);
		} finally {
			app.close();
			await rm(dir, { recursive: true, force: true });
			app = await start();
		}
	});
});

describe('PlanStore: addToList with a missing note', () => {
	it('adds the meals it can and names the one it skipped', async () => {
		app.close();
		const dir = await mkdtemp(join(tmpdir(), 'dd-plan-skip-'));
		try {
			await cp(EXAMPLES_DATA_DIR, dir, { recursive: true, filter: (src) => !src.endsWith('.db') });
			app = await startApp({ env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: 'pt-PT' }, watch: false, log: capturingLogger(), database: ':memory:' });
			addDinner(MON, SOPA);
			addDinner(TUE, ARROZ);
			// Moved out of the folder (a rename inside it is followed by the relinker).
			await rename(join(dir, 'recipes', 'Arroz de tomate com ovo.md'), join(dir, 'Arroz.md'));
			await app.index.sync();

			expect(app.plan.apply({ op: 'addToList', from: MON, to: TUE }, null).skipped).toEqual([
				{ date: TUE, title: 'Arroz de tomate com ovo' }
			]);
			expect(quantity(CEBOLA)).toBe(1);
			expect(app.grocery.list().plan.meals).toBe(1);

			// Other operations skip nothing.
			expect(app.plan.apply({ op: 'addMealType', name: 'Ceia' }, null)).toEqual({ skipped: [], entryId: null });
		} finally {
			app.close();
			await rm(dir, { recursive: true, force: true });
			app = await start();
		}
	});
});

describe('database upgrade', () => {
	it('moves a version 1 database with list rows to the current version', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'dishdown-mig-'));
		try {
			const db = new DatabaseSync(join(dir, 'v1.db'));
			db.exec('PRAGMA foreign_keys = ON');
			migrate(db, 1);
			db.prepare(
				"INSERT INTO grocery_contribution (source_kind, key, name, quantity, created_at) VALUES ('manual', 'cebola|', 'cebola', 1, 'x')"
			).run();
			db.prepare("INSERT INTO grocery_check (key, checked_at) VALUES ('cebola|', 'x')").run();
			migrate(db);
			expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
			expect(db.prepare('SELECT key, plan_entry_id FROM grocery_contribution').all()).toEqual([
				{ key: 'cebola|', plan_entry_id: null }
			]);
			expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
			db.close();
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it('marks every meal type as taking leftovers and drops the old leftovers setting (7)', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'dishdown-mig-'));
		try {
			const db = new DatabaseSync(join(dir, 'v6.db'));
			migrate(db, 6);
			db.prepare("INSERT INTO meal_type (name, position, created_at) VALUES ('Almoço', 0, 'x'), ('Jantar', 1, 'x')").run();
			db.prepare("INSERT INTO app_setting (key, value) VALUES ('plan.leftoversMealType', '2'), ('plan.mealTypesSeeded', '1')").run();
			migrate(db);
			expect(db.prepare('SELECT name, takes_leftovers FROM meal_type ORDER BY id').all()).toEqual([
				{ name: 'Almoço', takes_leftovers: 1 },
				{ name: 'Jantar', takes_leftovers: 1 }
			]);
			expect(db.prepare('SELECT key FROM app_setting').all()).toEqual([{ key: 'plan.mealTypesSeeded' }]);
			db.close();
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it('gives existing meal types no default window (11)', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'dishdown-mig-'));
		try {
			const db = new DatabaseSync(join(dir, 'v10.db'));
			migrate(db, 10);
			db.prepare("INSERT INTO meal_type (name, position, created_at) VALUES ('Almoço', 0, 'x')").run();
			migrate(db);
			expect(db.prepare('SELECT name, default_start, default_end FROM meal_type').all()).toEqual([
				{ name: 'Almoço', default_start: null, default_end: null }
			]);
			db.close();
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

describe('parsePlanOp', () => {
	it('accepts valid operations and fills defaults', () => {
		expect(parsePlanOp({ op: 'addEntry', date: MON, mealTypeId: 1, slug: SOPA })).toEqual({
			op: 'addEntry',
			date: MON,
			mealTypeId: 1,
			slug: SOPA,
			label: null,
			scale: 1
		});
		expect(parsePlanOp({ op: 'addEntry', label: '  Pizza  ' })).toMatchObject({ date: null, label: 'Pizza' });
		expect(parsePlanOp({ op: 'setWindow', date: MON, mealTypeId: 1, window: { kind: 'away' } })).toMatchObject({ window: { kind: 'away' } });
		expect(parsePlanOp({ op: 'setRedom', id: 3, portions: null })).toEqual({ op: 'setRedom', id: 3, portions: null });
		expect(parsePlanOp({ op: 'copyWeek', from: MON, to: '2026-11-16' })).toEqual({ op: 'copyWeek', from: MON, to: '2026-11-16' });
		expect(parsePlanOp({ op: 'copyWeek', from: MON, to: '2026-11-16', requestId: 'f0e1d2c3b4a5968778695a4b3c2d1e0f' })).toMatchObject({
			requestId: 'f0e1d2c3b4a5968778695a4b3c2d1e0f'
		});
		expect(parsePlanOp({ op: 'setTakesLeftovers', id: 2, takesLeftovers: false })).toEqual({
			op: 'setTakesLeftovers',
			id: 2,
			takesLeftovers: false
		});
		expect(parsePlanOp({ op: 'setTakesLeftovers', id: 2 })).toMatch(/takesLeftovers/);
		expect(parsePlanOp({ op: 'setMealTypeWindow', id: 2, window: { kind: 'home', start: 750, end: 840 } })).toEqual({
			op: 'setMealTypeWindow',
			id: 2,
			window: { kind: 'home', start: 750, end: 840 }
		});
		expect(parsePlanOp({ op: 'setMealTypeWindow', id: 2, window: null })).toEqual({ op: 'setMealTypeWindow', id: 2, window: null });
		expect(parsePlanOp({ op: 'setMealTypeWindow', id: 2, window: { kind: 'away' } })).toMatch(/window/);
		expect(parsePlanOp({ op: 'setMealTypeWindow', id: 2, window: { kind: 'home', start: 900, end: 810 } })).toMatch(/window/);
		expect(parsePlanOp({ op: 'setMealTypeWindow', id: 0, window: null })).toMatch(/id/);
	});

	it('refuses bad input with a message', () => {
		expect(parsePlanOp(null)).toMatch(/JSON object/);
		expect(parsePlanOp({ op: 'addEntry', date: '2026-02-30', slug: SOPA })).toMatch(/date/);
		expect(parsePlanOp({ op: 'addEntry', date: MON })).toMatch(/recipe/);
		expect(parsePlanOp({ op: 'setWindow', date: MON, mealTypeId: 1, window: { kind: 'home', start: 900, end: 810 } })).toMatch(/window/);
		expect(parsePlanOp({ op: 'setWindows', mealTypeId: 1, dates: [MON, TUE], window: { kind: 'home', start: 810, end: 900 } })).toEqual({
			op: 'setWindows',
			mealTypeId: 1,
			dates: [MON, TUE],
			window: { kind: 'home', start: 810, end: 900 }
		});
		expect(parsePlanOp({ op: 'setWindows', mealTypeId: 1, dates: [MON], window: null })).toMatchObject({ window: null });
		expect(parsePlanOp({ op: 'setWindows', mealTypeId: 1, dates: [], window: null })).toMatch(/dates/);
		expect(parsePlanOp({ op: 'setWindows', mealTypeId: 1, dates: [MON, MON], window: null })).toMatch(/dates/);
		expect(parsePlanOp({ op: 'setWindows', mealTypeId: 1, dates: [MON, '2026-02-30'], window: null })).toMatch(/dates/);
		expect(parsePlanOp({ op: 'setWindows', mealTypeId: 1, dates: 'x', window: null })).toMatch(/dates/);
		expect(
			parsePlanOp({ op: 'setWindows', mealTypeId: 1, dates: Array.from({ length: 8 }, (_, i) => `2026-11-${10 + i}`), window: null })
		).toMatch(/dates/);
		expect(parsePlanOp({ op: 'setWindows', mealTypeId: 0, dates: [MON], window: null })).toMatch(/mealTypeId/);
		expect(parsePlanOp({ op: 'setWindows', mealTypeId: 1, dates: [MON], window: { kind: 'home', start: 900, end: 810 } })).toMatch(/window/);
		expect(parsePlanOp({ op: 'addToList', from: MON, to: '2026-12-31' })).toMatch(/31 days/);
		expect(parsePlanOp({ op: 'addToList', from: TUE, to: MON })).toMatch(/before/);
		expect(parsePlanOp({ op: 'copyWeek', from: MON, to: TUE })).toMatch(/Monday/);
		expect(parsePlanOp({ op: 'copyWeek', from: TUE, to: '2026-11-16' })).toMatch(/Monday/);
		expect(parsePlanOp({ op: 'copyWeek', from: MON, to: MON })).toMatch(/another week/);
		expect(parsePlanOp({ op: 'copyWeek', from: MON, to: '2026-02-30' })).toMatch(/"to"/);
		expect(parsePlanOp({ op: 'copyWeek', from: 5, to: '2026-11-16' })).toMatch(/"from"/);
		expect(parsePlanOp({ op: 'copyWeek', from: MON, to: '2026-11-16', requestId: 'x' })).toMatch(/requestId/);
		expect(parsePlanOp({ op: 'moveMealType', id: 1, offset: 2 })).toMatch(/offset/);
		expect(parsePlanOp({ op: 'setRedom', id: 1, portions: 0 })).toMatch(/portions/);
		expect(parsePlanOp({ op: 'nope' })).toMatch(/Unknown/);
	});
});

describe('PlanStore: copy a week (#111)', () => {
	const NEXT = '2026-11-16';
	const NEXT_TUE = '2026-11-17';
	const NEXT_WED = '2026-11-18';
	const ID = 'a0e1d2c3b4a5968778695a4b3c2d1e0f';
	const copy = (requestId?: string): PlanData => {
		app.plan.apply({ op: 'copyWeek', from: MON, to: NEXT, ...(requestId ? { requestId } : {}) }, 'ana');
		return app.plan.week(NEXT);
	};
	const add = (date: string | null, mealTypeId: number | null, slug: string | null, label: string | null, scale = 1): number => {
		const before = new Set(entries(app.plan.week(MON)).concat(entries(app.plan.week(NEXT))).map((e) => e.id));
		app.plan.apply({ op: 'addEntry', date, mealTypeId, slug, label, scale }, null);
		const after = entries(app.plan.week(MON)).concat(entries(app.plan.week(NEXT)));
		return after.find((e) => !before.has(e.id))!.id;
	};

	it('copies recipe and label meals with their scale onto the same weekday and type; the target keeps its own first; the queue stays', () => {
		const { almoco, jantar } = types();
		add(MON, jantar, SOPA, null, 2);
		add(WED, almoco, null, 'Pizza', 1.5);
		add(THU, null, ARROZ, null); // "Other" stays without a type
		add(null, null, null, 'In the queue');
		const own = add(NEXT, jantar, ARROZ, null);

		const week = copy();
		expect(week.days[0]!.entries.map((e) => [e.recipe?.slug ?? e.label, e.scale, e.mealTypeId])).toEqual([
			[ARROZ, 1, jantar],
			[SOPA, 2, jantar]
		]);
		expect(week.days[0]!.entries[0]!.id).toBe(own);
		expect(week.days[2]!.entries.map((e) => [e.label, e.scale, e.mealTypeId, e.date])).toEqual([['Pizza', 1.5, almoco, NEXT_WED]]);
		expect(week.days[3]!.entries.map((e) => [e.recipe?.slug, e.mealTypeId])).toEqual([[ARROZ, null]]);
		expect(week.queue.map((e) => e.label)).toEqual(['In the queue']);
		// The source week is unchanged.
		expect(entries(app.plan.week(MON)).filter((e) => e.date !== null)).toHaveLength(3);
	});

	it('keeps the windows of the target and does not copy those of the source', () => {
		const { almoco, jantar } = types();
		add(MON, jantar, SOPA, null);
		apply({ op: 'setWindow', date: MON, mealTypeId: jantar, window: { kind: 'away' } });
		apply({ op: 'setWindow', date: TUE, mealTypeId: almoco, window: { kind: 'home', start: 700, end: 800 } });
		apply({ op: 'setWindow', date: NEXT, mealTypeId: almoco, window: { kind: 'home', start: 600, end: 700 } });
		const week = copy();
		expect(week.days[0]!.windows).toEqual([{ mealTypeId: almoco, window: { kind: 'home', start: 600, end: 700 } }]);
		expect(week.days[1]!.windows).toEqual([]);
		expect(week.days[0]!.entries).toHaveLength(1);
	});

	it('copies a Redom meal with its portions and places its leftovers again, not copies them', () => {
		const { almoco, jantar } = types();
		const dinner = add(MON, jantar, SOPA, null);
		apply({ op: 'setRedom', id: dinner, portions: 3 });
		expect(app.plan.week(MON).days[1]!.entries[0]!.leftoversOf?.id).toBe(dinner);
		// The target's Tuesday lunch is taken: the leftovers go to Tuesday dinner.
		add(NEXT_TUE, almoco, null, 'Sobras do avô');

		const week = copy();
		const meal = week.days[0]!.entries[0]!;
		expect(meal).toMatchObject({ redomPortions: 3, mealTypeId: jantar, leftoversOf: null });
		expect(week.days[1]!.entries.map((e) => [e.mealTypeId, e.leftoversOf?.id ?? null])).toEqual([
			[almoco, null],
			[jantar, meal.id]
		]);
		expect(entries(week).filter((e) => e.leftoversOf).length).toBe(1);
		// The source's leftovers entry is still the source's.
		expect(app.plan.week(MON).days[1]!.entries[0]!.leftoversOf?.id).toBe(dinner);
	});

	it('puts the leftovers of a copied meal in the queue when no slot is free', () => {
		const { almoco, jantar } = types();
		const dinner = add(MON, jantar, SOPA, null);
		apply({ op: 'setRedom', id: dinner, portions: 3 });
		apply({ op: 'setWindow', date: NEXT_TUE, mealTypeId: almoco, window: { kind: 'away' } });
		apply({ op: 'setWindow', date: NEXT_TUE, mealTypeId: jantar, window: { kind: 'away' } });
		const week = copy();
		expect(week.days[1]!.entries).toEqual([]);
		const meal = week.days[0]!.entries[0]!;
		expect(week.queue.map((e) => e.leftoversOf?.id)).toEqual([meal.id]);
	});

	it('copies once when the same request id is sent twice', () => {
		const { jantar } = types();
		add(MON, jantar, SOPA, null);
		copy(ID);
		const week = copy(ID);
		expect(week.days[0]!.entries).toHaveLength(1);
	});

	it('copies an empty week without a change, and adds nothing to the shopping list', () => {
		const { jantar } = types();
		expect(entries(copy())).toEqual([]);
		add(MON, jantar, SOPA, null, 2);
		expect(entries(copy())).toHaveLength(1);
		expect(app.grocery.list().items).toEqual([]);
		expect(app.plan.week(NEXT).days[0]!.entries[0]!.onList).toBe(false);
	});
});

describe('PlanStore: request ids', () => {
	const ID = 'f0e1d2c3b4a5968778695a4b3c2d1e0f';

	it('adds a meal once when its request is sent again', () => {
		const op: PlanOp = { op: 'addEntry', date: MON, mealTypeId: types().jantar, slug: SOPA, label: null, scale: 1, requestId: ID };
		apply(op);
		expect(entries(apply(op)).length).toBe(1);
	});

	it('adds a meal type once when its request is sent again', () => {
		const before = app.plan.week(MON).mealTypes.length;
		apply({ op: 'addMealType', name: 'Lanche', requestId: ID });
		expect(apply({ op: 'addMealType', name: 'Lanche', requestId: ID }).mealTypes.length).toBe(before + 1);
	});

	it('parses the request id of addEntry and addMealType', () => {
		const op = parsePlanOp({ op: 'addMealType', name: 'Lanche', requestId: ID });
		expect(op).toEqual({ op: 'addMealType', name: 'Lanche', requestId: ID });
		expect(parsePlanOp({ op: 'addMealType', name: 'Lanche', requestId: 'x' })).toMatch(/requestId/);
		const entry = parsePlanOp({ op: 'addEntry', date: MON, mealTypeId: 1, slug: SOPA, requestId: ID });
		expect(entry).toMatchObject({ op: 'addEntry', requestId: ID });
	});
});

describe('PlanStore: recipe references (#36)', () => {
	it('stores the expanded rows of a planned parent, and removes them with the meal', async () => {
		app.close();
		const ctx = await startNotesApp({
			'Molho holandês.md': note(['- *3* gemas', '- *100 g* de manteiga']),
			'Prato.md': note(['- *½* [[Molho holandês]]', '- *4* ovos'])
		});
		app = ctx.app;
		try {
			const dinner = addDinner(MON, 'prato');
			apply({ op: 'setScale', id: dinner, scale: 2 });
			apply({ op: 'addToList', from: MON, to: MON });
			expect(quantity(ingredientKey('gemas', ''))).toBe(3);
			expect(quantity(ingredientKey('manteiga', 'g'))).toBe(100);
			expect(quantity(ingredientKey('ovos', ''))).toBe(8);
			apply({ op: 'removeEntry', id: dinner });
			expect(app.grocery.list().items).toEqual([]);
		} finally {
			await ctx.cleanup();
			app = await start();
		}
	});
});

describe('PlanStore: saved nutrition (#133)', () => {
	const withFm = (fm: string[]) => ['---', ...fm, '---', note(['- *4* ovos'])].join('\n');

	it('gives the values saved in the note, else nulls, else null for a recipe not in the index', async () => {
		app.close();
		const ctx = await startNotesApp({
			'Com valores.md': withFm(['calories: 420', 'protein: 30', 'fat: 12', 'carbs: 50']),
			'Sem valores.md': note(['- *4* ovos']),
			'Saiu.md': withFm(['calories: 100'])
		});
		app = ctx.app;
		try {
			const withValues = addDinner(MON, 'com-valores');
			const without = addDinner(TUE, 'sem-valores');
			const gone = addDinner(WED, 'saiu');
			await rename(join(ctx.dir, 'recipes', 'Saiu.md'), join(ctx.dir, 'Saiu.md'));
			await app.index.sync();
			const all = entries(app.plan.week(MON));
			expect(all.find((e) => e.id === withValues)!.recipe!.nutrition).toEqual({ calories: 420, protein: 30, fat: 12, carbs: 50 });
			expect(all.find((e) => e.id === without)!.recipe!.nutrition).toEqual({ calories: null, protein: null, fat: null, carbs: null });
			expect(all.find((e) => e.id === gone)!.recipe!.nutrition).toBeNull();
		} finally {
			await ctx.cleanup();
			app = await start();
		}
	});
});
