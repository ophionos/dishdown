import { getApp } from '#lib/server/app-state.ts';
import { apiAddPantryItem } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** Adds a pantry line (`{ text, group? }`) and answers the pantry (ApiPantry). See docs/api.md. */
export const POST: RequestHandler = async (event) => {
	const { pantry, grocery, config } = await getApp();
	return apiRoute(event, ({ body }) => apiAddPantryItem(pantry, grocery, body, config.locale), 201);
};
