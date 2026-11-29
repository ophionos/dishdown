import { error } from '@sveltejs/kit';
import { addDays, todayPlanDate } from '@dishdown/core';
import { getApp } from '#lib/server/app-state.ts';
import { buildPlanFeed } from '#lib/server/ical.ts';
import { messagesFor } from '#lib/i18n/index.ts';
import type { RequestHandler } from './$types';

/** How far back the feed goes. All future meals are in it. */
const FEED_DAYS_BACK = 28;

/**
 * The meal plan as iCalendar (#34): `/feed/<token>.ics`. `handle` checks the
 * token and sets `locals.feedToken`; without it this route answers 404 too.
 */
export const GET: RequestHandler = async ({ locals, url }) => {
	if (!locals.feedToken) error(404, 'Not found');
	const { plan, config } = await getApp();
	const now = new Date();
	const m = messagesFor(config.language);
	const body = buildPlanFeed({
		...plan.since(addDays(todayPlanDate(now), -FEED_DAYS_BACK)),
		origin: url.origin,
		calendarName: `Dishdown: ${m.plan.pageTitle}`,
		leftoversWord: m.plan.leftovers,
		now
	});
	return new Response(body, {
		headers: {
			'content-type': 'text/calendar; charset=utf-8',
			'content-disposition': 'inline; filename="dishdown-plan.ics"'
		}
	});
};
