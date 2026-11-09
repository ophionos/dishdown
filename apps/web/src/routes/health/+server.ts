import { getApp } from '#lib/server/app-state.ts';
import { getHealth } from '#lib/server/health.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	const { index } = await getApp();
	return Response.json(getHealth(index.size), { headers: { 'cache-control': 'no-store' } });
};
