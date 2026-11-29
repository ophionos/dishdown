import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { readJson } from '#lib/server/read-json.ts';
import { getApp } from '#lib/server/app-state.ts';
import { HistoryOpError } from '#lib/server/cook-history-store.ts';
import { parseHistoryOp } from '#lib/history-types.ts';
import type { RequestHandler } from './$types';

/** Applies one HistoryOp (JSON body) to the recipe and answers with its history. */
export const POST: RequestHandler = async ({ request, params, locals }) => {
	const body = await readJson(request);
	const op = parseHistoryOp(body);
	if (typeof op === 'string') error(400, op, BAD_REQUEST);
	const { history } = await getApp();
	try {
		return json({ history: await history.apply(params.slug, op, locals.userId) }, { headers: { 'cache-control': 'no-store' } });
	} catch (e) {
		if (e instanceof HistoryOpError) error(e.status, e.message, errorProps(e));
		throw e;
	}
};
