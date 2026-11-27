import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { getApp } from '#lib/server/app-state.ts';
import { EditError } from '#lib/server/recipe-edit-store.ts';
import { parseEditOp } from '#lib/recipe-edit-types.ts';
import type { RequestHandler } from './$types';

/** Applies one EditOp (JSON body) and answers `{ slug }`, which is new after a rename. */
export const POST: RequestHandler = async ({ request, params }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		error(400, 'The body must be JSON.', BAD_REQUEST);
	}
	const op = parseEditOp(body);
	if (typeof op === 'string') error(400, op, BAD_REQUEST);
	const { editor } = await getApp();
	try {
		return json(await editor.apply(params.slug, op), { headers: { 'cache-control': 'no-store' } });
	} catch (e) {
		if (e instanceof EditError) error(e.status, e.message, errorProps(e));
		throw e;
	}
};
