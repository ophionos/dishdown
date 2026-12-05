import { requireFeature } from '#lib/server/require-feature.ts';
import { getApp } from '#lib/server/app-state.ts';
import type { GroceryListData } from '#lib/grocery-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ depends }): Promise<{ list: GroceryListData; frequent: string[] }> => {
	depends('dishdown:list');
	const app = await getApp();
	requireFeature(app, 'list');
	const { grocery } = app;
	return { list: grocery.list(), frequent: grocery.frequentItems() };
};
