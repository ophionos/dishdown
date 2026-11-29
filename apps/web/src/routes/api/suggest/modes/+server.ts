import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { readJson } from '#lib/server/read-json.ts';
import { getApp } from '#lib/server/app-state.ts';
import { SuggestError } from '#lib/server/suggest-store.ts';
import { parseModeOp } from '#lib/suggest-types.ts';
import type { RequestHandler } from './$types';

const NO_STORE = { 'cache-control': 'no-store' };

/** The suggester modes, with the fields and tags the editor offers (ModesData). */
export const GET: RequestHandler = async () => {
	const { suggest } = await getApp();
	return json(suggest.modesData(), { headers: NO_STORE });
};

/** Applies one ModeOp (JSON body) and answers with ModesData. */
export const POST: RequestHandler = async ({ request }) => {
	const body = await readJson(request);
	const op = parseModeOp(body);
	if (typeof op === 'string') error(400, op, BAD_REQUEST);
	const { suggest } = await getApp();
	try {
		suggest.applyMode(op);
	} catch (e) {
		if (e instanceof SuggestError) error(e.status, e.message, errorProps(e));
		throw e;
	}
	return json(suggest.modesData(), { headers: NO_STORE });
};
