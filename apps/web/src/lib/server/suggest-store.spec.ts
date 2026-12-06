import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BUILTIN_MODES, BUILTIN_MODE_IDS, PANTRY_COVERAGE_FIELD } from '@dishdown/core';
import { parseModeOp, parseSuggestQuery, type ModeOp, type SuggestQuery } from '#lib/suggest-types.ts';
import { startApp, type AppState } from './app-state.ts';
import { SuggestError } from './suggest-store.ts';
import { capturingLogger, EXAMPLES_DATA_DIR, startNotesApp } from './test-helpers.ts';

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
const fixed = () => 0.5;

function almoco(): number {
	return app.plan.mealTypes()[0]!.id;
}

function query(q: Partial<SuggestQuery> = {}): SuggestQuery {
	return { date: null, mealTypeId: null, modeId: null, limit: 50, ...q };
}

describe('SuggestStore', () => {
	it('seeds the four built-in modes, with Find new as the default', () => {
		const modes = app.suggest.modes();
		expect(modes.map((m) => m.id)).toEqual([
			BUILTIN_MODE_IDS.rediscover,
			BUILTIN_MODE_IDS.goTo,
			BUILTIN_MODE_IDS.findNew,
			BUILTIN_MODE_IDS.useWhatIHave
		]);
		expect(modes.filter((m) => m.isDefault).map((m) => m.id)).toEqual([BUILTIN_MODE_IDS.findNew]);
		expect(modes.every((m) => m.rules.length > 0)).toBe(true);
	});

	it('seeds only once: a changed mode keeps its change after a restart', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'dishdown-suggest-'));
		const file = join(dir, 'dishdown.db');
		try {
			app.close();
			app = await start(file);
			app.close();
			const { DatabaseSync } = await import('node:sqlite');
			const db = new DatabaseSync(file);
			db.prepare("DELETE FROM suggester_mode WHERE id = ?").run(BUILTIN_MODE_IDS.goTo);
			db.close();
			app = await start(file);
			expect(app.suggest.modes().map((m) => m.id)).not.toContain(BUILTIN_MODE_IDS.goTo);
		} finally {
			app.close();
			app = await start();
			await rm(dir, { recursive: true, force: true });
		}
	});

	it('ranks every recipe with the active mode when no slot is given', () => {
		const data = app.suggest.suggest(query(), fixed);
		expect(data.modeId).toBe(BUILTIN_MODE_IDS.findNew);
		expect(data.window).toBeNull();
		expect(data.hiddenByWindow).toBe(0);
		expect(data.results).toHaveLength(app.index.size);
		expect(data.modes).toHaveLength(4);
		// The example recipes have no history yet.
		expect(data.results.every((r) => r.facts.some((f) => f.kind === 'lastMade' && f.days === null))).toBe(true);
		const arroz = data.results.find((r) => r.slug === 'arroz-de-tomate-com-ovo')!;
		expect(arroz.facts).toEqual(
			expect.arrayContaining([
				{ kind: 'prepTime', minutes: 10 },
				{ kind: 'cookTime', minutes: 30 }
			])
		);
	});

	it('honours the limit and the mode', () => {
		const data = app.suggest.suggest(query({ limit: 2, modeId: BUILTIN_MODE_IDS.goTo }), fixed);
		expect(data.modeId).toBe(BUILTIN_MODE_IDS.goTo);
		expect(data.results).toHaveLength(2);
	});

	it("hides recipes longer than the slot's window, and keeps those without a time", () => {
		app.plan.apply({ op: 'setWindow', date: MON, mealTypeId: almoco(), window: { kind: 'home', start: 13 * 60 + 30, end: 14 * 60 + 15 } }, null);
		const data = app.suggest.suggest(query({ date: MON, mealTypeId: almoco() }), fixed);
		expect(data.window).toEqual({ kind: 'home', start: 810, end: 855 });
		const kept = new Set(data.results.map((r) => r.slug));
		const all = app.index.all();
		const tooLong = all.filter((r) => (r.meta.times.total ?? 0) > 45);
		expect(tooLong.length).toBeGreaterThan(0);
		expect(data.hiddenByWindow).toBe(tooLong.length);
		for (const r of tooLong) expect(kept.has(r.slug)).toBe(false);
		for (const r of data.results) expect(r.totalTime === null || r.totalTime <= 45).toBe(true);
		expect(data.results).toHaveLength(all.length - tooLong.length);
	});

	it('suggests nothing for a slot that is not at home', () => {
		app.plan.apply({ op: 'setWindow', date: MON, mealTypeId: almoco(), window: { kind: 'away' } }, null);
		const data = app.suggest.suggest(query({ date: MON, mealTypeId: almoco() }), fixed);
		expect(data.window).toEqual({ kind: 'away' });
		expect(data.results).toEqual([]);
	});

	it('uses no window for a slot that has none', () => {
		const data = app.suggest.suggest(query({ date: MON, mealTypeId: almoco() }), fixed);
		expect(data.window).toBeNull();
		expect(data.results).toHaveLength(app.index.size);
	});

	it('refuses an unknown mode or meal type with 404', () => {
		expect(() => app.suggest.suggest(query({ modeId: 'nope' }))).toThrow(SuggestError);
		try {
			app.suggest.suggest(query({ date: MON, mealTypeId: 9999 }));
			expect.unreachable();
		} catch (e) {
			expect(e).toBeInstanceOf(SuggestError);
			expect((e as SuggestError).status).toBe(404);
		}
	});
});

describe('parseSuggestQuery', () => {
	const parse = (s: string) => parseSuggestQuery(new URLSearchParams(s));

	it('accepts a slot, a mode and a limit, and fills defaults', () => {
		expect(parse('')).toEqual({ date: null, mealTypeId: null, modeId: null, limit: 5 });
		expect(parse(`date=${MON}&mealTypeId=2&mode=builtin-go-to&limit=10`)).toEqual({
			date: MON,
			mealTypeId: 2,
			modeId: 'builtin-go-to',
			limit: 10
		});
	});

	it('refuses half a slot, a bad date, a bad id or a bad limit', () => {
		expect(parse(`date=${MON}`)).toBeTypeOf('string');
		expect(parse('mealTypeId=1')).toBeTypeOf('string');
		expect(parse('date=2026-13-01&mealTypeId=1')).toBeTypeOf('string');
		expect(parse(`date=${MON}&mealTypeId=0`)).toBeTypeOf('string');
		expect(parse('limit=0')).toBeTypeOf('string');
		expect(parse('limit=51')).toBeTypeOf('string');
		expect(parse('limit=2.5')).toBeTypeOf('string');
		expect(parse('mode=')).toBeTypeOf('string');
	});
});

describe('mode editor', () => {
	const apply = (op: ModeOp) => app.suggest.applyMode(op);
	const ids = () => app.suggest.modes().map((m) => m.id);
	const status = (fn: () => unknown) => {
		try {
			fn();
			return 0;
		} catch (e) {
			return e instanceof SuggestError ? e.status : -1;
		}
	};

	it('creates, updates, moves and deletes a mode', () => {
		apply({ op: 'createMode', name: 'Peixe rápido' });
		const id = ids().at(-1)!;
		expect(app.suggest.modes().at(-1)).toMatchObject({ name: 'Peixe rápido', isBuiltin: false, isDefault: false, filters: [], rules: [] });
		apply({
			op: 'updateMode',
			id,
			name: 'Peixe',
			isDefault: true,
			filters: [{ field: '#Fish', operator: 'has', value: null }],
			rules: [{ field: 'lastMade', direction: 'favor-low' }]
		});
		const modes = app.suggest.modes();
		expect(modes.filter((m) => m.isDefault).map((m) => m.id)).toEqual([id]);
		expect(modes.at(-1)!.filters).toEqual([{ field: '#Fish', operator: 'has', value: null }]);
		// The new default is used when no mode is named.
		expect(app.suggest.suggest(query(), fixed).modeId).toBe(id);
		apply({ op: 'moveMode', id, offset: -1 });
		expect(ids().indexOf(id)).toBe(3);
		apply({ op: 'moveMode', id: ids()[0]!, offset: -1 }); // already first: no change
		apply({ op: 'deleteMode', id });
		expect(ids()).not.toContain(id);
		// No default left: the first mode is used.
		expect(app.suggest.suggest(query(), fixed).modeId).toBe(ids()[0]);
	});

	it('keeps built-in modes: they cannot be deleted, and reset restores them', () => {
		const id = BUILTIN_MODE_IDS.goTo;
		expect(status(() => apply({ op: 'deleteMode', id }))).toBe(400);
		apply({ op: 'updateMode', id, name: 'Mine', isDefault: false, filters: [], rules: [] });
		expect(app.suggest.modes().find((m) => m.id === id)).toMatchObject({ name: 'Mine', rules: [] });
		apply({ op: 'resetMode', id });
		expect(app.suggest.modes().find((m) => m.id === id)).toMatchObject({ name: 'My Go-to recipes', isBuiltin: true });
		expect(app.suggest.modes().find((m) => m.id === id)!.rules.length).toBeGreaterThan(0);
		expect(status(() => apply({ op: 'resetMode', id: 'nope' }))).toBe(404);
		apply({ op: 'createMode', name: 'x' });
		expect(status(() => apply({ op: 'resetMode', id: ids().at(-1)! }))).toBe(400);
	});

	it('offers the built-in fields, the seen fields with values, and the tags', () => {
		const data = app.suggest.modesData();
		const field = (k: string) => data.fields.find((f) => f.key === k);
		expect(field('lastMade')?.type).toBe('date');
		expect(field('favorite')?.type).toBe('boolean');
		expect(field('cookedCount')?.type).toBe('number');
		expect(field('totalTime')).toMatchObject({ type: 'number' });
		expect(field(PANTRY_COVERAGE_FIELD)).toMatchObject({ type: 'number' });
		expect(data.tags).toContain('Food');
		expect(data.modes).toHaveLength(4);
	});
});

describe('parseModeOp', () => {
	const update = (filters: unknown[], rules: unknown[] = []) =>
		parseModeOp({ op: 'updateMode', id: 'm', name: 'M', isDefault: false, filters, rules });

	it('accepts each operator with its value shape', () => {
		const ok = update([
			{ field: '#Vegan', operator: 'has', value: 'ignored' },
			{ field: 'cuisine', operator: 'eq', value: ' italian ' },
			{ field: 'calories', operator: 'lt', value: 500 },
			{ field: 'calories', operator: 'between', value: [100, 500] },
			{ field: 'created', operator: 'between', value: ['2026-01-01', '2026-06-30'] },
			{ field: 'lastMade', operator: 'not-within-last', value: 30 },
			{ field: 'lastMade', operator: 'before', value: '2026-01-01' },
			{ field: 'favorite', operator: 'is-true', value: 1 },
			{ field: 'type', operator: 'one-of', value: ['soup', 'salad'] }
		], [{ field: 'lastMade', direction: 'favor-none' }]);
		expect(ok).toMatchObject({ op: 'updateMode', rules: [{ field: 'lastMade', direction: 'favor-none' }] });
		expect(typeof ok === 'string' ? [] : ok.op === 'updateMode' ? ok.filters.map((f) => f.value) : []).toEqual([
			null, 'italian', 500, [100, 500], ['2026-01-01', '2026-06-30'], 30, '2026-01-01', null, ['soup', 'salad']
		]);
	});

	it('refuses bad shapes with a message', () => {
		expect(update([{ field: 'calories', operator: 'lt', value: '5' }])).toBeTypeOf('string');
		expect(update([{ field: 'calories', operator: 'between', value: [1, '2026-01-01'] }])).toBeTypeOf('string');
		expect(update([{ field: 'cuisine', operator: 'has', value: null }])).toBeTypeOf('string');
		expect(update([{ field: '#Vegan', operator: 'eq', value: 'x' }])).toBeTypeOf('string');
		expect(update([{ field: '', operator: 'eq', value: 'x' }])).toBeTypeOf('string');
		expect(update([{ field: 'x', operator: 'nope', value: 'x' }])).toBeTypeOf('string');
		expect(update([{ field: 'x', operator: 'one-of', value: [] }])).toBeTypeOf('string');
		expect(update([{ field: 'x', operator: 'within-last', value: -1 }])).toBeTypeOf('string');
		expect(update([], [{ field: '#tag', direction: 'favor-high' }])).toBeTypeOf('string');
		expect(update([], [{ field: 'x', direction: 'up' }])).toBeTypeOf('string');
		expect(parseModeOp({ op: 'createMode', name: '  ' })).toBeTypeOf('string');
		expect(parseModeOp({ op: 'moveMode', id: 'm', offset: 2 })).toBeTypeOf('string');
		expect(parseModeOp({ op: 'nope' })).toBeTypeOf('string');
	});
});

describe('cook from the pantry (#131)', () => {
	const recipe = (title: string, lines: string[]) =>
		`---\ntags: [Food]\n---\n# ${title}\n\n---\n\n${lines.join('\n')}\n\n---\n\n1. Coza.\n`;
	const NOTES = {
		'Cheia.md': recipe('Cheia', ['- *200 g* grão-de-bico', '- *2* cebolas', '- sal']),
		'Vazia.md': recipe('Vazia', ['- *300 g* bacalhau', '- *1* couve']),
		'Metade.md': recipe('Metade', ['- *200 g* grão-de-bico', '- *1* couve'])
	};
	const PANTRY = '# Despensa\r\n\r\n- grão-de-bico\r\n- cebolas\r\n';
	let notes: Awaited<ReturnType<typeof startNotesApp>>;

	beforeEach(async () => {
		notes = await startNotesApp(NOTES);
		await writeFile(join(notes.dir, 'pantry.md'), PANTRY);
		await notes.app.pantry.reload();
	});
	afterEach(() => notes.cleanup());

	const status = (fn: () => unknown) => {
		try {
			fn();
			return 0;
		} catch (e) {
			return e instanceof SuggestError ? e.status : -1;
		}
	};

	it('ranks a recipe that the pantry covers above one it does not, and gives the pantry fact', () => {
		const data = notes.app.suggest.suggest(query({ modeId: BUILTIN_MODE_IDS.useWhatIHave }), fixed);
		const slugs = data.results.map((r) => r.slug);
		expect(slugs.indexOf('cheia')).toBeLessThan(slugs.indexOf('metade'));
		expect(slugs.indexOf('metade')).toBeLessThan(slugs.indexOf('vazia'));
		const factOf = (slug: string) => data.results.find((r) => r.slug === slug)!.facts.find((f) => f.kind === 'pantry');
		expect(factOf('cheia')).toEqual({ kind: 'pantry', covered: 2, counted: 2 });
		expect(factOf('metade')).toEqual({ kind: 'pantry', covered: 1, counted: 2 });
		expect(factOf('vazia')).toEqual({ kind: 'pantry', covered: 0, counted: 2 });
	});

	it('computes the coverage again after the pantry or a recipe changes (#174)', async () => {
		const factOf = (slug: string) =>
			notes.app.suggest
				.suggest(query({ modeId: BUILTIN_MODE_IDS.useWhatIHave }), fixed)
				.results.find((r) => r.slug === slug)!
				.facts.find((f) => f.kind === 'pantry');
		expect(factOf('vazia')).toEqual({ kind: 'pantry', covered: 0, counted: 2 });

		await writeFile(join(notes.dir, 'pantry.md'), '# Despensa\n\n- bacalhau\n');
		await notes.app.pantry.reload();
		expect(factOf('vazia')).toEqual({ kind: 'pantry', covered: 1, counted: 2 });

		await writeFile(join(notes.dir, 'recipes', 'Vazia.md'), recipe('Vazia', ['- *300 g* bacalhau']));
		await notes.app.index.sync();
		expect(factOf('vazia')).toEqual({ kind: 'pantry', covered: 1, counted: 1 });
	});

	it('does not compute coverage for a mode without the pantry rule', () => {
		const data = notes.app.suggest.suggest(query({ modeId: BUILTIN_MODE_IDS.findNew }), fixed);
		expect(data.results.some((r) => r.facts.some((f) => f.kind === 'pantry'))).toBe(false);
	});

	describe('with the Pantry off', () => {
		beforeEach(() => notes.app.features.set('pantry', false));

		it('hides the pantry mode and answers modeUnknown for it', () => {
			const data = notes.app.suggest.suggest(query(), fixed);
			expect(data.modes.map((m) => m.id)).not.toContain(BUILTIN_MODE_IDS.useWhatIHave);
			try {
				notes.app.suggest.suggest(query({ modeId: BUILTIN_MODE_IDS.useWhatIHave }));
				expect.unreachable();
			} catch (e) {
				expect(e).toBeInstanceOf(SuggestError);
				expect((e as SuggestError).status).toBe(404);
				expect((e as SuggestError).code).toBe('modeUnknown');
			}
		});

		it('scores a user mode without its pantry rule and shows no pantry fact', () => {
			const store = notes.app.suggest;
			store.applyMode({ op: 'createMode', name: 'Mix' });
			const id = store.modes().at(-1)!.id;
			store.applyMode({
				op: 'updateMode',
				id,
				name: 'Mix',
				isDefault: false,
				filters: [],
				rules: [
					{ field: PANTRY_COVERAGE_FIELD, direction: 'favor-high' },
					{ field: 'lastMade', direction: 'favor-low' }
				]
			});
			const off = store.suggest(query({ modeId: id }), fixed);
			expect(off.results.some((r) => r.facts.some((f) => f.kind === 'pantry'))).toBe(false);
			const only = store.suggest(query({ modeId: BUILTIN_MODE_IDS.rediscover }), fixed);
			expect(only.results.length).toBe(off.results.length);
			notes.app.features.set('pantry', true);
			const on = store.suggest(query({ modeId: id }), fixed);
			expect(on.results.every((r) => r.facts.some((f) => f.kind === 'pantry'))).toBe(true);
		});

		it('leaves out the pantry field, the pantry mode and the pantry rules from the editor data', () => {
			const store = notes.app.suggest;
			expect(store.modesData().fields.some((f) => f.key === PANTRY_COVERAGE_FIELD)).toBe(false);
			expect(store.modesData().modes.map((m) => m.id)).not.toContain(BUILTIN_MODE_IDS.useWhatIHave);
			store.applyMode({ op: 'createMode', name: 'Mix' });
			const id = store.modes().at(-1)!.id;
			store.applyMode({ op: 'updateMode', id, name: 'Mix', isDefault: false, filters: [], rules: [{ field: PANTRY_COVERAGE_FIELD, direction: 'favor-high' }] });
			expect(store.modesData().modes.find((m) => m.id === id)!.rules).toEqual([]);
			notes.app.features.set('pantry', true);
			expect(store.modesData().fields.some((f) => f.key === PANTRY_COVERAGE_FIELD)).toBe(true);
			expect(store.modesData().modes.find((m) => m.id === id)!.rules).toHaveLength(1);
		});

		it('keeps the stored pantry rule at its index when a mode is updated', () => {
			const store = notes.app.suggest;
			store.applyMode({ op: 'createMode', name: 'Mix' });
			const id = store.modes().at(-1)!.id;
			const pantryRule = { field: PANTRY_COVERAGE_FIELD, direction: 'favor-high' } as const;
			notes.app.features.set('pantry', true);
			store.applyMode({
				op: 'updateMode',
				id,
				name: 'Mix',
				isDefault: false,
				filters: [],
				rules: [{ field: 'lastMade', direction: 'favor-low' }, pantryRule, { field: 'cookedCount', direction: 'favor-low' }]
			});
			notes.app.features.set('pantry', false);
			// The editor shows [lastMade, cookedCount]; the reader reverses them.
			store.applyMode({
				op: 'updateMode',
				id,
				name: 'Mix 2',
				isDefault: false,
				filters: [],
				rules: [{ field: 'cookedCount', direction: 'favor-low' }, { field: 'lastMade', direction: 'favor-low' }]
			});
			const stored = store.modes().find((m) => m.id === id)!;
			expect(stored.name).toBe('Mix 2');
			expect(stored.rules.map((r) => r.field)).toEqual(['cookedCount', PANTRY_COVERAGE_FIELD, 'lastMade']);
		});

		it('answers modeUnknown for an edit of a hidden mode', () => {
			const id = BUILTIN_MODE_IDS.useWhatIHave;
			const store = notes.app.suggest;
			expect(status(() => store.applyMode({ op: 'updateMode', id, name: 'x', isDefault: false, filters: [], rules: [] }))).toBe(404);
			expect(status(() => store.applyMode({ op: 'moveMode', id, offset: -1 }))).toBe(404);
			expect(status(() => store.applyMode({ op: 'resetMode', id }))).toBe(404);
			expect(status(() => store.applyMode({ op: 'deleteMode', id }))).toBe(404);
		});

		it('moves a mode within the visible order and keeps the hidden mode in its place', () => {
			const store = notes.app.suggest;
			store.applyMode({ op: 'createMode', name: 'Mix' });
			const mix = store.modes().at(-1)!.id;
			// Full order: rediscover, go-to, find-new, use-what-i-have, mix. Visible: without use-what-i-have.
			store.applyMode({ op: 'moveMode', id: mix, offset: -1 });
			expect(store.modes().map((m) => m.id)).toEqual([
				BUILTIN_MODE_IDS.rediscover,
				BUILTIN_MODE_IDS.goTo,
				mix,
				BUILTIN_MODE_IDS.useWhatIHave,
				BUILTIN_MODE_IDS.findNew
			]);
		});
	});
});

describe('seeding of the built-in modes', () => {
	it('adds a mode that ships later at the end, keeps a changed name, and adds nothing twice', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'dishdown-seed-'));
		const file = join(dir, 'dishdown.db');
		try {
			app.close();
			app = await start(file);
			app.close();
			// Make the database look as the first version left it.
			const { DatabaseSync } = await import('node:sqlite');
			const db = new DatabaseSync(file);
			db.prepare('DELETE FROM suggester_mode WHERE id = ?').run(BUILTIN_MODE_IDS.useWhatIHave);
			db.prepare("DELETE FROM app_setting WHERE key LIKE 'suggester.seeded.%'").run();
			db.prepare("INSERT OR REPLACE INTO app_setting (key, value) VALUES ('suggester.modesSeeded', '1')").run();
			db.prepare('UPDATE suggester_mode SET name = ? WHERE id = ?').run('Favoritas', BUILTIN_MODE_IDS.goTo);
			db.close();
			app = await start(file);
			const ids = app.suggest.modes().map((m) => m.id);
			expect(ids).toEqual(BUILTIN_MODES.map((m) => m.id));
			expect(app.suggest.modes().find((m) => m.id === BUILTIN_MODE_IDS.goTo)!.name).toBe('Favoritas');
			expect(app.suggest.modes().filter((m) => m.isDefault).map((m) => m.id)).toEqual([BUILTIN_MODE_IDS.findNew]);
			app.close();
			app = await start(file);
			expect(app.suggest.modes().map((m) => m.id)).toEqual(ids);
		} finally {
			app.close();
			app = await start();
			await rm(dir, { recursive: true, force: true });
		}
	});
});
