import { getApp } from '#lib/server/app-state.ts';
import { apiAddRecipeToList } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** Puts a recipe on the list (`{ recipe, scale?, includeStaples? }`) and answers the list (ApiList). See docs/api.md. */
export const POST: RequestHandler = async (event) => {
	const { grocery, index, config } = await getApp();
	return apiRoute(event, ({ body, userId }) => apiAddRecipeToList(grocery, index, body, userId, config.locale));
};
