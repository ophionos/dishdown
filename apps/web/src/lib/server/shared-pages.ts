/**
 * The public pages of list and plan links (#140): what a visitor sees and
 * the one change a list link allows, a check-off.
 *
 * Rules (`docs/architecture.md` "Authentication"):
 * - A page opens no way into the rest of the app: no paths, slugs, sources,
 *   cook history, ratings or the names of the household's users (`checkedBy`).
 * - A list link shows what to buy: items the pantry covers are left out (as
 *   on the list), a partly covered item shows the rest, and a link with a shop
 *   shows only that shop's items. A check-off is allowed only for an item the
 *   link shows, and records the link's label (or "share") as the user.
 * - A plan link shows this week by the server's date. A meal with a recipe
 *   opens it under the same token (`planRecipeId`).
 * - Each kind needs its feature (#124): Share links and the Shopping list, or
 *   Share links and the Meal plan. Off, every route of the link is a 404.
 */
import { error } from '@sveltejs/kit';
import { todayPlanDate } from '@dishdown/core';
import {
	SHARE_DEFAULT_USER,
	type SharedListData,
	type SharedListItem,
	type SharedPlanData,
	type ShareKind
} from '#lib/share-types.ts';
import type { ListItem } from '#lib/grocery-types.ts';
import type { AppState } from './app-state.ts';
import { planRecipeId, type ActiveShare } from './share-store.ts';

const GONE = 'This share link does not exist or is no longer active.';

/** The feature each kind needs besides Share links. */
const KIND_FEATURE = { recipe: null, list: 'list', plan: 'plan' } as const;

/**
 * The active link of `token` when it is of one of `kinds` and its features are
 * on; else the 404 that an unknown, revoked or expired link gets, or the
 * feature-off 404.
 */
export function requireShare(app: Pick<AppState, 'shares' | 'features'>, token: string, kinds: readonly ShareKind[]): ActiveShare {
	const on = app.features.effective();
	if (!on.share) error(404, 'This feature is turned off in Settings.', { code: 'featureOff' });
	const link = app.shares.link(token);
	if (!link || !kinds.includes(link.kind)) error(404, GONE, { code: 'shareGone' });
	const feature = KIND_FEATURE[link.kind];
	if (feature && !on[feature]) error(404, 'This feature is turned off in Settings.', { code: 'featureOff' });
	return link;
}

/** The item as a visitor sees it, or null when the link does not show it. */
function sharedItem(item: ListItem, shop: string | null): SharedListItem | null {
	if (shop !== null && item.shop !== shop) return null;
	const pantry = item.pantry;
	if (pantry && !pantry.buyAnyway && pantry.state === 'covered') return null;
	const quantity = pantry && !pantry.buyAnyway && pantry.state === 'partial' ? pantry.toBuy : item.quantity;
	return { key: item.key, name: item.name, unit: item.unit, quantity, category: item.category, checked: item.checked };
}

export function sharedListData(app: Pick<AppState, 'grocery'>, link: ActiveShare): SharedListData {
	const list = app.grocery.list();
	const items = list.items.map((i) => sharedItem(i, link.shop)).filter((i): i is SharedListItem => i !== null);
	const keys = new Set(items.map((i) => i.key));
	const densities = Object.fromEntries(Object.entries(list.densities).filter(([key]) => keys.has(key)));
	const used = new Set(items.map((i) => i.category));
	return {
		kind: 'list',
		locale: list.locale,
		shop: link.shop,
		items,
		aisles: list.aisles.filter((a) => used.has(a)),
		densities,
		revision: list.revision
	};
}

/**
 * Checks an item off or on through a list link. Only an item the link shows;
 * the user is the link's label, or "share".
 */
export function sharedCheck(app: Pick<AppState, 'grocery'>, link: ActiveShare, key: string, checked: boolean): SharedListData {
	if (!sharedListData(app, link).items.some((i) => i.key === key)) {
		error(404, 'That item is not on this list any more.', { code: 'badRequest' });
	}
	app.grocery.apply({ op: 'check', key, checked }, link.label ?? SHARE_DEFAULT_USER);
	return sharedListData(app, link);
}

export function sharedPlanData(app: Pick<AppState, 'plan'>, link: ActiveShare, now: Date = new Date()): SharedPlanData {
	const week = app.plan.week(todayPlanDate(now));
	return {
		kind: 'plan',
		locale: week.locale,
		from: week.from,
		to: week.to,
		mealTypes: week.mealTypes.map((m) => ({ id: m.id, name: m.name })),
		days: week.days.map((d) => ({
			date: d.date,
			windows: d.windows.map((w) => ({ mealTypeId: w.mealTypeId, window: w.window })),
			meals: d.entries.map((e) => ({
				mealTypeId: e.mealTypeId,
				title: e.recipe?.title ?? e.label ?? '',
				recipeId: e.recipe?.slug ? planRecipeId(link.token, e.recipe.path) : null,
				leftovers: e.leftoversOf !== null
			}))
		}))
	};
}

/** The paths of the recipes of this week's meals, by the server's date: what a plan link grants. */
export function weekRecipePaths(app: Pick<AppState, 'plan'>, now: Date = new Date()): string[] {
	const week = app.plan.week(todayPlanDate(now));
	return week.days.flatMap((d) => d.entries.flatMap((e) => (e.recipe ? [e.recipe.path] : [])));
}
