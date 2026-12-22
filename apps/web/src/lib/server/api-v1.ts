/**
 * The token API (#40), version 1: the shapes and the operations that the REST
 * routes below `/api/v1/` and the MCP tools (`/mcp`) share. Both call the same
 * stores through these functions, never each other over HTTP.
 *
 * The shapes here are a public contract, documented in `docs/api.md`. The
 * internal `/api/list` and `/api/plan` answers can change; these do not change
 * without a new version.
 *
 * - The list: read (all, or one shop's items, #138), add a manual item, check off, uncheck;
 *   add a recipe or a planned date range (#125).
 * - The plan: read a date range; add, move and remove a meal (#125).
 * - Recipes: search (title, tag, ingredient) and read one (#125).
 * - The pantry: read, add a line, remove a line (#125). Writes use `PantryStore.applyPage`.
 */
import {
	addDays,
	capitalizeFirst,
	foldForCategory,
	foldForSearch,
	formatGroceryAmount,
	isPlanDate,
	matchesSearch,
	PantryWriteError,
	parseSearch,
	searchRank,
	stapleKeys,
	todayPlanDate,
	type PantryGroup,
	type SearchTerm,
	type TimeWindow
} from '@dishdown/core';
import type { Feature, FeatureFlags } from '#lib/feature-types.ts';
import type { GroceryOp } from '#lib/grocery-types.ts';
import { MAX_LABEL, type PlanOp } from '#lib/plan-types.ts';
import { parseRequestId, REQUEST_ID_MESSAGE } from '#lib/request-id.ts';
import { isScaleInRange, SCALE_RANGE_MESSAGE } from '#lib/scale-range.ts';
import { ListOpError, recipeLines, type GroceryStore } from './grocery-store.ts';
import type { PantryStore } from './pantry-store.ts';
import { PlanOpError, type PlanStore } from './plan-store.ts';
import type { IndexedRecipe, RecipeIndex } from './recipe-index.ts';
import { expandedLinesOf } from './recipe-refs.ts';

/** The longest plan range one request reads. */
export const MAX_PLAN_DAYS = 92;
/** The range without `from` and `to`: today and the next 6 days. */
export const DEFAULT_PLAN_DAYS = 7;
const MAX_ITEM_TEXT = 200;
/** The most recipes one search answers. */
export const MAX_RECIPE_LIMIT = 100;
export const DEFAULT_RECIPE_LIMIT = 20;

export interface ApiListItem {
	/** The item's key: what `check` takes. Stable while the item is on the list. */
	key: string;
	/** "Batatas": the name, with a capital first letter. */
	name: string;
	/** "2 kg", or "" without an amount. In the household's locale. */
	amount: string;
	/** "2 kg batatas", or the name alone: one line for a to-do list. */
	text: string;
	quantity: number | null;
	unit: string;
	/** The grocery aisle ("hortifruticolas", "produce", ...), or "" when unknown. */
	category: string;
	checked: boolean;
	/** Who checked it off (a user id or an API token name), else null. */
	checkedBy: string | null;
	/** The titles of the recipes that need it. Empty for an item typed on the list. */
	recipes: string[];
	/** pantry.md (#33) has it, so it is not to buy (false while a reader chose "buy anyway"). */
	covered: boolean;
	/** pantry.md has part of it: what is left to buy, in `unit`. Else null. */
	toBuyQuantity: number | null;
	/** `toBuyQuantity` as `amount` writes it ("0,8 kg"), or "". */
	toBuyAmount: string;
	/** pantry.md has it in a unit that does not convert, so nothing was subtracted. */
	pantryUnitWarning: boolean;
	/** The shop to buy it at (#138), or null when the household has no shops. */
	shop: string | null;
}

export interface ApiList {
	locale: string;
	/** The household's shops (#138), the default first; empty without shops. */
	shops: string[];
	/** With a shop filter: the shop whose items `items` holds. Else null. */
	shop: string | null;
	items: ApiListItem[];
	/** Changes with every change to the list. */
	revision: number;
}

export interface ApiMeal {
	id: number;
	date: string;
	/** The meal type's name ("Almoço"), or null for a meal without one. */
	mealType: string | null;
	/** The recipe title, or the label of a custom meal. */
	title: string;
	/** Null for a custom meal (a label only). */
	recipe: { title: string; slug: string | null; url: string | null } | null;
	/** True for Redom leftovers of an earlier meal. */
	leftovers: boolean;
	/** The day's time window for this meal type ("13:00" to "14:30"), or null. */
	time: { start: string; end: string } | null;
	/** True when the day's window for this meal type is "not at home". */
	away: boolean;
	servingsScale: number;
	onList: boolean;
}

export interface ApiPlan {
	locale: string;
	from: string;
	to: string;
	mealTypes: { id: number; name: string }[];
	meals: ApiMeal[];
}

/** A request the API refuses, with an English message. */
export class ApiError extends Error {
	override name = 'ApiError';
	constructor(
		readonly status: 400 | 404 | 409 | 410,
		message: string,
		/** Set for a feature that is turned off (#124): the answer carries it as `code`. */
		readonly code?: 'featureOff'
	) {
		super(message);
	}
}

/** The message of a feature that is turned off, the same as `handle` answers. */
export const FEATURE_OFF_MESSAGE = 'This feature is turned off in Settings.';

/** Throws the 404 "featureOff" when `feature` is off: for an endpoint that needs a second feature than its path names. */
export function requireApiFeature(flags: FeatureFlags, feature: Feature): void {
	if (!flags[feature]) throw new ApiError(404, FEATURE_OFF_MESSAGE, 'featureOff');
}

/** The shop a filter names (case and accents folded), or a 400. */
function shopFilter(shops: readonly string[], value: unknown): string {
	if (typeof value !== 'string' || value.trim() === '') throw new ApiError(400, '"shop" must be the name of a shop of the list.');
	const key = foldForCategory(value);
	const shop = shops.find((s) => foldForCategory(s) === key);
	if (!shop) throw new ApiError(400, `There is no shop named "${value.trim()}". The shops are in "shops".`);
	return shop;
}

/** The list; with `shop` (#138), only the items to buy at that shop. */
export function apiList(grocery: GroceryStore, filter: { shop?: unknown } = {}): ApiList {
	const data = grocery.list();
	const shop = filter.shop === undefined ? null : shopFilter(data.shops, filter.shop);
	return {
		locale: data.locale,
		shops: data.shops,
		shop,
		items: data.items.filter((i) => shop === null || i.shop === shop).map((i) => {
			const name = capitalizeFirst(i.name);
			const amount = formatGroceryAmount(i.quantity, i.unit, data.locale);
			const toBuyQuantity = i.pantry?.state === 'partial' ? i.pantry.toBuy : null;
			return {
				key: i.key,
				name,
				amount,
				text: amount ? `${amount} ${i.name}` : name,
				quantity: i.quantity,
				unit: i.unit,
				category: i.category,
				checked: i.checked,
				checkedBy: i.checked ? i.checkedBy : null,
				recipes: [...new Set(i.sources.filter((s) => s.kind === 'recipe').map((s) => s.label))],
				covered: i.pantry?.state === 'covered' && !i.pantry.buyAnyway,
				toBuyQuantity,
				toBuyAmount: toBuyQuantity === null ? '' : formatGroceryAmount(toBuyQuantity, i.unit, data.locale),
				pantryUnitWarning: i.pantry?.unitWarning ?? false,
				shop: i.shop
			};
		}),
		revision: data.revision
	};
}

function object(input: unknown): Record<string, unknown> {
	if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new ApiError(400, 'The body must be a JSON object.');
	return input as Record<string, unknown>;
}

function applyList(grocery: GroceryStore, run: () => void): ApiList {
	try {
		run();
	} catch (e) {
		if (e instanceof ListOpError) throw new ApiError(e.status, e.message);
		throw e;
	}
	return apiList(grocery);
}

/**
 * Adds a manual item: `{ "text": "2 kg batatas", "requestId"?: "...", "shop"?: "Mercado" }`.
 * With `shop` (#138), the item is bought at that shop. Answers the list.
 */
export function apiAddItem(grocery: GroceryStore, input: unknown, userId: string | null): ApiList {
	const o = object(input);
	const text = typeof o.text === 'string' ? o.text.trim() : '';
	if (text === '' || text.length > MAX_ITEM_TEXT) throw new ApiError(400, `"text" must be 1 to ${MAX_ITEM_TEXT} characters.`);
	const requestId = parseRequestId(o.requestId);
	if (requestId === false) throw new ApiError(400, REQUEST_ID_MESSAGE);
	const shop = o.shop === undefined || o.shop === null ? undefined : shopFilter(grocery.shops(), o.shop);
	const op: Extract<GroceryOp, { op: 'add' }> = { op: 'add', text };
	if (requestId !== undefined) op.requestId = requestId;
	if (shop !== undefined) op.shop = shop;
	return applyList(grocery, () => grocery.apply(op, userId));
}

/** Checks off or unchecks an item: `{ "key": "...", "checked": true }`. Answers the list. */
export function apiCheckItem(grocery: GroceryStore, input: unknown, userId: string | null): ApiList {
	const o = object(input);
	if (typeof o.key !== 'string' || o.key === '') throw new ApiError(400, '"key" must be the key of a list item.');
	if (typeof o.checked !== 'boolean') throw new ApiError(400, '"checked" must be true or false.');
	const key = o.key;
	if (!grocery.list().items.some((i) => i.key === key)) throw new ApiError(404, 'No item on the list has this key.');
	const checked = o.checked;
	return applyList(grocery, () => grocery.apply({ op: 'check', key, checked }, userId));
}

/**
 * Puts a recipe on the list, as "Add to list" does (#125):
 * `{ "recipe": slug, "scale"?: 1, "includeStaples"?: false }`. The rows are the recipe's
 * lines without the staples (salt, pepper, water, "q.b."), or all of them with
 * `includeStaples`. It replaces the recipe's earlier rows, so a second call at another
 * scale changes the amounts. Answers the list.
 */
export function apiAddRecipeToList(
	grocery: GroceryStore,
	index: RecipeIndex,
	input: unknown,
	userId: string | null,
	locale: string
): ApiList {
	const o = object(input);
	if (typeof o.recipe !== 'string' || o.recipe.trim() === '') throw new ApiError(400, '"recipe" must be a recipe slug.');
	const scale = o.scale ?? 1;
	if (!isScaleInRange(scale)) throw new ApiError(400, SCALE_RANGE_MESSAGE);
	if (o.includeStaples !== undefined && typeof o.includeStaples !== 'boolean') throw new ApiError(400, '"includeStaples" must be true or false.');
	const recipe = index.bySlug(o.recipe.trim());
	if (!recipe) throw new ApiError(404, 'No recipe has this slug.');
	const factor = (recipe.multiplier > 0 ? recipe.multiplier : 1) * scale;
	// The same selection as the UI: every row but the staples.
	const staples = o.includeStaples === true ? new Set<string>() : stapleKeys(expandedLinesOf(index, recipe).map((e) => e.parsed), locale);
	const keys = recipeLines(index, recipe, factor, locale)
		.map((l) => l.key)
		.filter((k) => !staples.has(k));
	if (keys.length === 0) throw new ApiError(400, 'The recipe has no lines to add. Set "includeStaples" to true to add salt, pepper and water too.');
	return applyList(grocery, () => grocery.apply({ op: 'setRecipe', slug: recipe.slug, scale, keys }, userId));
}

/**
 * Puts every planned recipe meal from `from` to `to` on the list, as "Add days to list"
 * does: `{ "from", "to" }` (YYYY-MM-DD, at most 92 days). Answers the list and the meals
 * left out because their note is missing.
 */
export function apiAddPlanToList(
	plan: PlanStore,
	grocery: GroceryStore,
	input: unknown,
	userId: string | null
): ApiList & { skipped: { date: string; title: string }[] } {
	const o = object(input);
	if (typeof o.from !== 'string' || !isPlanDate(o.from)) throw new ApiError(400, '"from" must be a date, YYYY-MM-DD.');
	if (typeof o.to !== 'string' || !isPlanDate(o.to)) throw new ApiError(400, '"to" must be a date, YYYY-MM-DD.');
	if (o.to < o.from) throw new ApiError(400, '"to" must not be before "from".');
	if (o.to > addDays(o.from, MAX_PLAN_DAYS - 1)) throw new ApiError(400, `A range has at most ${MAX_PLAN_DAYS} days.`);
	let skipped: { date: string; title: string }[];
	try {
		skipped = plan.apply({ op: 'addToList', from: o.from, to: o.to }, userId).skipped.map((s) => ({ date: s.date, title: s.title }));
	} catch (e) {
		if (e instanceof PlanOpError) throw new ApiError(e.status, e.message);
		throw e;
	}
	return { ...apiList(grocery), skipped };
}

function clock(minutes: number): string {
	const m = minutes % (24 * 60);
	return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/**
 * The dated meals from `from` to `to` (YYYY-MM-DD, both included). Without
 * them: today and the next 6 days. `origin` makes the recipe links absolute.
 */
export function apiPlan(
	plan: PlanStore,
	/** Not checked yet: MCP arguments can have any type. Absent, null and '' mean the default. */
	params: { from?: unknown; to?: unknown },
	origin: string,
	today: string = todayPlanDate()
): ApiPlan {
	const absent = (v: unknown): boolean => v === undefined || v === null || v === '';
	const from = absent(params.from) ? today : params.from;
	if (typeof from !== 'string' || !isPlanDate(from)) throw new ApiError(400, '"from" must be a date, YYYY-MM-DD.');
	const to = absent(params.to) ? addDays(from, DEFAULT_PLAN_DAYS - 1) : params.to;
	if (typeof to !== 'string' || !isPlanDate(to)) throw new ApiError(400, '"to" must be a date, YYYY-MM-DD.');
	if (to < from) throw new ApiError(400, '"to" must not be before "from".');
	if (to > addDays(from, MAX_PLAN_DAYS - 1)) throw new ApiError(400, `A range has at most ${MAX_PLAN_DAYS} days.`);

	const data = plan.range(from, to);
	return {
		locale: plan.locale,
		from,
		to,
		mealTypes: data.mealTypes.map((t) => ({ id: t.id, name: t.name })),
		meals: apiMeals(data, origin)
	};
}

/** The dated entries of a `PlanStore.range` answer as API meals. */
function apiMeals(data: ReturnType<PlanStore['range']>, origin: string): ApiMeal[] {
	const { mealTypes, entries, windows } = data;
	const typeName = new Map(mealTypes.map((t) => [t.id, t.name]));
	const windowOf = new Map<string, TimeWindow>(windows.map((w) => [`${w.date}|${w.mealTypeId}`, w.window]));
	return entries.flatMap((e) => {
		if (e.date === null) return [];
		const window = e.mealTypeId === null ? undefined : windowOf.get(`${e.date}|${e.mealTypeId}`);
		const recipe = e.recipe
			? {
					title: e.recipe.title,
					slug: e.recipe.slug,
					url: e.recipe.slug ? `${origin}/recipes/${encodeURIComponent(e.recipe.slug)}` : null
				}
			: null;
		return [
			{
				id: e.id,
				date: e.date,
				mealType: e.mealTypeId === null ? null : (typeName.get(e.mealTypeId) ?? null),
				title: e.recipe?.title ?? e.label ?? '',
				recipe,
				leftovers: e.leftoversOf !== null,
				time: window?.kind === 'home' ? { start: clock(window.start), end: clock(window.end) } : null,
				away: window?.kind === 'away',
				servingsScale: e.scale,
				onList: e.onList
			}
		];
	});
}

/** One dated meal, as `GET /api/v1/plan` shows it. */
function apiMealOf(plan: PlanStore, id: number, date: string, origin: string): ApiMeal {
	const meal = apiMeals(plan.range(date, date), origin).find((m) => m.id === id);
	if (!meal) throw new ApiError(404, MEAL_GONE_MESSAGE);
	return meal;
}

const MEAL_GONE_MESSAGE = 'No meal in the plan has this id.';

function applyPlan(plan: PlanStore, op: PlanOp, userId: string | null, options: { redomPortions?: number } = {}): { entryId: number | null } {
	try {
		return plan.apply(op, userId, options);
	} catch (e) {
		if (e instanceof PlanOpError) throw new ApiError(e.status, e.code === 'mealGone' ? MEAL_GONE_MESSAGE : e.message);
		throw e;
	}
}

function planDate(value: unknown): string {
	if (typeof value !== 'string' || !isPlanDate(value)) throw new ApiError(400, '"date" must be a date, YYYY-MM-DD.');
	return value;
}

function mealId(value: unknown): number {
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
		throw new ApiError(400, '"id" must be the id of a meal, from the meal plan.');
	}
	return value;
}

/** The id of the meal type a name picks (case and accents ignored); absent is no meal type. */
function mealTypeIdOf(plan: PlanStore, value: unknown): number | null {
	if (value === undefined || value === null) return null;
	const types = plan.mealTypes();
	const names = types.map((t) => `"${t.name}"`).join(', ');
	if (typeof value !== 'string' || value.trim() === '') throw new ApiError(400, `"mealType" must be the name of a meal type: ${names}.`);
	const key = foldForCategory(value);
	const type = types.find((t) => foldForCategory(t.name) === key);
	if (!type) throw new ApiError(400, `There is no meal type named "${value.trim()}". The meal types are: ${names}.`);
	return type.id;
}

/**
 * Adds a meal (#125): `{ date, mealType?, recipe? | label?, scale?, redomPortions?, requestId? }`.
 * Answers the new meal, or `{ meal: null }` when a request id replay added nothing.
 */
export function apiAddMeal(plan: PlanStore, input: unknown, userId: string | null, origin: string): { meal: ApiMeal | null } {
	const o = object(input);
	const date = planDate(o.date);
	const mealTypeId = mealTypeIdOf(plan, o.mealType);
	const hasRecipe = o.recipe !== undefined && o.recipe !== null;
	const hasLabel = o.label !== undefined && o.label !== null;
	if (hasRecipe === hasLabel) throw new ApiError(400, 'Give either "recipe" (a slug from search_recipes) or "label" (a custom meal), not both and not neither.');
	let slug: string | null = null;
	let label: string | null = null;
	if (hasRecipe) {
		if (typeof o.recipe !== 'string' || o.recipe.trim() === '') throw new ApiError(400, '"recipe" must be a recipe slug.');
		slug = o.recipe.trim();
	} else {
		const text = typeof o.label === 'string' ? o.label.trim() : '';
		if (text === '' || text.length > MAX_LABEL) throw new ApiError(400, `"label" must be 1 to ${MAX_LABEL} characters.`);
		label = text;
	}
	const scale = o.scale ?? 1;
	if (!isScaleInRange(scale)) throw new ApiError(400, SCALE_RANGE_MESSAGE);
	let redom: number | null = null;
	if (o.redomPortions !== undefined && o.redomPortions !== null) {
		if (slug === null) throw new ApiError(400, '"redomPortions" needs a "recipe".');
		const p = o.redomPortions;
		if (typeof p !== 'number' || !Number.isFinite(p) || p <= 0 || p > 100) {
			throw new ApiError(400, '"redomPortions" must be a number above 0 and at most 100.');
		}
		redom = p;
	}
	const requestId = parseRequestId(o.requestId);
	if (requestId === false) throw new ApiError(400, REQUEST_ID_MESSAGE);

	const op: Extract<PlanOp, { op: 'addEntry' }> = { op: 'addEntry', date, mealTypeId, slug, label, scale };
	if (requestId !== undefined) op.requestId = requestId;
	// The meal and its Redom portions in one transaction (#169): a failure adds nothing.
	const { entryId } = applyPlan(plan, op, userId, redom === null ? {} : { redomPortions: redom });
	// A replay of a request id added nothing.
	if (entryId === null) return { meal: null };
	return { meal: apiMealOf(plan, entryId, date, origin) };
}

/** Moves a meal to a date and meal type: `{ id, date, mealType? }`. A Redom meal takes its leftovers along. */
export function apiMoveMeal(plan: PlanStore, input: unknown, userId: string | null, origin: string): { meal: ApiMeal } {
	const o = object(input);
	const id = mealId(o.id);
	const date = planDate(o.date);
	const mealTypeId = mealTypeIdOf(plan, o.mealType);
	applyPlan(plan, { op: 'moveEntry', id, date, mealTypeId }, userId);
	return { meal: apiMealOf(plan, id, date, origin) };
}

/** Removes a meal, with its leftovers and its rows on the shopping list: `{ id }`. It cannot be undone. */
export function apiRemoveMeal(
	plan: PlanStore,
	input: unknown,
	userId: string | null
): { removed: { id: number; title: string; date: string | null } } {
	const o = object(input);
	const id = mealId(o.id);
	const entry = plan.entryView(id);
	if (!entry) throw new ApiError(404, MEAL_GONE_MESSAGE);
	applyPlan(plan, { op: 'removeEntry', id }, userId);
	return { removed: { id, title: entry.recipe?.title ?? entry.label ?? '', date: entry.date } };
}

export interface ApiRecipeSummary {
	title: string;
	slug: string;
	url: string;
	tags: string[];
	servings: number | null;
	/** Minutes, or null. */
	totalTime: number | null;
	/** The ingredient names. */
	ingredients: string[];
}

export interface ApiRecipes {
	locale: string;
	/** The number of matches, before `limit`. */
	total: number;
	recipes: ApiRecipeSummary[];
}

export interface ApiRecipeItem {
	text: string;
	quantity: number | null;
	unit: string | null;
	name: string | null;
	note: string | null;
	/** The recipe a recipe-reference line names, else null. */
	recipe: { title: string; slug: string; url: string } | null;
}

export interface ApiRecipe {
	locale: string;
	title: string;
	slug: string;
	url: string;
	tags: string[];
	servings: number | null;
	times: { prep: number | null; cook: number | null; total: number | null };
	diet: string[];
	allergens: string[];
	favorite: boolean;
	/** Markdown, as in the note. */
	intro: string;
	ingredientGroups: { heading: string | null; items: ApiRecipeItem[] }[];
	/** Markdown, as in the note: the prose before the steps (usually empty). */
	method: string;
	/** The steps, each one as Markdown without its list marker. */
	instructionGroups: { heading: string | null; steps: string[] }[];
	/** Markdown, as in the note: what follows the method ("Notas"). */
	notes: string;
}

function recipeUrl(origin: string, slug: string): string {
	return `${origin}/recipes/${encodeURIComponent(slug)}`;
}

/** A list of strings (or nothing) from untrusted input; blank entries are dropped. */
function stringList(value: unknown, name: string): string[] {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) throw new ApiError(400, `"${name}" must be a list of text.`);
	return (value as string[]).map((v) => v.trim()).filter((v) => v !== '');
}

function recipeLimit(value: unknown): number {
	if (value === undefined || value === null) return DEFAULT_RECIPE_LIMIT;
	const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
	if (!Number.isInteger(n) || n < 1 || n > MAX_RECIPE_LIMIT) throw new ApiError(400, `"limit" must be a whole number from 1 to ${MAX_RECIPE_LIMIT}.`);
	return n;
}

/**
 * Searches the recipes. `q` has the syntax of the recipes page (terms, `"phrases"`,
 * `ing:`); `tags` are whole tags (case and accents ignored); `ingredients` are
 * ingredient-name phrases. Every condition must match. Title matches come first.
 */
export function apiRecipes(
	index: RecipeIndex,
	params: { q?: unknown; tags?: unknown; ingredients?: unknown; limit?: unknown },
	origin: string,
	locale: string
): ApiRecipes {
	if (params.q !== undefined && params.q !== null && typeof params.q !== 'string') throw new ApiError(400, '"q" must be text.');
	const tags = stringList(params.tags, 'tag').map((t) => foldForSearch(t));
	const ingredients = stringList(params.ingredients, 'ingredient');
	const limit = recipeLimit(params.limit);

	const queryTerms = parseSearch(params.q ?? '');
	const terms: SearchTerm[] = [
		...queryTerms,
		...ingredients.flatMap((i): SearchTerm[] => {
			const text = foldForSearch(i);
			return text ? [{ text, ingredientOnly: true }] : [];
		})
	];
	const matches = index.all().filter(
		(r) =>
			matchesSearch(r.gallery, terms) &&
			tags.every((tag) => r.tags.some((t) => foldForSearch(t) === tag))
	);
	const ranked = [
		...matches.filter((r) => searchRank(r.gallery, queryTerms) === 0),
		...matches.filter((r) => searchRank(r.gallery, queryTerms) !== 0)
	];
	return {
		locale,
		total: ranked.length,
		recipes: ranked.slice(0, limit).map((r) => ({
			title: r.title,
			slug: r.slug,
			url: recipeUrl(origin, r.slug),
			tags: r.tags,
			servings: r.servings,
			totalTime: r.meta.times.total,
			ingredients: r.gallery.ingredients
		}))
	};
}

function recipeItem(index: RecipeIndex, origin: string, line: IndexedRecipe['ingredientGroups'][number]['lines'][number]): ApiRecipeItem {
	const target = line.parsed?.recipeRef?.target;
	const ref = target === undefined ? null : index.resolveRecipeRef(target);
	return {
		text: line.text,
		quantity: line.parsed?.quantity ?? null,
		unit: line.parsed?.unit ?? null,
		name: line.parsed?.name ?? null,
		note: line.parsed?.note ?? null,
		recipe: ref ? { title: ref.title, slug: ref.slug, url: recipeUrl(origin, ref.slug) } : null
	};
}

/** One recipe by slug: its Markdown sections as written, and its ingredients parsed. */
export function apiRecipe(index: RecipeIndex, slug: unknown, origin: string, locale: string): ApiRecipe {
	const r = typeof slug === 'string' ? index.bySlug(slug) : undefined;
	if (!r) throw new ApiError(404, 'No recipe has this slug.');
	return {
		locale,
		title: r.title,
		slug: r.slug,
		url: recipeUrl(origin, r.slug),
		tags: r.tags,
		servings: r.servings,
		times: { prep: r.meta.times.prep, cook: r.meta.times.cook, total: r.meta.times.total },
		diet: r.meta.diet,
		allergens: r.meta.allergens,
		favorite: r.meta.favorite,
		intro: r.introMd,
		ingredientGroups: r.ingredientGroups.map((g) => ({
			heading: g.heading,
			items: g.lines.map((line) => recipeItem(index, origin, line))
		})),
		method: r.methodMd,
		instructionGroups: r.instructionGroups.map((g) => ({ heading: g.heading, steps: g.steps })),
		notes: r.trailingMd
	};
}

export interface ApiPantry {
	locale: string;
	/** False while pantry.md does not exist yet (the first add creates it). */
	exists: boolean;
	/** The groups of pantry.md; the first has `heading: null` (the lines before any heading). */
	groups: {
		heading: string | null;
		items: {
			/** The 0-based line index in pantry.md: what `remove` takes, with `text`. */
			line: number;
			/** The line as written ("- *500 g* arroz"). */
			text: string;
			/** The amount as written ("500 g"), or null. */
			amount: string | null;
			/** The rest of the item: the name and anything after it. */
			name: string;
		}[];
	}[];
}

const PANTRY_CHANGED_MESSAGE = 'The pantry changed since it was read. Read it again.';

function apiPantryOf(groups: readonly PantryGroup[], exists: boolean, locale: string): ApiPantry {
	return {
		locale,
		exists,
		groups: groups.map((g) => ({
			heading: g.heading?.title ?? null,
			items: g.items.map((i) => ({ line: i.index, text: i.text, amount: i.amount, name: i.name }))
		}))
	};
}

/** The pantry (#125), from pantry.md as it is now. */
export async function apiPantry(pantry: PantryStore, locale: string): Promise<ApiPantry> {
	const page = await pantry.page();
	return apiPantryOf(page.groups, page.exists, locale);
}

/** Applies a pantry op through the page's writer; `grocery` hears of a change, as after `POST /api/pantry`. */
async function applyPantry(pantry: PantryStore, grocery: GroceryStore, op: Parameters<PantryStore['applyPage']>[0]): Promise<void> {
	let changed: boolean;
	try {
		changed = await pantry.applyPage(op, undefined, true);
	} catch (e) {
		if (e instanceof PantryWriteError) {
			throw new ApiError(e.code === 'conflict' ? 409 : 400, e.code === 'conflict' ? PANTRY_CHANGED_MESSAGE : e.message);
		}
		throw e;
	}
	if (changed) grocery.notifyChanged();
}

/**
 * Adds a line to the pantry: `{ "text": "*500 g* arroz", "group"?: "Congelador" }`. `group`
 * is a heading title (case and accents ignored); without it the line goes to the items
 * without a group. Answers the pantry.
 */
export async function apiAddPantryItem(pantry: PantryStore, grocery: GroceryStore, input: unknown, locale: string): Promise<ApiPantry> {
	const o = object(input);
	const text = typeof o.text === 'string' ? o.text.trim() : '';
	if (text === '' || text.length > MAX_ITEM_TEXT || /[\r\n]/.test(text)) {
		throw new ApiError(400, `"text" must be 1 to ${MAX_ITEM_TEXT} characters on one line.`);
	}
	let group: { index: number; text: string } | null = null;
	if (o.group !== undefined && o.group !== null) {
		const titles = (await pantry.page()).groups.flatMap((g) => (g.heading ? [g.heading] : []));
		const names = titles.map((h) => `"${h.title}"`).join(', ') || 'none';
		if (typeof o.group !== 'string' || o.group.trim() === '') throw new ApiError(400, `"group" must be the title of a pantry group: ${names}.`);
		const key = foldForCategory(o.group);
		const heading = titles.find((h) => foldForCategory(h.title) === key);
		if (!heading) throw new ApiError(400, `There is no pantry group titled "${o.group.trim()}". The groups are: ${names}.`);
		group = { index: heading.index, text: heading.text };
	}
	await applyPantry(pantry, grocery, { op: 'add', group, item: text });
	return apiPantry(pantry, locale);
}

/**
 * Removes a line: `{ "line": 4, "text": "- *500 g* arroz" }`, both as `get_pantry` read them.
 * A different text at that line is a 409. Answers the pantry.
 */
export async function apiRemovePantryItem(pantry: PantryStore, grocery: GroceryStore, input: unknown, locale: string): Promise<ApiPantry> {
	const o = object(input);
	if (typeof o.line !== 'number' || !Number.isSafeInteger(o.line) || o.line < 0) {
		throw new ApiError(400, '"line" must be the line number of an item, from the pantry.');
	}
	if (typeof o.text !== 'string' || o.text === '' || o.text.length > 500) {
		throw new ApiError(400, '"text" must be the line as the pantry shows it.');
	}
	await applyPantry(pantry, grocery, { op: 'remove', line: { index: o.line, text: o.text } });
	return apiPantry(pantry, locale);
}
