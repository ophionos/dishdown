import { getApp } from '#lib/server/app-state.ts';
import { apiList } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** The shopping list (ApiList); `?shop=` keeps one shop's items (#138). See docs/api.md. */
export const GET: RequestHandler = async (event) => {
	const { grocery } = await getApp();
	const shop = event.url.searchParams.get('shop');
	return apiRoute(event, () => apiList(grocery, shop === null ? {} : { shop }));
};
