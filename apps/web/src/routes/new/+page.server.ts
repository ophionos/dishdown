import { getApp } from '#lib/server/app-state.ts';
import { galleryPageData } from '#lib/server/recipe-view.ts';
import type { NewRecipePageData } from '#lib/recipe-edit-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (): Promise<NewRecipePageData> => {
	const { editor, index, config } = await getApp();
	// The gallery's cached data already holds the distinct tags: no second scan.
	return { folders: editor.folders(), knownTags: galleryPageData(index, config.locale).tags };
};
