import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { getApp } from '#lib/server/app-state.ts';
import { PlanOpError } from '#lib/server/plan-store.ts';
import { parsePlanOp, weekParam, type PlanAnswer, type PlanSkippedMeal } from '#lib/plan-types.ts';
import type { RequestHandler } from './$types';

const NO_STORE = { 'cache-control': 'no-store' };

/** The week that holds `?week=` (default: this week), and the queue (PlanData). */
export const GET: RequestHandler = async ({ url }) => {
	const { plan } = await getApp();
	return json(plan.week(weekParam(url.searchParams.get('week'))), { headers: NO_STORE });
};

/** Applies one PlanOp (JSON body) and answers with the week of `?week=`. */
export const POST: RequestHandler = async ({ request, url, locals }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		error(400, 'The body must be JSON.', BAD_REQUEST);
	}
	const op = parsePlanOp(body);
	if (typeof op === 'string') error(400, op, BAD_REQUEST);
	const { plan } = await getApp();
	let skipped: PlanSkippedMeal[];
	try {
		skipped = plan.apply(op, locals.userId);
	} catch (e) {
		if (e instanceof PlanOpError) error(e.status, e.message, errorProps(e));
		throw e;
	}
	const week = plan.week(weekParam(url.searchParams.get('week')));
	const answer: PlanAnswer = op.op === 'addToList' ? { ...week, skipped } : week;
	return json(answer, { headers: NO_STORE });
};
