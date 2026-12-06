import { getApp } from '#lib/server/app-state.ts';
import { apiAddPlanToList, requireApiFeature } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** Puts the planned meals of `{ from, to }` on the list; needs the Meal plan too. Answers the list and `skipped`. See docs/api.md. */
export const POST: RequestHandler = async (event) => {
	const { grocery, plan, features } = await getApp();
	return apiRoute(event, ({ body, userId }) => {
		requireApiFeature(features.effective(), 'plan');
		return apiAddPlanToList(plan, grocery, body, userId);
	});
};
