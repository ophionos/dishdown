import { getApp } from '#lib/server/app-state.ts';
import { requireShare } from '#lib/server/shared-pages.ts';
import { changeStream } from '#lib/server/sse.ts';
import type { RequestHandler } from './$types';

/** Live updates of a list link's page (#140): `event: change` after every list write, as `/api/list/events`. */
export const GET: RequestHandler = async ({ params, request }) => {
	const app = await getApp();
	requireShare(app, params.token, ['list']);
	return changeStream(app.grocery, request.signal);
};
