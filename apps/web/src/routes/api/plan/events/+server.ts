import { getApp } from '#lib/server/app-state.ts';
import { changeStream } from '#lib/server/sse.ts';
import type { RequestHandler } from './$types';

/** Live plan updates: `event: change` after every write (lib/server/sse.ts). */
export const GET: RequestHandler = async ({ request }) => {
	const { plan } = await getApp();
	return changeStream(plan, request.signal);
};
