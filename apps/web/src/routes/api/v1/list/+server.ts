import { getApp } from '#lib/server/app-state.ts';
import { apiList } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** The shopping list (ApiList). See docs/api.md. */
export const GET: RequestHandler = async (event) => {
	const { grocery } = await getApp();
	return apiRoute(event, () => apiList(grocery));
};
