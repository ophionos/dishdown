import { json } from '@sveltejs/kit';
import { getHealth } from '$lib/server/health';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => {
	return json(getHealth(), { headers: { 'cache-control': 'no-store' } });
};
