import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ingredientKey, ingredientParserOptions, parsePantry } from '@dishdown/core';
import { bearerToken, isApiPath } from '#lib/access-token-types.ts';
import { allFeaturesOn } from '#lib/feature-types.ts';
import { startApp, type AppState } from './app-state.ts';
import { openDatabase } from './db.ts';
import { GroceryStore } from './grocery-store.ts';
import {
	ApiError,
	apiAddItem,
	apiAddMeal,
	apiAddPantryItem,
	apiAddPlanToList,
	apiAddRecipeToList,
	apiCheckItem,
	apiList,
	apiMoveMeal,
	apiPantry,
	apiPlan,
	apiRecipe,
	apiRecipes,
	apiRemoveMeal,
	apiRemovePantryItem,
	FEATURE_OFF_MESSAGE,
	MAX_PLAN_DAYS,
	requireApiFeature
} from './api-v1.ts';
import { apiRoute } from './api-v1-http.ts';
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

const SOPA = 'sopa-de-legumes'; // CRLF on disk
const ORIGIN = 'https://food.example';

function refusal(run: () => unknown): { status: number; message: string } {
	try {
		run();
	} catch (e) {
		if (e instanceof ApiError) return { status: e.status, message: e.message };
		throw e;
	}
	throw new Error('not refused');
}

describe('isApiPath and bearerToken', () => {
	it('covers /api/v1/ and /mcp only', () => {
		expect(isApiPath('/api/v1')).toBe(true);
		expect(isApiPath('/api/v1/list')).toBe(true);
		expect(isApiPath('/mcp')).toBe(true);
		expect(isApiPath('/api/list')).toBe(false);
		expect(isApiPath('/api/v10/list')).toBe(false);
		expect(isApiPath('/mcpx')).toBe(false);
		expect(isApiPath('/mcp/')).toBe(false);
	});

	it('reads a Bearer token of the token shape only', () => {
		const token = 'abcdefghijklmnopqrstuv';
		expect(bearerToken(`Bearer ${token}`)).toBe(token);
		expect(bearerToken(`bearer ${token}`)).toBe(token);
		expect(bearerToken(null)).toBeNull();
		expect(bearerToken(`Basic ${token}`)).toBeNull();
		expect(bearerToken('Bearer short')).toBeNull();
		expect(bearerToken(`Bearer ${token}x`)).toBeNull();
	});
});

describe('list', () => {
	it('adds a manual item, counts it as typed, and lists it with its text', () => {
		const list = apiAddItem(app.grocery, { text: '2 kg batatas' }, 'Home Assistant');
		const item = list.items.find((i) => i.name === 'Batatas');
		expect(item).toMatchObject({ amount: '2 kg', text: '2 kg batatas', quantity: 2, unit: 'kg', checked: false, recipes: [] });
		expect(app.grocery.frequentItems()).toEqual(['batatas']);
	});

	it('adds once per requestId', () => {
		apiAddItem(app.grocery, { text: 'leite', requestId: 'abcdefghijklmnop' }, null);
		const list = apiAddItem(app.grocery, { text: 'leite', requestId: 'abcdefghijklmnop' }, null);
		expect(list.items.filter((i) => i.name === 'Leite')).toHaveLength(1);
		expect(list.items[0]!.quantity).toBeNull();
	});

	it('refuses a bad add', () => {
		expect(refusal(() => apiAddItem(app.grocery, [], null)).status).toBe(400);
		expect(refusal(() => apiAddItem(app.grocery, { text: '  ' }, null)).status).toBe(400);
		expect(refusal(() => apiAddItem(app.grocery, { text: 'x'.repeat(201) }, null)).status).toBe(400);
		expect(refusal(() => apiAddItem(app.grocery, { text: 'leite', requestId: 'short' }, null)).status).toBe(400);
	});

	it('checks off and unchecks by key, and names who checked it', () => {
		const key = apiAddItem(app.grocery, { text: 'leite' }, null).items[0]!.key;
		let item = apiCheckItem(app.grocery, { key, checked: true }, 'Voice').items[0]!;
		expect(item).toMatchObject({ checked: true, checkedBy: 'Voice' });
		item = apiCheckItem(app.grocery, { key, checked: false }, 'Voice').items[0]!;
		expect(item).toMatchObject({ checked: false, checkedBy: null });
	});

	it('refuses a check of an unknown key, or without a boolean', () => {
		expect(refusal(() => apiCheckItem(app.grocery, { key: 'nada', checked: true }, null)).status).toBe(404);
		const key = apiAddItem(app.grocery, { text: 'leite' }, null).items[0]!.key;
		expect(refusal(() => apiCheckItem(app.grocery, { key, checked: 'yes' }, null)).status).toBe(400);
	});

	it('names the recipes of an item from a CRLF recipe', () => {
		const r = app.index.bySlug(SOPA)!;
		const keys = r.ingredientGroups.flatMap((g) => g.lines.flatMap((l) => (l.parsed ? [ingredientKey(l.parsed.name, l.parsed.unit)] : [])));
		app.grocery.apply({ op: 'setRecipe', slug: SOPA, scale: 1, keys }, null);
		const list = apiList(app.grocery);
		expect(list.items.length).toBeGreaterThan(0);
		for (const i of list.items) expect(i.recipes).toEqual(['Sopa de legumes']);
	});
});

describe('list: the pantry fields (#33)', () => {
	function storeWith(text: string): GroceryStore {
		const options = ingredientParserOptions(app.settings);
		return new GroceryStore(openDatabase(':memory:'), app.settings, app.index, undefined, { lines: () => parsePantry(text, options) });
	}

	it('keeps every item and adds covered, the amount to buy and the unit warning', () => {
		const store = storeWith('- Sal\n- *200 g* arroz\n- *1 l* azeite\n');
		for (const text of ['1 kg arroz', 'sal', '2 c. sopa azeite', 'batatas', 'pimenta']) store.apply({ op: 'add', text }, null);
		store.apply({ op: 'buyAnyway', key: ingredientKey('pimenta', ''), on: true }, null);
		const byName = (name: string) => apiList(store).items.find((i) => i.name === name);
		expect(apiList(store).items).toHaveLength(5);
		expect(byName('Arroz')).toMatchObject({ covered: false, toBuyQuantity: 0.8, toBuyAmount: '0,8 kg', pantryUnitWarning: false, amount: '1 kg' });
		expect(byName('Sal')).toMatchObject({ covered: true, toBuyQuantity: null, toBuyAmount: '', pantryUnitWarning: false });
		// 2 c. sopa and 1 l are both volumes now (a spoon is 15 ml, #130), so the pantry covers it with no unit warning.
		expect(byName('Azeite')).toMatchObject({ covered: true, toBuyQuantity: null, toBuyAmount: '', pantryUnitWarning: false });
		expect(byName('Batatas')).toMatchObject({ covered: false, toBuyQuantity: null, toBuyAmount: '', pantryUnitWarning: false });
		// Not in the pantry, so buy anyway changes nothing here.
		expect(byName('Pimenta')).toMatchObject({ covered: false });
	});

	it('is not covered while the reader chose buy anyway', () => {
		const store = storeWith('- Sal\n');
		store.apply({ op: 'add', text: 'sal' }, null);
		store.apply({ op: 'buyAnyway', key: ingredientKey('sal', ''), on: true }, null);
		expect(apiList(store).items[0]).toMatchObject({ covered: false, pantryUnitWarning: false });
	});
});

describe('plan', () => {
	function addMeal(date: string, mealTypeId: number, slug: string | null, label: string | null = null): void {
		app.plan.apply({ op: 'addEntry', date, mealTypeId, slug, label, scale: 1 }, null);
	}

	it('answers today and the next 6 days by default, with windows and links', () => {
		const [lunch, dinner] = app.plan.mealTypes();
		addMeal('2026-11-29', lunch!.id, SOPA);
		addMeal('2026-12-05', dinner!.id, null, 'Pizza');
		addMeal('2026-12-06', dinner!.id, null, 'Too late');
		app.plan.apply({ op: 'setWindow', date: '2026-11-29', mealTypeId: lunch!.id, window: { kind: 'home', start: 13 * 60, end: 14 * 60 + 30 } }, null);
		app.plan.apply({ op: 'setWindow', date: '2026-12-05', mealTypeId: dinner!.id, window: { kind: 'away' } }, null);

		const plan = apiPlan(app.plan, {}, ORIGIN, '2026-11-29');
		expect(plan).toMatchObject({ locale: 'pt-PT', from: '2026-11-29', to: '2026-12-05' });
		expect(plan.meals).toEqual([
			expect.objectContaining({
				date: '2026-11-29',
				mealType: lunch!.name,
				title: 'Sopa de legumes',
				recipe: { title: 'Sopa de legumes', slug: SOPA, url: `${ORIGIN}/recipes/${SOPA}` },
				time: { start: '13:00', end: '14:30' },
				away: false,
				leftovers: false
			}),
			expect.objectContaining({ date: '2026-12-05', title: 'Pizza', recipe: null, time: null, away: true })
		]);
	});

	it('leaves out the unscheduled queue', () => {
		app.plan.apply({ op: 'addEntry', date: null, mealTypeId: null, slug: SOPA, label: null, scale: 1 }, null);
		expect(apiPlan(app.plan, {}, ORIGIN, '2026-11-29').meals).toEqual([]);
	});

	it('refuses a bad range', () => {
		expect(refusal(() => apiPlan(app.plan, { from: '2026-13-01' }, ORIGIN)).status).toBe(400);
		expect(refusal(() => apiPlan(app.plan, { from: '2026-11-29', to: '2026-11-28' }, ORIGIN)).status).toBe(400);
		expect(refusal(() => apiPlan(app.plan, { from: '2026-01-01', to: '2026-12-31' }, ORIGIN)).message).toContain(String(MAX_PLAN_DAYS));
		expect(apiPlan(app.plan, { from: '2026-01-01', to: '2026-04-02' }, ORIGIN).to).toBe('2026-04-02');
	});
});

describe('plan writes (#125)', () => {
	const DAY = '2026-11-30';
	const NEXT_DAY = '2026-12-01';
	const day = (from: string, to = from) => apiPlan(app.plan, { from, to }, ORIGIN, from).meals;

	it('adds a recipe meal; the meal type name ignores case and accents', () => {
		const events: number[] = [];
		app.plan.subscribe((r) => events.push(r));
		const { meal } = apiAddMeal(app.plan, { date: DAY, mealType: 'aLmOcO', recipe: SOPA, scale: 2 }, 'Home Assistant', ORIGIN);
		expect(meal).toEqual({
			id: expect.any(Number),
			date: DAY,
			mealType: 'Almoço',
			title: 'Sopa de legumes',
			recipe: { title: 'Sopa de legumes', slug: SOPA, url: `${ORIGIN}/recipes/${SOPA}` },
			leftovers: false,
			time: null,
			away: false,
			servingsScale: 2,
			onList: false
		});
		expect(day(DAY)).toEqual([meal]);
		// The same notification as a UI change, which the SSE stream sends.
		expect(events.length).toBeGreaterThan(0);
		expect(app.plan.entryView(meal!.id)).toMatchObject({ scale: 2 });
	});

	it('adds a custom meal without a meal type', () => {
		const { meal } = apiAddMeal(app.plan, { date: DAY, label: '  Pizza fora ' }, null, ORIGIN);
		expect(meal).toMatchObject({ title: 'Pizza fora', recipe: null, mealType: null, servingsScale: 1 });
	});

	it('adds Redom portions, and the leftovers meal appears in the plan', () => {
		const { meal } = apiAddMeal(app.plan, { date: DAY, mealType: 'Almoço', recipe: SOPA, redomPortions: 2 }, null, ORIGIN);
		const meals = day(DAY, NEXT_DAY);
		expect(meals.filter((m) => m.leftovers)).toHaveLength(1);
		expect(meals.find((m) => m.id === meal!.id)).toMatchObject({ leftovers: false });
		expect(app.plan.entryView(meal!.id)!.redomPortions).toBe(2);
	});

	it('refuses a bad add and writes nothing', () => {
		const add = (body: unknown) => refusal(() => apiAddMeal(app.plan, body, null, ORIGIN));
		expect(add([]).status).toBe(400);
		expect(add({ recipe: SOPA }).status).toBe(400);
		expect(add({ date: '2026-13-01', recipe: SOPA }).status).toBe(400);
		expect(add({ date: DAY }).status).toBe(400);
		expect(add({ date: DAY, recipe: SOPA, label: 'x' }).status).toBe(400);
		expect(add({ date: DAY, label: '  ' }).status).toBe(400);
		expect(add({ date: DAY, label: 'x'.repeat(201) }).status).toBe(400);
		expect(add({ date: DAY, label: 'Pizza', redomPortions: 2 }).status).toBe(400);
		expect(add({ date: DAY, recipe: SOPA, redomPortions: 0 }).status).toBe(400);
		expect(add({ date: DAY, recipe: SOPA, redomPortions: 101 }).status).toBe(400);
		expect(add({ date: DAY, recipe: SOPA, scale: 0 }).status).toBe(400);
		expect(add({ date: DAY, recipe: SOPA, requestId: 'short' }).status).toBe(400);
		const type = add({ date: DAY, recipe: SOPA, mealType: 'Brunch' });
		expect(type.status).toBe(400);
		expect(type.message).toContain('Almoço');
		expect(type.message).toContain('Jantar');
		expect(add({ date: DAY, recipe: 'nada' })).toEqual({ status: 404, message: 'Recipe not found.' });
		expect(app.plan.range('2026-01-01', '2026-12-31').entries).toHaveLength(0);
	});

	it('adds the meal and its Redom portions in one transaction (#169)', () => {
		// Make the leftovers fail: nothing of the meal may stay.
		const store = app.plan as unknown as { insertLeftovers: () => void };
		const spy = vi.spyOn(store, 'insertLeftovers').mockImplementation(() => {
			throw new Error('disk full');
		});
		try {
			const body = { date: DAY, recipe: SOPA, redomPortions: 2, requestId: 'abcdefghijklmnop' };
			expect(() => apiAddMeal(app.plan, body, null, ORIGIN)).toThrow('disk full');
			expect(app.plan.range('2026-01-01', '2026-12-31').entries).toHaveLength(0);
			// The request id was not claimed: a retry adds the meal.
			spy.mockRestore();
			expect(apiAddMeal(app.plan, body, null, ORIGIN).meal).not.toBeNull();
			expect(app.plan.range('2026-01-01', '2026-12-31').entries).toHaveLength(2);
		} finally {
			spy.mockRestore();
		}
	});

	it('adds once per requestId, and answers a replay with no meal', () => {
		const body = { date: DAY, recipe: SOPA, redomPortions: 2, requestId: 'abcdefghijklmnop' };
		expect(apiAddMeal(app.plan, body, null, ORIGIN).meal).not.toBeNull();
		expect(apiAddMeal(app.plan, body, null, ORIGIN)).toEqual({ meal: null });
		expect(app.plan.range('2026-11-01', '2026-12-31').entries.filter((e) => e.leftoversOf === null)).toHaveLength(1);
	});

	it('moves a meal to another date and meal type, and its leftovers follow', () => {
		const { meal } = apiAddMeal(app.plan, { date: DAY, mealType: 'Almoço', recipe: SOPA, redomPortions: 2 }, null, ORIGIN);
		const leftoversDate = () => day('2026-11-01', '2026-12-31').find((m) => m.leftovers)!.date;
		expect(leftoversDate()).toBe(DAY);

		const moved = apiMoveMeal(app.plan, { id: meal!.id, date: NEXT_DAY, mealType: 'jantar' }, 'Voice', ORIGIN);
		expect(moved.meal).toMatchObject({ id: meal!.id, date: NEXT_DAY, mealType: 'Jantar', title: 'Sopa de legumes' });
		// The leftovers are placed again after the meal: the next day's first free slot.
		expect(leftoversDate()).toBe('2026-12-02');

		// Without "mealType" the meal has none.
		expect(apiMoveMeal(app.plan, { id: meal!.id, date: DAY }, null, ORIGIN).meal).toMatchObject({ date: DAY, mealType: null });
	});

	it('refuses a bad move', () => {
		expect(refusal(() => apiMoveMeal(app.plan, { id: 999, date: DAY }, null, ORIGIN))).toEqual({
			status: 404,
			message: 'No meal in the plan has this id.'
		});
		const { meal } = apiAddMeal(app.plan, { date: DAY, label: 'Pizza' }, null, ORIGIN);
		expect(refusal(() => apiMoveMeal(app.plan, { id: 'x', date: DAY }, null, ORIGIN)).status).toBe(400);
		expect(refusal(() => apiMoveMeal(app.plan, { id: meal!.id }, null, ORIGIN)).status).toBe(400);
		expect(refusal(() => apiMoveMeal(app.plan, { id: meal!.id, date: DAY, mealType: 'Brunch' }, null, ORIGIN)).status).toBe(400);
		expect(day(DAY)).toHaveLength(1);
	});

	it('removes a meal with its leftovers and its rows on the shopping list', () => {
		const { meal } = apiAddMeal(app.plan, { date: DAY, mealType: 'Almoço', recipe: SOPA, redomPortions: 2 }, null, ORIGIN);
		app.plan.apply({ op: 'addToList', from: DAY, to: DAY }, null);
		expect(app.grocery.list().items.length).toBeGreaterThan(0);
		expect(day(DAY, NEXT_DAY)).toHaveLength(2);

		const answer = apiRemoveMeal(app.plan, { id: meal!.id }, null);
		expect(answer).toEqual({ removed: { id: meal!.id, title: 'Sopa de legumes', date: DAY } });
		expect(day(DAY, NEXT_DAY)).toEqual([]);
		expect(app.grocery.list().items).toEqual([]);
	});

	it('refuses to remove an unknown meal', () => {
		expect(refusal(() => apiRemoveMeal(app.plan, { id: 999 }, null))).toEqual({ status: 404, message: 'No meal in the plan has this id.' });
		expect(refusal(() => apiRemoveMeal(app.plan, {}, null)).status).toBe(400);
	});
});

describe('recipes', () => {
	const slugs = (r: { recipes: { slug: string }[] }) => r.recipes.map((x) => x.slug);

	it('lists every recipe by title without a search, with the shape of the contract', () => {
		const r = apiRecipes(app.index, {}, ORIGIN, 'pt-PT');
		expect(r.locale).toBe('pt-PT');
		expect(r.total).toBe(5);
		expect(r.recipes).toHaveLength(5);
		expect(r.recipes.find((x) => x.slug === SOPA)).toMatchObject({
			title: 'Sopa de legumes',
			url: `${ORIGIN}/recipes/${SOPA}`,
			tags: ['Food', 'Vegan'],
			servings: 6,
			totalTime: 45
		});
		expect(r.recipes.find((x) => x.slug === SOPA)!.ingredients).toContain('cenoura');
	});

	it('searches with the recipes-page syntax', () => {
		expect(slugs(apiRecipes(app.index, { q: 'sopa' }, ORIGIN, 'pt-PT'))).toEqual([SOPA]);
		expect(slugs(apiRecipes(app.index, { q: 'SÓPA' }, ORIGIN, 'pt-PT'))).toEqual([SOPA]);
		expect(slugs(apiRecipes(app.index, { q: 'ing:cenoura' }, ORIGIN, 'pt-PT'))).toEqual([SOPA]);
		expect(slugs(apiRecipes(app.index, { q: '"grão de bico"' }, ORIGIN, 'pt-PT'))).toEqual([]);
	});

	it('filters by a whole tag, ignoring case and accents', () => {
		expect(slugs(apiRecipes(app.index, { tags: ['vegan'] }, ORIGIN, 'pt-PT'))).toEqual(['arroz-de-tomate-com-ovo', SOPA]);
		expect(slugs(apiRecipes(app.index, { tags: ['VEG'] }, ORIGIN, 'pt-PT'))).toEqual([]);
		expect(slugs(apiRecipes(app.index, { tags: ['Fish'] }, ORIGIN, 'pt-PT'))).toEqual(['salada-de-grao-e-atum']);
	});

	it('filters by ingredient, and ANDs every condition', () => {
		expect(slugs(apiRecipes(app.index, { ingredients: ['CENOURA'] }, ORIGIN, 'pt-PT'))).toEqual([SOPA]);
		expect(slugs(apiRecipes(app.index, { ingredients: ['cenoura', 'batatas'] }, ORIGIN, 'pt-PT'))).toEqual([SOPA]);
		expect(slugs(apiRecipes(app.index, { ingredients: ['cenoura', 'atum'] }, ORIGIN, 'pt-PT'))).toEqual([]);
		expect(slugs(apiRecipes(app.index, { q: 'sopa', tags: ['Food'], ingredients: ['água'] }, ORIGIN, 'pt-PT'))).toEqual([SOPA]);
		expect(slugs(apiRecipes(app.index, { q: 'sopa', tags: ['Fish'] }, ORIGIN, 'pt-PT'))).toEqual([]);
		// An ingredient condition does not match a title.
		expect(slugs(apiRecipes(app.index, { ingredients: ['sopa'] }, ORIGIN, 'pt-PT'))).toEqual([]);
	});

	it('counts the matches before the limit', () => {
		const r = apiRecipes(app.index, { tags: ['Food'], limit: 1 }, ORIGIN, 'pt-PT');
		expect(r.total).toBeGreaterThan(1);
		expect(r.recipes).toHaveLength(1);
		expect(apiRecipes(app.index, { limit: '2' }, ORIGIN, 'pt-PT').recipes).toHaveLength(2);
	});

	it('refuses a bad limit or a bad condition', () => {
		for (const limit of [0, 101, 1.5, -1, 'x', '', '1.5', true, []]) {
			expect(refusal(() => apiRecipes(app.index, { limit }, ORIGIN, 'pt-PT')).status).toBe(400);
		}
		expect(refusal(() => apiRecipes(app.index, { q: 5 }, ORIGIN, 'pt-PT')).status).toBe(400);
		expect(refusal(() => apiRecipes(app.index, { tags: 'Food' }, ORIGIN, 'pt-PT')).status).toBe(400);
		expect(refusal(() => apiRecipes(app.index, { tags: [1] }, ORIGIN, 'pt-PT')).status).toBe(400);
		expect(refusal(() => apiRecipes(app.index, { ingredients: {} }, ORIGIN, 'pt-PT')).status).toBe(400);
	});

	it('puts a title match before an ingredient match', async () => {
		const ctx = await startNotesApp({
			'A Sopa de ovo.md': note(['- *1* ovo']),
			'Arroz.md': note(['- *1* ovo', '- *1* sopa instantânea']),
			'Ovos mexidos.md': note(['- *2* ovos'])
		});
		try {
			expect(slugs(apiRecipes(ctx.app.index, { q: 'ovo' }, ORIGIN, 'pt-PT'))).toEqual(['a-sopa-de-ovo', 'ovos-mexidos', 'arroz']);
			expect(slugs(apiRecipes(ctx.app.index, { q: 'sopa' }, ORIGIN, 'pt-PT'))).toEqual(['a-sopa-de-ovo', 'arroz']);
			expect(slugs(apiRecipes(ctx.app.index, { q: 'ing:ovo' }, ORIGIN, 'pt-PT'))).toEqual(['a-sopa-de-ovo', 'arroz', 'ovos-mexidos']);
			expect(slugs(apiRecipes(ctx.app.index, { q: 'ovo sopa' }, ORIGIN, 'pt-PT'))).toEqual(['a-sopa-de-ovo', 'arroz']);
			// Title matches first: "ovos" is in a title of one recipe, in an ingredient of the others.
			expect(slugs(apiRecipes(ctx.app.index, { q: 'ovos' }, ORIGIN, 'pt-PT'))).toEqual(['ovos-mexidos']);
		} finally {
			await ctx.cleanup();
		}
	});

	it('reads one recipe, with its Markdown as it is', () => {
		const r = apiRecipe(app.index, SOPA, ORIGIN, 'pt-PT');
		expect(r).toMatchObject({
			locale: 'pt-PT',
			title: 'Sopa de legumes',
			slug: SOPA,
			url: `${ORIGIN}/recipes/${SOPA}`,
			tags: ['Food', 'Vegan'],
			servings: 6,
			times: { total: 45 },
			favorite: false
		});
		expect(r.ingredientGroups).toHaveLength(1);
		const items = r.ingredientGroups[0]!.items;
		expect(items).toHaveLength(7);
		expect(items[4]).toMatchObject({ quantity: 1.5, unit: 'l', name: 'água', recipe: null });
		expect(items[0]!.text).toContain('batatas');
		expect(r.instructionGroups).toHaveLength(1);
		expect(r.instructionGroups[0]!.steps).toHaveLength(3);
		expect(r.instructionGroups[0]!.steps[0]).toContain('Descasque');
		expect(r.method).not.toContain('\r');
		expect(r.notes).toContain('## Notas');
		expect(JSON.stringify(r)).not.toContain('\\r');
		expect(r).not.toHaveProperty('path');
	});

	it('resolves a recipe reference to the recipe, and leaves an unknown one null', async () => {
		const ctx = await startNotesApp({
			'Molhos/Molho holandês.md': note(['- *3* gemas']),
			'Prato.md': note(['- *½* [[Molho holandês]]', '- *1* [[Não existe]]', '- *2* ovos'])
		});
		try {
			const items = apiRecipe(ctx.app.index, 'prato', ORIGIN, 'pt-PT').ingredientGroups[0]!.items;
			expect(items[0]!.recipe).toEqual({ title: 'Molho holandês', slug: 'molhos-molho-holandes', url: `${ORIGIN}/recipes/molhos-molho-holandes` });
			expect(items[1]!.recipe).toBeNull();
			expect(items[2]!.recipe).toBeNull();
		} finally {
			await ctx.cleanup();
		}
	});

	it('refuses an unknown slug with 404', () => {
		expect(refusal(() => apiRecipe(app.index, 'nao-existe', ORIGIN, 'pt-PT'))).toEqual({ status: 404, message: 'No recipe has this slug.' });
	});
});

describe('list: add a recipe and a planned range (#125)', () => {
	const names = (list: { items: { name: string }[] }) => list.items.map((i) => i.name);

	it('adds every line but the staples, and the staples with includeStaples', () => {
		const list = apiAddRecipeToList(app.grocery, app.index, { recipe: SOPA }, 'Assistant', 'pt-PT');
		expect(names(list)).toContain('Cenoura');
		expect(names(list)).not.toContain('Sal');
		expect(list.items.every((i) => i.recipes.includes('Sopa de legumes'))).toBe(true);
		const all = apiAddRecipeToList(app.grocery, app.index, { recipe: SOPA, includeStaples: true }, 'Assistant', 'pt-PT');
		expect(names(all)).toContain('Sal');
		// Water is a staple too.
		expect(names(list)).not.toContain('Água');
		expect(names(all)).toContain('Água');
		expect(all.items).toHaveLength(7);
		expect(list.items.length).toBeLessThan(7);
	});

	it('replaces the recipe rows at another scale and does not add them twice', () => {
		const one = apiAddRecipeToList(app.grocery, app.index, { recipe: SOPA, scale: 1 }, null, 'pt-PT');
		const two = apiAddRecipeToList(app.grocery, app.index, { recipe: SOPA, scale: 2 }, null, 'pt-PT');
		expect(two.items).toHaveLength(one.items.length);
		const carrots = (l: typeof one) => l.items.find((i) => i.name === 'Cenoura')!.quantity;
		expect(carrots(two)).toBe(carrots(one)! * 2);
	});

	it('records the token name as the user, through the same store op as the UI', () => {
		const spy = vi.spyOn(app.grocery, 'apply');
		apiAddRecipeToList(app.grocery, app.index, { recipe: SOPA, scale: 2 }, 'Assistant', 'pt-PT');
		expect(spy).toHaveBeenCalledWith(expect.objectContaining({ op: 'setRecipe', slug: SOPA, scale: 2 }), 'Assistant');
	});

	it('refuses an unknown slug, a bad scale and a bad body', () => {
		const add = (input: unknown) => refusal(() => apiAddRecipeToList(app.grocery, app.index, input, null, 'pt-PT'));
		expect(add({ recipe: 'nao-existe' })).toEqual({ status: 404, message: 'No recipe has this slug.' });
		expect(add({ recipe: SOPA, scale: 0 }).status).toBe(400);
		expect(add({ recipe: SOPA, scale: 'x' }).status).toBe(400);
		expect(add({ recipe: SOPA, includeStaples: 'yes' }).status).toBe(400);
		expect(add({}).status).toBe(400);
		expect(add([]).status).toBe(400);
		expect(apiList(app.grocery).items).toHaveLength(0);
	});

	it('adds the planned meals of a range and answers the skipped ones', () => {
		app.plan.apply({ op: 'addEntry', date: '2026-11-30', mealTypeId: null, slug: SOPA, label: null, scale: 1 }, null);
		app.plan.apply({ op: 'addEntry', date: '2026-12-20', mealTypeId: null, slug: SOPA, label: null, scale: 1 }, null);
		const list = apiAddPlanToList(app.plan, app.grocery, { from: '2026-11-30', to: '2026-12-02' }, 'Assistant');
		expect(list.skipped).toEqual([]);
		expect(names(list)).toContain('Cenoura');
		expect(list.items.find((i) => i.name === 'Cenoura')!.recipes).toEqual(['Sopa de legumes']);
		// The meal outside the range is not on the list.
		expect(app.plan.range('2026-12-20', '2026-12-20').entries[0]!.onList).toBe(false);
	});

	it('refuses a bad range', () => {
		const add = (input: unknown) => refusal(() => apiAddPlanToList(app.plan, app.grocery, input, null));
		expect(add({ from: '2026-12-02', to: '2026-11-30' }).status).toBe(400);
		expect(add({ from: '2026-11-30' }).status).toBe(400);
		expect(add({ from: 'hoje', to: '2026-11-30' }).status).toBe(400);
		expect(add({ from: '2026-01-01', to: '2026-12-31' }).message).toContain(`${MAX_PLAN_DAYS}`);
	});

	it('answers 404 with the featureOff code when the plan is off', async () => {
		expect(() => requireApiFeature(allFeaturesOn(), 'plan')).not.toThrow();
		const e = (() => {
			try {
				requireApiFeature({ ...allFeaturesOn(), plan: false }, 'plan');
			} catch (err) {
				return err;
			}
		})();
		expect(e).toBeInstanceOf(ApiError);
		const res = await apiRoute(
			{
				locals: { apiToken: { canWrite: true }, userId: 'Assistant' },
				request: new Request('http://x/api/v1/list/plan', { method: 'POST', body: '{}' })
			} as never,
			() => requireApiFeature({ ...allFeaturesOn(), plan: false }, 'plan')
		);
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ message: FEATURE_OFF_MESSAGE, code: 'featureOff' });
	});
});

describe('pantry (#125)', () => {
	const LF = '# Despensa\n\n- Azeite\n\n## Congelador\n\n- *500 g* arroz\n';
	const CRLF = LF.replace(/\n/g, '\r\n');
	let ctx: Awaited<ReturnType<typeof startNotesApp>>;
	let file: string;

	async function start(text: string): Promise<void> {
		ctx = await startNotesApp({ 'Nota.md': note(['- *1* ovo']) });
		file = join(ctx.dir, 'pantry.md');
		await writeFile(file, text);
		await ctx.app.pantry.reload();
	}

	afterEach(() => ctx?.cleanup());

	const add = (input: unknown) => apiAddPantryItem(ctx.app.pantry, ctx.app.grocery, input, 'pt-PT');
	const remove = (input: unknown) => apiRemovePantryItem(ctx.app.pantry, ctx.app.grocery, input, 'pt-PT');
	async function refused(run: () => Promise<unknown>): Promise<{ status: number; message: string }> {
		try {
			await run();
		} catch (e) {
			if (e instanceof ApiError) return { status: e.status, message: e.message };
			throw e;
		}
		throw new Error('not refused');
	}

	it('reads the groups with headings, line numbers, text and amounts', async () => {
		await start(LF);
		expect(await apiPantry(ctx.app.pantry, 'pt-PT')).toEqual({
			locale: 'pt-PT',
			exists: true,
			groups: [
				{ heading: null, items: [{ line: 2, text: '- Azeite', amount: null, name: 'Azeite' }] },
				{ heading: 'Congelador', items: [{ line: 6, text: '- *500 g* arroz', amount: '500 g', name: 'arroz' }] }
			]
		});
	});

	it.each([
		['LF', LF],
		['CRLF', LF.replace(/\r?\n/g, '\r\n')]
	])('refuses a line that moved, also when its text is elsewhere in the note (#200, %s)', async (_eol, text) => {
		await start(text);
		for (const line of [0, 3, 5, 7, 99]) {
			expect(await refused(() => remove({ line, text: '- *500 g* arroz' }))).toMatchObject({ status: 409 });
		}
		expect(await readFile(file, 'utf8')).toBe(text);
		await remove({ line: 6, text: '- *500 g* arroz' });
		expect(await readFile(file, 'utf8')).not.toContain('arroz');
	});

	it('reads a missing pantry.md as empty, and the first add creates it', async () => {
		ctx = await startNotesApp({ 'Nota.md': note(['- *1* ovo']) });
		file = join(ctx.dir, 'pantry.md');
		expect((await apiPantry(ctx.app.pantry, 'pt-PT')).exists).toBe(false);
		const after = await add({ text: 'sal' });
		expect(after.exists).toBe(true);
		expect(after.groups[0]!.items.map((i) => i.text)).toEqual(['- sal']);
	});

	it('adds to a group by title in another case, without accents', async () => {
		await start(LF);
		const after = await add({ text: '*1 kg* ervilhas', group: 'CONGELADÓR' });
		expect(after.groups[1]!.items.map((i) => i.text)).toEqual(['- *500 g* arroz', '- *1 kg* ervilhas']);
		expect(await readFile(file, 'utf8')).toBe(`${LF}- *1 kg* ervilhas\n`);
	});

	it('adds without a group to the items without a group', async () => {
		await start(LF);
		const after = await add({ text: 'sal' });
		expect(after.groups[0]!.items.map((i) => i.text)).toEqual(['- Azeite', '- sal']);
		expect(after.groups[1]!.items).toHaveLength(1);
	});

	it('refuses an unknown group, a bad text and a bad body, and changes nothing', async () => {
		await start(LF);
		const unknown = await refused(() => add({ text: 'sal', group: 'Garagem' }));
		expect(unknown.status).toBe(400);
		expect(unknown.message).toContain('"Congelador"');
		expect((await refused(() => add({ text: '  ' }))).status).toBe(400);
		expect((await refused(() => add({ text: 'x'.repeat(201) }))).status).toBe(400);
		expect((await refused(() => add({ text: 'a\nb' }))).status).toBe(400);
		expect((await refused(() => add({ text: 'sal', group: 5 }))).status).toBe(400);
		expect((await refused(() => add([]))).status).toBe(400);
		expect(await readFile(file, 'utf8')).toBe(LF);
	});

	it('removes a line with the right text', async () => {
		await start(LF);
		const after = await remove({ line: 6, text: '- *500 g* arroz' });
		expect(after.groups[1]!.items).toEqual([]);
		expect(await readFile(file, 'utf8')).toBe('# Despensa\n\n- Azeite\n\n## Congelador\n\n');
	});

	it('answers 409 for a stale text and leaves the file byte for byte', async () => {
		await start(LF);
		const before = await readFile(file);
		const stale = await refused(() => remove({ line: 6, text: '- *400 g* arroz' }));
		expect(stale).toEqual({ status: 409, message: 'The pantry changed since it was read. Read it again.' });
		expect((await refused(() => remove({ line: 99, text: '- arroz' }))).status).toBe(409);
		expect((await refused(() => remove({ line: 4, text: '## Congelador' }))).status).toBe(400);
		expect((await refused(() => remove({ line: -1, text: '- x' }))).status).toBe(400);
		expect((await refused(() => remove({ line: 6 }))).status).toBe(400);
		expect((await readFile(file)).equals(before)).toBe(true);
	});

	it('keeps CRLF after an add and a remove', async () => {
		await start(CRLF);
		await add({ text: 'sal', group: 'congelador' });
		expect(await readFile(file, 'utf8')).toBe(`${CRLF}- sal\r\n`);
		await remove({ line: 2, text: '- Azeite' });
		const text = await readFile(file, 'utf8');
		expect(text).toBe('# Despensa\r\n\r\n\r\n## Congelador\r\n\r\n- *500 g* arroz\r\n- sal\r\n');
		expect(text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
	});

	it('tells the list subscribers about a change', async () => {
		await start(LF);
		const revisions: number[] = [];
		ctx.app.grocery.subscribe((r) => revisions.push(r));
		await add({ text: 'sal' });
		expect(revisions.length).toBeGreaterThan(0);
	});
});
