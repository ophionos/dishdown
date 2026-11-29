import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { getApp } from '#lib/server/app-state.ts';
import { ListOpError } from '#lib/server/grocery-store.ts';
import { applyListOp } from '#lib/server/list-op.ts';
import { parseListOp, type ListAnswer } from '#lib/grocery-types.ts';
import type { RequestHandler } from './$types';

const NO_STORE = { 'cache-control': 'no-store' };

/** The consolidated list (GroceryListData). */
export const GET: RequestHandler = async () => {
	const { grocery } = await getApp();
	return json(grocery.list(), { headers: NO_STORE });
};

/** Applies one ListOp (JSON body) and answers with the list after it. */
export const POST: RequestHandler = async ({ request, locals }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		error(400, 'The body must be JSON.', BAD_REQUEST);
	}
	const op = parseListOp(body);
	if (typeof op === 'string') error(400, op, BAD_REQUEST);
	const app = await getApp();
	let answer: ListAnswer;
	try {
		answer = await applyListOp(app, op, locals.userId);
	} catch (e) {
		if (e instanceof ListOpError) error(e.status, e.message, errorProps(e));
		throw e;
	}
	return json(answer, { headers: NO_STORE });
};
