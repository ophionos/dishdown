import { getApp } from '#lib/server/app-state.ts';
import { apiRecipes } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** Searches recipes: `?q=&tag=&ingredient=&limit=` (ApiRecipes). See docs/api.md. */
export const GET: RequestHandler = async (event) => {
	const { index, config } = await getApp();
	const q = event.url.searchParams;
	return apiRoute(event, () =>
		apiRecipes(
			index,
			{
				q: q.get('q') ?? undefined,
				tags: q.getAll('tag'),
				ingredients: q.getAll('ingredient'),
				limit: q.get('limit') ?? undefined
			},
			event.url.origin,
			config.locale
		)
	);
};
