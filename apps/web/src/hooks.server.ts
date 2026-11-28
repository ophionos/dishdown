import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { getApp } from '#lib/server/app-state.ts';
import { isSharePath } from '#lib/share-types.ts';
import { peerAddress } from '#lib/server/auth.ts';
import { authAnswer } from '#lib/server/auth-answer.ts';
import { THEME_COOKIE, parseTheme } from '#lib/theme.ts';
import { LANGUAGE_COOKIE, parseLanguage } from '#lib/i18n/languages.ts';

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
 * All auth is here, in one handler: `Authenticator` in
 * `lib/server/auth.ts` decides, so a new mode is one branch there. Build
 * assets and `static/` files are served by adapter-node before this hook.
 */
export const handle: Handle = async ({ event, resolve }) => {
	const { auth, config } = await getApp();
	// The language is the layout load's: cookie, else config. The 401 and 403 answers use it too.
	const language = parseLanguage(event.cookies.get(LANGUAGE_COOKIE)) ?? config.language;
	const result = await auth.check(event.url.pathname, event.request.headers, peerAddress(event));
	if (result.kind !== 'user') return authAnswer(result, language);
	event.locals.userId = result.userId;
	// The only call of `resolve`: it renders the device's theme and UI language into the
	// page. `transformPageChunk` runs on HTML pages only, so other
	// responses are untouched.
	const theme = parseTheme(event.cookies.get(THEME_COOKIE));
	const response = await resolve(event, {
		transformPageChunk: ({ html }) => html.replace('%dishdown.theme%', theme).replace('%dishdown.lang%', language)
	});
	if (isSharePath(event.url.pathname)) {
		// The token is in the address: it must not reach another site in a Referer
		// header (a note can show an external image or link), and no search engine
		// or shared cache keeps the page.
		response.headers.set('referrer-policy', 'no-referrer');
		response.headers.set('x-robots-tag', 'noindex, nofollow');
		if (!response.headers.has('cache-control')) response.headers.set('cache-control', 'private, no-store');
	}
	return response;
};
