import { todayPlanDate } from '@dishdown/core';
import { requireFeature } from '#lib/server/require-feature.ts';
import { getApp } from '#lib/server/app-state.ts';
import { weekParam, type PlanData, type PlanRecipeOption } from '#lib/plan-types.ts';
import type { ShareLinkView } from '#lib/share-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({
	depends,
	url,
	locals
}): Promise<{ plan: PlanData; recipes: PlanRecipeOption[]; today: string; shares: ShareLinkView[] }> => {
	depends('dishdown:plan');
	depends('dishdown:shares');
	const app = await getApp();
	requireFeature(app, 'plan');
	const { plan } = app;
	// The server's date (TZ), for the first render. The page uses the device's
	// date after mount.
	const links = app.features.effective().share && locals.role === 'full' ? app.shares.all().filter((l) => l.kind === 'plan') : [];
	return {
		plan: plan.week(weekParam(url.searchParams.get('week'))),
		recipes: plan.recipeOptions(),
		today: todayPlanDate(),
		shares: links
	};
};
