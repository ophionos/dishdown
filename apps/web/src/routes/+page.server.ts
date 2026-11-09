import { getApp } from '#lib/server/app-state.ts';
import { galleryPageData } from '#lib/server/recipe-view.ts';
import type { GalleryPageData } from '#lib/recipe-types.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (): Promise<GalleryPageData> => {
	const { index, config } = await getApp();
	return galleryPageData(index, config.locale);
};
