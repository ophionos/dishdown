import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { readJson } from '#lib/server/read-json.ts';
import { getApp } from '#lib/server/app-state.ts';
import { TrashError } from '#lib/server/trash-store.ts';
import { parseTrashOp, type TrashData } from '#lib/trash-types.ts';
import type { RequestHandler } from './$types';

const NO_STORE = { 'cache-control': 'no-store' };

/** The notes in the trash (TrashData). */
export const GET: RequestHandler = async () => {
	const { trash } = await getApp();
	return json({ entries: await trash.list() } satisfies TrashData, { headers: NO_STORE });
};

/** Applies one TrashOp (JSON body) and answers a TrashResult. */
export const POST: RequestHandler = async ({ request }) => {
	const body = await readJson(request);
	const op = parseTrashOp(body);
	if (typeof op === 'string') error(400, op, BAD_REQUEST);
	const { trash } = await getApp();
	try {
		return json(await trash.apply(op), { headers: NO_STORE });
	} catch (e) {
		if (e instanceof TrashError) error(e.status, e.message, errorProps(e));
		throw e;
	}
};
