import { error, json } from '@sveltejs/kit';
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
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		error(400, 'The body must be JSON.');
	}
	const op = parseShareOp(body);
	if (typeof op === 'string') error(400, op);
	const { shares } = await getApp();
	try {
		return json({ link: shares.apply(op, locals.userId) }, { status: op.op === 'create' ? 201 : 200, headers: NO_STORE });
	} catch (e) {
		if (e instanceof ShareError) error(e.status, e.message);
		throw e;
	}
};
