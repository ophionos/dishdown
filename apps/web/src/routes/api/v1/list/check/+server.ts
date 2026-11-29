import { getApp } from '#lib/server/app-state.ts';
import { apiCheckItem } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** Checks off or unchecks an item (`{ key, checked }`) and answers the list (ApiList). See docs/api.md. */
export const POST: RequestHandler = async (event) => {
	const { grocery } = await getApp();
	return apiRoute(event, ({ body, userId }) => apiCheckItem(grocery, body, userId));
};
