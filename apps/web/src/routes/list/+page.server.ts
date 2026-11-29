import { getApp } from '#lib/server/app-state.ts';
import type { GroceryListData } from '#lib/grocery-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ depends }): Promise<{ list: GroceryListData; frequent: string[] }> => {
	depends('dishdown:list');
	const { grocery } = await getApp();
	return { list: grocery.list(), frequent: grocery.frequentItems() };
};
