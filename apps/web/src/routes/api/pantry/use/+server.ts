import { error, json } from '@sveltejs/kit';
import { PantryWriteError } from '@dishdown/core';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { readJson } from '#lib/server/read-json.ts';
import { getApp, type AppState } from '#lib/server/app-state.ts';
import { ListOpError } from '#lib/server/grocery-store.ts';
import { applyPantryUseOp, pantryUsePlan } from '#lib/server/pantry-use.ts';
import { parsePantryUseOp } from '#lib/pantry-types.ts';
import { isScaleInRange, SCALE_RANGE_MESSAGE } from '#lib/scale-range.ts';
import type { RequestHandler } from './$types';

const NO_STORE = { 'cache-control': 'no-store' };

/** "Take from the pantry" (#132) needs Cook history too; the hook already refuses the path when the Pantry is off. */
function requireCookHistory(app: AppState): void {
	if (!app.features.effective().cookHistory) error(404, 'This feature is turned off in Settings.', { code: 'featureOff' });
}

function refuse(e: unknown): never {
	if (e instanceof ListOpError) error(e.status, e.message, errorProps(e));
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

/** The plan (PantryUsePlan) for `?slug=&scale=`. */
export const GET: RequestHandler = async ({ url }) => {
	const app = await getApp();
	requireCookHistory(app);
	const slug = url.searchParams.get('slug') ?? '';
	const scale = Number(url.searchParams.get('scale') ?? '1');
	if (!slug) error(400, '"slug" is required.', BAD_REQUEST);
	if (!isScaleInRange(scale)) error(400, SCALE_RANGE_MESSAGE, BAD_REQUEST);
	try {
		return json(await pantryUsePlan(app, slug, scale), { headers: NO_STORE });
	} catch (e) {
		refuse(e);
	}
};

/** Applies one PantryUseOp (JSON body) and answers PantryUseAnswer. */
export const POST: RequestHandler = async ({ request }) => {
	const op = parsePantryUseOp(await readJson(request));
	if (typeof op === 'string') error(400, op, BAD_REQUEST);
	const app = await getApp();
	requireCookHistory(app);
	try {
		return json(await applyPantryUseOp(app, op), { headers: NO_STORE });
	} catch (e) {
		refuse(e);
	}
};
