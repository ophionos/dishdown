import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { getApp } from '#lib/server/app-state.ts';
import { EditError } from '#lib/server/recipe-edit-store.ts';
import { MAX_TITLE } from '#lib/recipe-edit-types.ts';
import type { RequestHandler } from './$types';

/**
 * `GET ?to=<new title>`: what renaming this recipe would do to the links in
 * other notes (#127), as a `LinkUpdateSummary`. Nothing is written.
 */
export const GET: RequestHandler = async ({ url, params }) => {
	const to = url.searchParams.get('to')?.trim() ?? '';
	if (to === '' || to.length > MAX_TITLE || /[\r\n]/.test(to)) error(400, 'The new title is not valid.', BAD_REQUEST);
	const { editor } = await getApp();
	try {
		return json(await editor.previewLinks(params.slug, to), { headers: { 'cache-control': 'no-store' } });
	} catch (e) {
		if (e instanceof EditError) error(e.status, e.message, errorProps(e));
		throw e;
	}
};
