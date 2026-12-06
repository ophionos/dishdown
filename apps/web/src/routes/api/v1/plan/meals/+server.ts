import { getApp } from '#lib/server/app-state.ts';
import { apiAddMeal } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** Adds a meal (`{ date, mealType?, recipe? | label?, scale?, redomPortions?, requestId? }`): 201 `{ meal }`, or 200 `{ meal: null }` for a replay. See docs/api.md. */
export const POST: RequestHandler = async (event) => {
	const { plan } = await getApp();
	return apiRoute(
		event,
		({ body, userId }) => apiAddMeal(plan, body, userId, event.url.origin),
		(answer: { meal: unknown }) => (answer.meal === null ? 200 : 201)
	);
};
