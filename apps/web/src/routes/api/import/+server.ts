import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { getApp } from '#lib/server/app-state.ts';
import { ImportError } from '#lib/server/import/import-service.ts';
import { parseImportRequest, type ImportResponse } from '#lib/import-types.ts';
import type { RequestHandler } from './$types';

/** Reads a recipe from a web address or pasted text (an ImportRequest) and answers an ImportResponse. Writes nothing. */
export const POST: RequestHandler = async ({ request }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		error(400, 'The body must be JSON.', BAD_REQUEST);
	}
	const req = parseImportRequest(body);
	if (typeof req === 'string') error(400, req, BAD_REQUEST);
	const { importer } = await getApp();
	try {
		const result: ImportResponse = req.kind === 'url' ? await importer.fromUrl(req.url) : importer.fromText(req.text, req.title);
		return json(result, { headers: { 'cache-control': 'no-store' } });
	} catch (e) {
		if (e instanceof ImportError) error(e.status, e.message, errorProps(e));
		throw e;
	}
};
