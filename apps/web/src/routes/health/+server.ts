import { getHealth } from '#lib/server/health.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => {
	return Response.json(getHealth(), { headers: { 'cache-control': 'no-store' } });
};
