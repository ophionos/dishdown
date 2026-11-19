import { getApp } from '#lib/server/app-state.ts';
import { serveImage } from '#lib/server/images.ts';
import type { RequestHandler } from './$types';

/**
 * An image of a shared recipe (DESIGN.md §11 step 6e). Only the images that
 * the shared page refers to are served; every other path is a 404, as is any
 * path below a token that is not active.
 */
export const GET: RequestHandler = async ({ params, request }) => {
	const { config, shares } = await getApp();
	if (!shares.sharedImage(params.token, params.path)) {
		return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
	}
	const response = await serveImage(config, params.path, request);
	// A revoked link must stop serving at once: the browser asks again on every
	// use (a 304 with the ETag while the link is active), and no shared cache keeps the file.
	response.headers.set('cache-control', 'private, no-cache');
	return response;
};
