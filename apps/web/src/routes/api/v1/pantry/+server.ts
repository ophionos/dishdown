import { getApp } from '#lib/server/app-state.ts';
import { apiPantry } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** The pantry: its groups and lines (ApiPantry). See docs/api.md. */
export const GET: RequestHandler = async (event) => {
	const { pantry, config } = await getApp();
	return apiRoute(event, () => apiPantry(pantry, config.locale));
};
