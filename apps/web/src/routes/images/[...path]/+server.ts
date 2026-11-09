import { getApp } from '#lib/server/app-state.ts';
import { serveImage } from '#lib/server/images.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, request }) => {
	const { config } = await getApp();
	return serveImage(config, params.path, request);
};
