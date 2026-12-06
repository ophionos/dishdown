import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST } from '#lib/error-codes.ts';
import { readJson } from '#lib/server/read-json.ts';
import { getApp } from '#lib/server/app-state.ts';
import { requireShare, sharedCheck, sharedListData } from '#lib/server/shared-pages.ts';
import type { RequestHandler } from './$types';

const NO_STORE = { 'cache-control': 'no-store' };

/** The list of a list link (#140): SharedListData. */
export const GET: RequestHandler = async ({ params }) => {
	const app = await getApp();
	const link = requireShare(app, params.token, ['list']);
	return json(sharedListData(app, link), { headers: NO_STORE });
};

/**
 * The one change a list link allows: `{ "key", "checked" }` sets an item's
 * check-off (a state, never a toggle). Answers the list after it.
 */
export const POST: RequestHandler = async ({ params, request }) => {
	const body = await readJson(request);
	const o = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : null;
	if (!o || typeof o.key !== 'string' || o.key === '' || o.key.length > 500 || typeof o.checked !== 'boolean') {
		error(400, 'The body must be { "key": an item key, "checked": true or false }.', BAD_REQUEST);
	}
	const app = await getApp();
	const link = requireShare(app, params.token, ['list']);
	return json(sharedCheck(app, link, o.key, o.checked), { headers: NO_STORE });
};
