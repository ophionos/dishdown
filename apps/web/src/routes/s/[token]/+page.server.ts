import { error } from '@sveltejs/kit';
import { getApp } from '#lib/server/app-state.ts';
import { recipeDensities } from '#lib/server/unit-densities.ts';
import { requireShare, sharedListData, sharedPlanData } from '#lib/server/shared-pages.ts';
import type { RecipeView } from '#lib/recipe-types.ts';
import type { SharedListData, SharedPlanData } from '#lib/share-types.ts';
import type { Density } from '@dishdown/core';
import type { PageServerLoad } from './$types';

type SharePageData =
	| { kind: 'recipe'; recipe: RecipeView; densities: Record<string, Density> }
	| { kind: 'list'; list: SharedListData }
	| { kind: 'plan'; plan: SharedPlanData };

/**
 * The public page of a share link: a recipe, the shopping list or this week's
 * plan (#140). An unknown, revoked or expired token and a recipe that is gone
 * all give the same 404; a link whose feature is off gives the feature's 404.
 */
export const load: PageServerLoad = async ({ params, depends }): Promise<SharePageData> => {
	const app = await getApp();
	const link = requireShare(app, params.token, ['recipe', 'list', 'plan']);
	if (link.kind === 'list') {
		// The page invalidates this key on each SSE change (`/s/<token>/list/events`).
		depends('dishdown:shared-list');
		return { kind: 'list', list: sharedListData(app, link) };
	}
	if (link.kind === 'plan') return { kind: 'plan', plan: sharedPlanData(app, link) };
	const recipe = app.shares.sharedView(params.token);
	if (!recipe) error(404, 'This share link does not exist or is no longer active.', { code: 'shareGone' });
	return { kind: 'recipe', recipe, densities: recipeDensities(recipe, app.nutrition.densityOverrides()) };
};
