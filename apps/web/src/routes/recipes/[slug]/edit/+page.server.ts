import { error } from '@sveltejs/kit';
import { errorProps } from '#lib/error-codes.ts';
import { getApp } from '#lib/server/app-state.ts';
import { EditError } from '#lib/server/recipe-edit-store.ts';
import type { EditData } from '#lib/recipe-edit-types.ts';
import type { PageServerLoad } from './$types';

/** Reads the note from disk now, so the form starts from the current file. */
export const load: PageServerLoad = async ({ params, depends }): Promise<EditData> => {
	depends('dishdown:recipe');
	const { editor } = await getApp();
	try {
		return await editor.load(params.slug);
	} catch (e) {
		if (e instanceof EditError) error(e.status, e.message, errorProps(e));
		throw e;
	}
};
