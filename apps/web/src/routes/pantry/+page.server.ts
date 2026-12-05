import { requireFeature } from '#lib/server/require-feature.ts';
import { getApp } from '#lib/server/app-state.ts';
import type { PantryPageData } from '#lib/pantry-types.ts';
import type { PageServerLoad } from './$types';

// A pantry change notifies the list's subscribers (and its SSE stream), so the
// page shares the list's key.
export const load: PageServerLoad = async ({ depends }): Promise<{ pantry: PantryPageData }> => {
	depends('dishdown:list');
	const app = await getApp();
	requireFeature(app, 'pantry');
	const { pantry } = app;
	return { pantry: await pantry.page() };
};
