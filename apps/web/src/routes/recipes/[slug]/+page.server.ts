import { error } from '@sveltejs/kit';
import { getApp } from '#lib/server/app-state.ts';
import { recipeDensities } from '#lib/server/unit-densities.ts';
import { recipePageView } from '#lib/server/recipe-view.ts';
import type { RecipePageData } from '#lib/recipe-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, depends, locals }): Promise<RecipePageData> => {
	depends('dishdown:list');
	depends('dishdown:recipe');
	depends('dishdown:shares');
	const app = await getApp();
	const { index, config, grocery, shares, nutrition } = app;
	const on = app.features.effective();
	const recipe = recipePageView(index, params.slug, config.locale);
	if (!recipe) error(404, 'Recipe not found', { code: 'recipeNotFound' });
	// A feature that is off needs no data here (#124). The unit display (#130) is not a feature.
	const onList = on.list ? (grocery.list().recipes.find((r) => r.path === recipe.path) ?? null) : null;
	return {
		recipe,
		onList,
		// A read-only sign-in (#139) sees no share address.
		shares: on.share && locals.role === 'full' ? shares.forRecipe(recipe.path) : [],
		densities: recipeDensities(recipe, nutrition.densityOverrides())
	};
};
