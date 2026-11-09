import type { ServerInit } from '@sveltejs/kit/hooks';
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
