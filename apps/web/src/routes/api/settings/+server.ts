import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST } from '#lib/error-codes.ts';
import { readJson } from '#lib/server/read-json.ts';
import { getApp } from '#lib/server/app-state.ts';
import { parseSettingsOp } from '#lib/settings-types.ts';
import type { RequestHandler } from './$types';

const NO_STORE = { 'cache-control': 'no-store' };

/**
 * Applies one SettingsOp (JSON body, #65): the household's clock format, or a feature
 * toggle (#124). Answers the value now stored: `{ clockFormat }`, or `{ features, effective }`.
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await readJson(request);
	const op = parseSettingsOp(body);
	if (typeof op === 'string') error(400, op, BAD_REQUEST);
	const app = await getApp();
	if (op.op === 'setFeature') {
		app.features.set(op.feature, op.on);
		return json({ features: app.features.own(), effective: app.features.effective() }, { headers: NO_STORE });
	}
	app.display.setClockFormat(op.format);
	return json({ clockFormat: app.display.clockFormat() }, { headers: NO_STORE });
};
