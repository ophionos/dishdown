import { getApp } from '#lib/server/app-state.ts';
import type { NewRecipeData } from '#lib/recipe-edit-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (): Promise<NewRecipeData> => {
	const { editor } = await getApp();
	return { folders: editor.folders() };
};
