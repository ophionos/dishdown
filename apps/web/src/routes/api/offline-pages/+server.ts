import { getApp } from '#lib/server/app-state.ts';
import type { RequestHandler } from './$types';

/**
 * The pages the service worker saves for offline use: the gallery, the list,
 * the pantry, the plan and every recipe. A page of a feature that is turned off (#124) is left out. The worker fetches each page and its `__data.json`.
 */
export const GET: RequestHandler = async () => {
	const { index, features } = await getApp();
	const on = features.effective();
	const pages = [
		'/',
		...(on.list ? ['/list'] : []),
		...(on.pantry ? ['/pantry'] : []),
		...(on.plan ? ['/plan'] : []),
		...index.all().map((r) => `/recipes/${encodeURIComponent(r.slug)}`)
	];
	return Response.json({ pages }, { headers: { 'cache-control': 'no-store' } });
};
