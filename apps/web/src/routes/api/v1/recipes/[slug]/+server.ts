import { getApp } from '#lib/server/app-state.ts';
import { apiRecipe } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** One recipe by slug (ApiRecipe). See docs/api.md. */
export const GET: RequestHandler = async (event) => {
	const { index, config } = await getApp();
	return apiRoute(event, () => apiRecipe(index, event.params.slug, event.url.origin, config.locale));
};
