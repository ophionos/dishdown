import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { getApp } from '#lib/server/app-state.ts';
import { SuggestError } from '#lib/server/suggest-store.ts';
import { parseSuggestQuery } from '#lib/suggest-types.ts';
import type { RequestHandler } from './$types';

/**
 * Suggestions for a plan slot (`?date=&mealTypeId=`) or for no slot, with
 * `?mode=` (default: the active mode) and `?limit=` (SuggestData). Never
 * cached: the order has a random tiebreaker.
 */
export const GET: RequestHandler = async ({ url }) => {
	const query = parseSuggestQuery(url.searchParams);
	if (typeof query === 'string') error(400, query, BAD_REQUEST);
	const { suggest } = await getApp();
	try {
		return json(suggest.suggest(query), { headers: { 'cache-control': 'no-store' } });
	} catch (e) {
		if (e instanceof SuggestError) error(e.status, e.message, errorProps(e));
		throw e;
	}
};
