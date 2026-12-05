import { error } from '@sveltejs/kit';
import { requireFeature } from '#lib/server/require-feature.ts';
import { getApp } from '#lib/server/app-state.ts';
import type { RecipeView } from '#lib/recipe-types.ts';
import type { PageServerLoad } from './$types';

/**
 * The public page of a share link. An unknown, revoked
 * or expired token and a recipe that is gone all give the same 404.
 */
export const load: PageServerLoad = async ({ params }): Promise<{ recipe: RecipeView }> => {
	const app = await getApp();
	requireFeature(app, 'share');
	const { shares } = app;
	const recipe = shares.sharedView(params.token);
	if (!recipe) error(404, 'This share link does not exist or is no longer active.', { code: 'shareGone' });
	return { recipe };
};
