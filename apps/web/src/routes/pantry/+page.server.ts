import { requireFeature } from '#lib/server/require-feature.ts';
import { getApp } from '#lib/server/app-state.ts';
import type { PantryPageData } from '#lib/pantry-types.ts';
import type { PageServerLoad } from './$types';

// A pantry change notifies the list's subscribers (and its SSE stream), so the
// page shares the list's key. The page reloads only when the SSE revision differs from
// `revision` (#172). It is read before pantry.md, so a change during the read reloads again.
export const load: PageServerLoad = async ({ depends }): Promise<{ pantry: PantryPageData; revision: number }> => {
	depends('dishdown:list');
	const app = await getApp();
	requireFeature(app, 'pantry');
	const revision = app.grocery.revision;
	return { pantry: await app.pantry.page(), revision };
};
