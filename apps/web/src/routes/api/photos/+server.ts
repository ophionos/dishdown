import { error, json } from '@sveltejs/kit';
import { errorProps } from '#lib/error-codes.ts';
import { getApp } from '#lib/server/app-state.ts';
import { HistoryOpError } from '#lib/server/cook-history-store.ts';
import { MAX_PHOTO_BYTES } from '#lib/history-types.ts';
import type { RequestHandler } from './$types';

/**
 * Saves a cook history photo. The body is the image itself (image/jpeg,
 * image/webp or image/png), not a form: no multipart parser, and no
 * form-origin check to trip behind a proxy. The page resizes the photo first.
 * Answers with the path to put in a history op.
 */
export const POST: RequestHandler = async ({ request }) => {
	const length = Number(request.headers.get('content-length') ?? 0);
	if (length > MAX_PHOTO_BYTES) {
		error(413, `The photo is larger than ${MAX_PHOTO_BYTES / 1024} KB.`, { code: 'uploadTooLarge', params: { what: 'photo', kb: MAX_PHOTO_BYTES / 1024 } });
	}
	const bytes = new Uint8Array(await request.arrayBuffer());
	const { history } = await getApp();
	try {
		return json(await history.savePhoto(bytes, request.headers.get('content-type')), { status: 201 });
	} catch (e) {
		if (e instanceof HistoryOpError) error(e.status, e.message, errorProps(e));
		throw e;
	}
};
