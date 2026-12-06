import { error } from '@sveltejs/kit';
import { requireFeature } from '#lib/server/require-feature.ts';
import { getApp } from '#lib/server/app-state.ts';
import { recipeDensities } from '#lib/server/unit-densities.ts';
import type { RecipeView } from '#lib/recipe-types.ts';
import type { Density } from '@dishdown/core';
import type { PageServerLoad } from './$types';

/**
 * The public page of a share link. An unknown, revoked
 * or expired token and a recipe that is gone all give the same 404.
 */
export const load: PageServerLoad = async ({ params }): Promise<{ recipe: RecipeView; densities: Record<string, Density> }> => {
	const app = await getApp();
	requireFeature(app, 'share');
	const { shares, nutrition } = app;
	const recipe = shares.sharedView(params.token);
	if (!recipe) error(404, 'This share link does not exist or is no longer active.', { code: 'shareGone' });
	return { recipe, densities: recipeDensities(recipe, nutrition.densityOverrides()) };
};
