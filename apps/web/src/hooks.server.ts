import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { getApp } from '#lib/server/app-state.ts';

/**
 * Runs once before the first request. adapter-node awaits it at startup, so an
 * invalid configuration (for example an unknown DISHDOWN_LOCALE) stops the
 * process with the error before it listens. SvelteKit also runs this hook while
 * building (analyse and prerender); the index is skipped then, so the build
 * needs no data folder.
 */
export const init: ServerInit = async () => {
	if (building) return;
	await getApp();
};

/**
 * Auth goes here, in one handler (DESIGN.md §7), so a new mode is one branch.
 * Mode "none" is the only one so far: no login, no user id.
 */
export const handle: Handle = async ({ event, resolve }) => {
	event.locals.userId = null;
	return resolve(event);
};
