import { getApp } from '#lib/server/app-state.ts';
import { weekParam, type PlanData, type PlanRecipeOption } from '#lib/plan-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ depends, url }): Promise<{ plan: PlanData; recipes: PlanRecipeOption[] }> => {
	depends('dishdown:plan');
	const { plan } = await getApp();
	return { plan: plan.week(weekParam(url.searchParams.get('week'))), recipes: plan.recipeOptions() };
};
