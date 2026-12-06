import { error } from '@sveltejs/kit';
import { READ_ONLY_USER_MESSAGE } from '#lib/server/role-guard.ts';
import { getApp } from '#lib/server/app-state.ts';
import type { NewRecipeData } from '#lib/recipe-edit-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }): Promise<NewRecipeData> => {
	// A read-only sign-in (#139) cannot write a note: the server refuses the save, so the page is refused too.
	if (locals.role === 'read-only') error(403, READ_ONLY_USER_MESSAGE, { code: 'readOnlyUser' });
	const { editor } = await getApp();
	return { folders: editor.folders() };
};
