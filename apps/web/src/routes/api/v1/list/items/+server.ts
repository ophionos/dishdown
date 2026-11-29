import { getApp } from '#lib/server/app-state.ts';
import { apiAddItem } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** Adds a manual item (`{ text, requestId? }`) and answers the list (ApiList). See docs/api.md. */
export const POST: RequestHandler = async (event) => {
	const { grocery } = await getApp();
	return apiRoute(event, ({ body, userId }) => apiAddItem(grocery, body, userId), 201);
};
