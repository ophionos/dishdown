import { error } from '@sveltejs/kit';
import { getApp } from '#lib/server/app-state.ts';
import { recipeDensities } from '#lib/server/unit-densities.ts';
import { recipePageView } from '#lib/server/recipe-view.ts';
import type { RecipePageData } from '#lib/recipe-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, depends }): Promise<RecipePageData> => {
	depends('dishdown:list');
	depends('dishdown:recipe');
	depends('dishdown:shares');
	const { index, config, grocery, shares, nutrition } = await getApp();
	const recipe = recipePageView(index, params.slug, config.locale);
	if (!recipe) error(404, 'Recipe not found', { code: 'recipeNotFound' });
	const onList = grocery.list().recipes.find((r) => r.path === recipe.path) ?? null;
	return { recipe, onList, shares: shares.forRecipe(recipe.path), densities: recipeDensities(recipe, nutrition.densityOverrides()) };
};
