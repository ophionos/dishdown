import { error } from '@sveltejs/kit';
import { READ_ONLY_USER_MESSAGE } from '#lib/server/role-guard.ts';
import { errorProps } from '#lib/error-codes.ts';
import { getApp } from '#lib/server/app-state.ts';
import { EditError } from '#lib/server/recipe-edit-store.ts';
import { galleryPageData } from '#lib/server/recipe-view.ts';
import type { EditPageData } from '#lib/recipe-edit-types.ts';
import type { PageServerLoad } from './$types';

/** Reads the note from disk now, so the form starts from the current file. */
export const load: PageServerLoad = async ({ params, depends, locals }): Promise<EditPageData> => {
	// A read-only sign-in (#139) cannot write a note: the server refuses the save, so the page is refused too.
	if (locals.role === 'read-only') error(403, READ_ONLY_USER_MESSAGE, { code: 'readOnlyUser' });
	depends('dishdown:recipe');
	const { editor, index, config } = await getApp();
	try {
		const data = await editor.load(params.slug);
		// The gallery's cached data already holds the distinct tags: no second scan.
		return { ...data, knownTags: galleryPageData(index, config.locale).tags };
	} catch (e) {
		if (e instanceof EditError) error(e.status, e.message, errorProps(e));
		throw e;
	}
};
