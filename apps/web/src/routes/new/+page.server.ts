import { error } from '@sveltejs/kit';
import { READ_ONLY_USER_MESSAGE } from '#lib/server/role-guard.ts';
import { getApp } from '#lib/server/app-state.ts';
import { galleryPageData } from '#lib/server/recipe-view.ts';
import type { NewRecipePageData } from '#lib/recipe-edit-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }): Promise<NewRecipePageData> => {
	// A read-only sign-in (#139) cannot write a note: the server refuses the save, so the page is refused too.
	if (locals.role === 'read-only') error(403, READ_ONLY_USER_MESSAGE, { code: 'readOnlyUser' });
	const { editor, index, config, importer, features } = await getApp();
	// The gallery's cached data already holds the distinct tags: no second scan.
	// AI import (#43): only a boolean reaches the page, never the URL, the model or the key.
	return { folders: editor.folders(), knownTags: galleryPageData(index, config.locale).tags, aiImport: importer.aiAvailable && features.effective().aiImport };
};
