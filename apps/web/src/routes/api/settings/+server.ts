import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST } from '#lib/error-codes.ts';
import { getApp } from '#lib/server/app-state.ts';
import { parseSettingsOp } from '#lib/settings-types.ts';
import type { RequestHandler } from './$types';

const NO_STORE = { 'cache-control': 'no-store' };

/** Applies one SettingsOp (JSON body, #65): the household's clock format. Answers the value now stored. */
export const POST: RequestHandler = async ({ request }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		error(400, 'The body must be JSON.', BAD_REQUEST);
	}
	const op = parseSettingsOp(body);
	if (typeof op === 'string') error(400, op, BAD_REQUEST);
	const app = await getApp();
	app.display.setClockFormat(op.format);
	return json({ clockFormat: app.display.clockFormat() }, { headers: NO_STORE });
};
