import { getApp } from '#lib/server/app-state.ts';
import type { ShareLinkView } from '#lib/share-types.ts';
import type { ModesData } from '#lib/suggest-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ depends }): Promise<{ suggester: ModesData; shares: ShareLinkView[] }> => {
	depends('dishdown:settings');
	depends('dishdown:shares');
	const { suggest, shares } = await getApp();
	return { suggester: suggest.modesData(), shares: shares.all() };
};
