import { getApp } from '#lib/server/app-state.ts';
import type { AccessTokenView } from '#lib/access-token-types.ts';
import type { ShareLinkView } from '#lib/share-types.ts';
import type { ModesData } from '#lib/suggest-types.ts';
import type { NutritionSourcesData } from '#lib/nutrition-types.ts';
import type { TrashEntry } from '#lib/trash-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({
	depends
}): Promise<{
	suggester: ModesData;
	shares: ShareLinkView[];
	feedTokens: AccessTokenView[];
	apiTokens: AccessTokenView[];
	nutrition: NutritionSourcesData;
	trash: TrashEntry[];
}> => {
	depends('dishdown:settings');
	depends('dishdown:shares');
	depends('dishdown:tokens');
	depends('dishdown:trash');
	const { suggest, shares, tokens, nutrition, trash } = await getApp();
	return {
		suggester: suggest.modesData(),
		shares: shares.all(),
		feedTokens: tokens.all('plan:feed'),
		apiTokens: tokens.all('api'),
		// Each table file is read once and kept as a small summary; no table stays in memory.
		nutrition: await nutrition.sources(),
		trash: await trash.list()
	};
};
