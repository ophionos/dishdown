import { getApp } from '#lib/server/app-state.ts';
import type { ModesData } from '#lib/suggest-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ depends }): Promise<{ suggester: ModesData }> => {
	depends('dishdown:settings');
	const { suggest } = await getApp();
	return { suggester: suggest.modesData() };
};
