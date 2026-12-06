import { getApp } from '#lib/server/app-state.ts';
import type { AccessTokenView } from '#lib/access-token-types.ts';
import type { FeatureFlags } from '#lib/feature-types.ts';
import type { ShareLinkView } from '#lib/share-types.ts';
import type { ModesData } from '#lib/suggest-types.ts';
import type { NutritionSourcesData } from '#lib/nutrition-types.ts';
import type { TrashEntry } from '#lib/trash-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({
	depends,
	locals
}): Promise<{
	suggester: ModesData;
	shares: ShareLinkView[];
	feedTokens: AccessTokenView[];
	apiTokens: AccessTokenView[];
	/** Null while Nutrition is turned off (#124): the table files are not read. */
	nutrition: NutritionSourcesData | null;
	/** The household's own feature settings (#124); the layout's `features` are the effective ones. */
	ownFeatures: FeatureFlags;
	/** True when AI import is set up on the server (`DISHDOWN_AI_URL`). */
	aiAvailable: boolean;
	trash: TrashEntry[];
}> => {
	depends('dishdown:settings');
	depends('dishdown:shares');
	depends('dishdown:tokens');
	depends('dishdown:trash');
	const { suggest, shares, tokens, nutrition, features, importer, trash } = await getApp();
	const on = features.effective();
	// A read-only sign-in (#139) sees no share or token address: either gives more rights than the role.
	const secrets = locals.role === 'full';
	return {
		suggester: suggest.modesData(),
		shares: on.share && secrets ? shares.all() : [],
		feedTokens: on.plan && secrets ? tokens.all('plan:feed') : [],
		apiTokens: secrets ? tokens.all('api') : [],
		// Each table file is read once and kept as a small summary; no table stays in memory.
		nutrition: on.nutrition ? await nutrition.sources() : null,
		ownFeatures: features.own(),
		aiAvailable: importer.aiAvailable,
		trash: await trash.list()
	};
};
