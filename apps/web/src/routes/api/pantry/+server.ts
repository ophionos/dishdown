import { error, json } from '@sveltejs/kit';
import { PantryWriteError } from '@dishdown/core';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { readJson } from '#lib/server/read-json.ts';
import { getApp } from '#lib/server/app-state.ts';
import { ListOpError } from '#lib/server/grocery-store.ts';
import { parsePantryPageOp } from '#lib/pantry-types.ts';
import type { RequestHandler } from './$types';

const NO_STORE = { 'cache-control': 'no-store' };

/** The pantry page's data (PantryPageData). */
export const GET: RequestHandler = async () => {
	const { pantry } = await getApp();
	return json(await pantry.page(), { headers: NO_STORE });
};

/**
 * Applies one PantryPageOp (#114) to pantry.md and answers the page data
 * after it. A change notifies the list subscribers, as the list's own pantry
 * ops do, so open lists and pantry pages load again.
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await readJson(request);
	const op = parsePantryPageOp(body);
	if (typeof op === 'string') error(400, op, BAD_REQUEST);
	const { pantry, grocery, requests } = await getApp();
	let changed: boolean;
	try {
		changed = await pantry.applyPage(op, requests);
	} catch (e) {
		if (e instanceof PantryWriteError) {
			const refusal =
				e.code === 'conflict'
					? new ListOpError('conflict', e.message, 409)
					: e.code === 'fenced'
						? new ListOpError('pantryFenced', e.message)
						: new ListOpError('badRequest', e.message);
			error(refusal.status, refusal.message, errorProps(refusal));
		}
		throw e;
	}
	if (changed) grocery.notifyChanged();
	return json(await pantry.page(), { headers: NO_STORE });
};
