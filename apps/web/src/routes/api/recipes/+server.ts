import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { getApp } from '#lib/server/app-state.ts';
import { EditError } from '#lib/server/recipe-edit-store.ts';
import { parseCreateRequest } from '#lib/recipe-edit-types.ts';
import type { RequestHandler } from './$types';

/** Creates a recipe note from a CreateRequest (JSON body) and answers `{ slug }`. */
export const POST: RequestHandler = async ({ request }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		error(400, 'The body must be JSON.', BAD_REQUEST);
	}
	const req = parseCreateRequest(body);
	if (typeof req === 'string') error(400, req, BAD_REQUEST);
	const { editor } = await getApp();
	try {
		return json(await editor.create(req), { status: 201, headers: { 'cache-control': 'no-store' } });
	} catch (e) {
		if (e instanceof EditError) error(e.status, e.message, errorProps(e));
		throw e;
	}
};
