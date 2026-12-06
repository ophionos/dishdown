import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { readJson } from '#lib/server/read-json.ts';
import { READ_ONLY_USER_MESSAGE, readOnlyOpAllowed } from '#lib/server/role-guard.ts';
import { getApp } from '#lib/server/app-state.ts';
import { ListOpError } from '#lib/server/grocery-store.ts';
import { applyListOp } from '#lib/server/list-op.ts';
import { isPantryOp, parseListOp, type ListAnswer } from '#lib/grocery-types.ts';
import type { RequestHandler } from './$types';

const NO_STORE = { 'cache-control': 'no-store' };

/** The consolidated list (GroceryListData). */
export const GET: RequestHandler = async () => {
	const { grocery } = await getApp();
	return json(grocery.list(), { headers: NO_STORE });
};

/** Applies one ListOp (JSON body) and answers with the list after it. */
export const POST: RequestHandler = async ({ request, locals }) => {
	const body = await readJson(request);
	const op = parseListOp(body);
	if (typeof op === 'string') error(400, op, BAD_REQUEST);
	// The read-only role (#139): `handle` lets this route through for check-offs only.
	if (!readOnlyOpAllowed('/api/list', op.op, locals.role)) error(403, READ_ONLY_USER_MESSAGE, { code: 'readOnlyUser' });
	const app = await getApp();
	// The pantry ops write pantry.md: refused while the Pantry feature is off (#124).
	if (isPantryOp(op) && !app.features.effective().pantry) error(404, 'This feature is turned off in Settings.', { code: 'featureOff' });
	let answer: ListAnswer;
	try {
		answer = await applyListOp(app, op, locals.userId);
	} catch (e) {
		if (e instanceof ListOpError) error(e.status, e.message, errorProps(e));
		throw e;
	}
	return json(answer, { headers: NO_STORE });
};
