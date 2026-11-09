import { getApp } from '#lib/server/app-state.ts';
import { changeStream } from '#lib/server/sse.ts';
import type { RequestHandler } from './$types';

/** Live list updates: `event: change` after every write (lib/server/sse.ts). */
export const GET: RequestHandler = async ({ request }) => {
	const { grocery } = await getApp();
	return changeStream(grocery, request.signal);
};
