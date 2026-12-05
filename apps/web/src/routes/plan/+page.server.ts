import { todayPlanDate } from '@dishdown/core';
import { requireFeature } from '#lib/server/require-feature.ts';
import { getApp } from '#lib/server/app-state.ts';
import { weekParam, type PlanData, type PlanRecipeOption } from '#lib/plan-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({
	depends,
	url
}): Promise<{ plan: PlanData; recipes: PlanRecipeOption[]; today: string }> => {
	depends('dishdown:plan');
	const app = await getApp();
	requireFeature(app, 'plan');
	const { plan } = app;
	// The server's date (TZ), for the first render. The page uses the device's
	// date after mount.
	return { plan: plan.week(weekParam(url.searchParams.get('week'))), recipes: plan.recipeOptions(), today: todayPlanDate() };
};
