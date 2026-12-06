import { error } from '@sveltejs/kit';
import { getApp } from '#lib/server/app-state.ts';
import { recipeDensities } from '#lib/server/unit-densities.ts';
import { requireShare } from '#lib/server/shared-pages.ts';
import type { RecipeView } from '#lib/recipe-types.ts';
import type { Density } from '@dishdown/core';
import type { PageServerLoad } from './$types';

/**
 * A recipe of this week's plan under a plan link (#140), read-only, like a
 * recipe link's page. Only the recipes of this week's meals answer; any other
 * id is the share link's 404.
 */
export const load: PageServerLoad = async ({ params }): Promise<{ recipe: RecipeView; densities: Record<string, Density> }> => {
	const app = await getApp();
	requireShare(app, params.token, ['plan']);
	const recipe = app.shares.sharedPlanRecipe(params.token, params.id);
	if (!recipe) error(404, 'This share link does not exist or is no longer active.', { code: 'shareGone' });
	return { recipe, densities: recipeDensities(recipe, app.nutrition.densityOverrides()) };
};
