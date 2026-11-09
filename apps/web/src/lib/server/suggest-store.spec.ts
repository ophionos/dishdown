import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BUILTIN_MODE_IDS } from '@dishdown/core';
import { parseSuggestQuery, type SuggestQuery } from '#lib/suggest-types.ts';
import { startApp, type AppState } from './app-state.ts';
import { SuggestError } from './suggest-store.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from './test-helpers.ts';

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
	it('seeds the three built-in modes, with Find new as the default', () => {
		const modes = app.suggest.modes();
		expect(modes.map((m) => m.id)).toEqual([BUILTIN_MODE_IDS.rediscover, BUILTIN_MODE_IDS.goTo, BUILTIN_MODE_IDS.findNew]);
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
		expect(data.modes).toHaveLength(3);
		// The example recipes have no history yet.
		expect(data.results.every((r) => r.tokens.includes('Never made'))).toBe(true);
		const arroz = data.results.find((r) => r.slug === 'arroz-de-tomate-com-ovo')!;
		expect(arroz.tokens).toEqual(expect.arrayContaining(['Prep 10m', 'Cook 30m']));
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
