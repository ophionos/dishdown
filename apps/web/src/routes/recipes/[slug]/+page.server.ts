import { error } from '@sveltejs/kit';
import { getApp } from '#lib/server/app-state.ts';
import { recipePageView } from '#lib/server/recipe-view.ts';
import type { RecipePageData } from '#lib/recipe-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }): Promise<RecipePageData> => {
	const { index, config } = await getApp();
	const recipe = recipePageView(index, params.slug, config.locale);
	if (!recipe) error(404, 'Recipe not found');
	return { recipe };
};
