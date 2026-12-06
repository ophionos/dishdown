import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { readJson } from '#lib/server/read-json.ts';
import { getApp } from '#lib/server/app-state.ts';
import { ShareError } from '#lib/server/share-store.ts';
import { parseShareOp, type SharesData } from '#lib/share-types.ts';
import type { RequestHandler } from './$types';

const NO_STORE = { 'cache-control': 'no-store' };

/** Every active share link (SharesData). */
export const GET: RequestHandler = async () => {
	const { shares } = await getApp();
	return json({ links: shares.all() } satisfies SharesData, { headers: NO_STORE });
};

/** Applies one ShareOp (JSON body). Answers `{ link }`: the new link for "create", null for "revoke". */
export const POST: RequestHandler = async ({ request, locals }) => {
	const body = await readJson(request);
	const op = parseShareOp(body);
	if (typeof op === 'string') error(400, op, BAD_REQUEST);
	const { shares, features } = await getApp();
	// A list or plan link needs its feature too (#140); a recipe link needs only Share links (the route's gate).
	if (op.op === 'create' && op.kind !== 'recipe' && !features.effective()[op.kind]) {
		error(404, 'This feature is turned off in Settings.', { code: 'featureOff' });
	}
	try {
		return json({ link: shares.apply(op, locals.userId) }, { status: op.op === 'create' ? 201 : 200, headers: NO_STORE });
	} catch (e) {
		if (e instanceof ShareError) error(e.status, e.message, errorProps(e));
		throw e;
	}
};
