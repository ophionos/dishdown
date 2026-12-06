import { getApp } from '#lib/server/app-state.ts';
import { apiMoveMeal } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** Moves a meal (`{ id, date, mealType? }`) and answers it as `{ meal }`. See docs/api.md. */
export const POST: RequestHandler = async (event) => {
	const { plan } = await getApp();
	return apiRoute(event, ({ body, userId }) => apiMoveMeal(plan, body, userId, event.url.origin));
};
