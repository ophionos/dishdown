import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { getApp } from '#lib/server/app-state.ts';
import { applyNutritionOp, type NutritionOpAnswer } from '#lib/server/nutrition/nutrition-op.ts';
import { NutritionError } from '#lib/server/nutrition/nutrition-store.ts';
import { parseNutritionOp } from '#lib/nutrition-types.ts';
import type { RequestHandler } from './$types';

const NO_STORE = { 'cache-control': 'no-store' };

/** Applies one NutritionOp (JSON body, #44): an estimate, a search, or a change of mapping.json or the source order. */
export const POST: RequestHandler = async ({ request }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		error(400, 'The body must be JSON.', BAD_REQUEST);
	}
	const op = parseNutritionOp(body);
	if (typeof op === 'string') error(400, op, BAD_REQUEST);
	const app = await getApp();
	let answer: NutritionOpAnswer;
	try {
		answer = await applyNutritionOp(app, op);
	} catch (e) {
		if (e instanceof NutritionError) error(e.status, e.message, errorProps(e));
		throw e;
	}
	return json(answer, { headers: NO_STORE });
};
