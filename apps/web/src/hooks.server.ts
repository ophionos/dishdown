import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { getApp } from '#lib/server/app-state.ts';
import { isSharePath } from '#lib/share-types.ts';
import { peerAddress } from '#lib/server/auth.ts';
import { authAnswer } from '#lib/server/auth-answer.ts';
import { readOnlyAnswer, readOnlyGate } from '#lib/server/role-guard.ts';
import { routePath } from '#lib/server/route-path.ts';
import { withSecurityHeaders } from '#lib/server/security-headers.ts';
import { THEME_COOKIE, parseTheme } from '#lib/theme.ts';
import { LANGUAGE_COOKIE, parseLanguage } from '#lib/i18n/languages.ts';
import { featureGate } from '#lib/feature-types.ts';
import { bearerToken, feedToken, isApiPath, isFeedPath, isReadMethod, READ_ONLY_TOKEN_MESSAGE } from '#lib/access-token-types.ts';

const FEATURE_OFF_MESSAGE = 'This feature is turned off in Settings.';

/** A missing, unknown, revoked or wrong-scope API token: the same answer for each. */
function apiUnauthorized(): Response {
	return new Response(JSON.stringify({ message: 'This needs an API token: "Authorization: Bearer <token>".' }), {
		status: 401,
		headers: { 'content-type': 'application/json', 'www-authenticate': 'Bearer', 'cache-control': 'no-store' }
	});
}

/** A read-only API token (#125) on a write route. */
function apiReadOnly(): Response {
	return new Response(JSON.stringify({ message: READ_ONLY_TOKEN_MESSAGE, code: 'readOnlyToken' }), {
		status: 403,
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
	});
}

/** The feed's token is in its address: no Referer, no search engine, no shared cache. */
const FEED_HEADERS: Readonly<Record<string, string>> = {
	'referrer-policy': 'no-referrer',
	'x-robots-tag': 'noindex, nofollow',
	'cache-control': 'private, no-store'
};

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
const answer: Handle = async ({ event, resolve }) => {
	const app = await getApp();
	const { auth, config, tokens } = app;
	// The language is the layout load's: cookie, else config. The 401 and 403 answers use it too.
	const language = parseLanguage(event.cookies.get(LANGUAGE_COOKIE)) ?? config.language;
	// Every check below uses the path as Kit matches it to a route, not the raw one.
	const path = routePath(event.url.pathname);
	const feed = isFeedPath(path);
	if (feed) {
		// The calendar feed (#34): the token in the path is the credential, in every
		// auth mode (a calendar app cannot log in). Only a `plan:feed` token opens it;
		// an unknown, revoked or API token gets the same 404.
		const token = feedToken(path);
		const view = token === null ? null : tokens.verify(token, 'plan:feed');
		if (!view) return new Response('Not found', { status: 404, headers: FEED_HEADERS });
		event.locals.userId = null;
		event.locals.role = 'read-only';
		event.locals.feedToken = view;
	} else if (isApiPath(path)) {
		// The API and MCP (#40): only an `api` token in `Authorization: Bearer`, in every
		// auth mode. A login or a proxy header does not open them, so a browser session
		// cannot be used against them from another site. A change records the token name.
		const token = bearerToken(event.request.headers.get('authorization'));
		const view = token === null ? null : tokens.verify(token, 'api');
		if (!view) return apiUnauthorized();
		// A read token (#125) is refused on every REST write. `/mcp` is always a POST:
		// mcp.ts refuses its write tools instead.
		if (!view.canWrite && path !== '/mcp' && !isReadMethod(event.request.method)) return apiReadOnly();
		event.locals.userId = view.name;
		// The token's own flag decides (#125); the role only mirrors it.
		event.locals.role = view.canWrite ? 'full' : 'read-only';
		event.locals.apiToken = view;
	} else {
		const result = await auth.check(path, event.request.headers, peerAddress(event));
		if (result.kind !== 'user') return authAnswer(result, language);
		event.locals.userId = result.userId;
		event.locals.role = result.role;
		// The read-only role (#139): every change but a check-off is refused here, not only hidden.
		if (readOnlyGate(path, event.request.method, result.role) === 'refuse') return readOnlyAnswer();
	}
	// Household feature toggles (#124): an endpoint of a feature that is off answers 404 and never
	// reaches its route. A page route goes on: its load throws the 404 (`requireFeature`), so the
	// normal error page renders, also for the client's `__data.json` request.
	const gate = featureGate(path, app.features.effective());
	if (gate === 'json') {
		return new Response(JSON.stringify({ message: FEATURE_OFF_MESSAGE, code: 'featureOff' }), {
			status: 404,
			headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
		});
	}
	if (gate === 'feed') return new Response('Not found', { status: 404, headers: FEED_HEADERS });
	if (gate === 'plain') return new Response(FEATURE_OFF_MESSAGE, { status: 404, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
	// The only call of `resolve`: it renders the device's theme and UI language into the
	// page. `transformPageChunk` runs on HTML pages only, so other
	// responses are untouched.
	const theme = parseTheme(event.cookies.get(THEME_COOKIE));
	const response = await resolve(event, {
		transformPageChunk: ({ html }) => html.replace('%dishdown.theme%', theme).replace('%dishdown.lang%', language)
	});
	if (feed) {
		for (const [name, value] of Object.entries(FEED_HEADERS)) response.headers.set(name, value);
	} else if (isSharePath(path)) {
		// The token is in the address: it must not reach another site in a Referer
		// header (a note can show an external image or link), and no search engine
		// or shared cache keeps the page.
		response.headers.set('referrer-policy', 'no-referrer');
		response.headers.set('x-robots-tag', 'noindex, nofollow');
		if (!response.headers.has('cache-control')) response.headers.set('cache-control', 'private, no-store');
	}
	return response;
};

/** Every answer, also a refusal, gets the anti-framing and no-sniff headers (#81). */
export const handle: Handle = async (input) => withSecurityHeaders(await answer(input));
