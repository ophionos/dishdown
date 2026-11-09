import { getApp } from '#lib/server/app-state.ts';
import type { RequestHandler } from './$types';

/**
 * The pages the service worker saves for offline use: the gallery, the list
 * and every recipe. The worker fetches each page and its `__data.json`.
 */
export const GET: RequestHandler = async () => {
	const { index } = await getApp();
	const pages = ['/', '/list', '/plan', ...index.all().map((r) => `/recipes/${encodeURIComponent(r.slug)}`)];
	return Response.json({ pages }, { headers: { 'cache-control': 'no-store' } });
};
