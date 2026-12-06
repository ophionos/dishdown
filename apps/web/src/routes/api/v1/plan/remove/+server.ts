import { getApp } from '#lib/server/app-state.ts';
import { apiRemoveMeal } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** Removes a meal (`{ id }`), with its leftovers and list rows, and answers `{ removed }`. It cannot be undone. See docs/api.md. */
export const POST: RequestHandler = async (event) => {
	const { plan } = await getApp();
	return apiRoute(event, ({ body, userId }) => apiRemoveMeal(plan, body, userId));
};
