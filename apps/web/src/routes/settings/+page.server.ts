import { getApp } from '#lib/server/app-state.ts';
import type { AccessTokenView } from '#lib/access-token-types.ts';
import type { ShareLinkView } from '#lib/share-types.ts';
import type { ModesData } from '#lib/suggest-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({
	depends
}): Promise<{ suggester: ModesData; shares: ShareLinkView[]; feedTokens: AccessTokenView[]; apiTokens: AccessTokenView[] }> => {
	depends('dishdown:settings');
	depends('dishdown:shares');
	depends('dishdown:tokens');
	const { suggest, shares, tokens } = await getApp();
	return { suggester: suggest.modesData(), shares: shares.all(), feedTokens: tokens.all('plan:feed'), apiTokens: tokens.all('api') };
};
