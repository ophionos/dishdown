import { getApp } from '#lib/server/app-state.ts';
import { apiPlan } from '#lib/server/api-v1.ts';
import { apiRoute } from '#lib/server/api-v1-http.ts';
import type { RequestHandler } from './$types';

/** The dated meals of `?from=&to=` (default: today and the next 6 days) (ApiPlan). See docs/api.md. */
export const GET: RequestHandler = async (event) => {
	const { plan } = await getApp();
	const q = event.url.searchParams;
	return apiRoute(event, () => apiPlan(plan, { from: q.get('from'), to: q.get('to') }, event.url.origin));
};
