import { getApp } from '#lib/server/app-state.ts';
import { apiRemovePantryItem } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** Removes a pantry line (`{ line, text }`, as the pantry read them) and answers the pantry (ApiPantry). See docs/api.md. */
export const POST: RequestHandler = async (event) => {
	const { pantry, grocery, config } = await getApp();
	return apiRoute(event, ({ body }) => apiRemovePantryItem(pantry, grocery, body, config.locale));
};
