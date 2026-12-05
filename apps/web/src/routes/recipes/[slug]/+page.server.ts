import { error } from '@sveltejs/kit';
import { getApp } from '#lib/server/app-state.ts';
import { recipePageView } from '#lib/server/recipe-view.ts';
import type { RecipePageData } from '#lib/recipe-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, depends }): Promise<RecipePageData> => {
	depends('dishdown:list');
	depends('dishdown:recipe');
	depends('dishdown:shares');
	const app = await getApp();
	const { index, config, grocery, shares } = app;
	const on = app.features.effective();
	const recipe = recipePageView(index, params.slug, config.locale);
	if (!recipe) error(404, 'Recipe not found', { code: 'recipeNotFound' });
	// A feature that is off needs no data here (#124).
	const onList = on.list ? (grocery.list().recipes.find((r) => r.path === recipe.path) ?? null) : null;
	return { recipe, onList, shares: on.share ? shares.forRecipe(recipe.path) : [] };
};
