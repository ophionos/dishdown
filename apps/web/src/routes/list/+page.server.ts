import { requireFeature } from '#lib/server/require-feature.ts';
import { getApp } from '#lib/server/app-state.ts';
import type { GroceryListData } from '#lib/grocery-types.ts';
import type { ShareLinkView } from '#lib/share-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ depends, locals }): Promise<{ list: GroceryListData; frequent: string[]; shares: ShareLinkView[] }> => {
	depends('dishdown:list');
	depends('dishdown:shares');
	const app = await getApp();
	requireFeature(app, 'list');
	const { grocery, shares } = app;
	// A read-only sign-in (#139) sees no share address.
	const links = app.features.effective().share && locals.role === 'full' ? shares.all().filter((l) => l.kind === 'list') : [];
	return { list: grocery.list(), frequent: grocery.frequentItems(), shares: links };
};
