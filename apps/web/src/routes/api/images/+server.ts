import { error, json } from '@sveltejs/kit';
import { errorProps } from '#lib/error-codes.ts';
import { getApp } from '#lib/server/app-state.ts';
import { EditError } from '#lib/server/recipe-edit-store.ts';
import { MAX_PHOTO_BYTES } from '#lib/history-types.ts';
import { MAX_TITLE } from '#lib/recipe-edit-types.ts';
import type { RequestHandler } from './$types';

/**
 * Saves an image for file import (DESIGN.md §11 step 6, file import). The body
 * is the image itself (image/jpeg, image/webp or image/png), not a form; the
 * page resizes it first. `?title=` only shapes the server-made file name.
 * Answers `{ path }` for the `image` of a create.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	const length = Number(request.headers.get('content-length') ?? 0);
	if (length > MAX_PHOTO_BYTES) {
		error(413, `The image is larger than ${MAX_PHOTO_BYTES / 1024} KB.`, { code: 'uploadTooLarge', params: { what: 'image', kb: MAX_PHOTO_BYTES / 1024 } });
	}
	const title = (url.searchParams.get('title') ?? '').slice(0, MAX_TITLE);
	const bytes = new Uint8Array(await request.arrayBuffer());
	const { editor } = await getApp();
	try {
		return json(await editor.saveUpload(bytes, request.headers.get('content-type'), title), { status: 201, headers: { 'cache-control': 'no-store' } });
	} catch (e) {
		if (e instanceof EditError) error(e.status, e.message, errorProps(e));
		throw e;
	}
};
