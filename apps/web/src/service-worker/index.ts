/**
 * Dishdown's service worker: the app works offline with the
 * recipes and the shopping list as they were last seen.
 *
 * - The app shell (the build's immutable files and `static/`) is cache-first,
 *   in a cache named after the build version.
 * - Pages, their `__data.json` and `GET /api/list` are network-first. A slow
 *   network falls back to the saved copy after NETWORK_TIMEOUT_MS; the
 *   request still finishes and refreshes the copy.
 * - Images are served from the cache and refreshed in the background.
 * - Every page is saved once after install, and again when a page asks and the
 *   last pass is older than WARM_INTERVAL_MS.
 * - POST requests and the SSE stream always go to the network. Check-offs and
 *   typed items made offline are queued by the list page, not here (iOS has no
 *   Background Sync).
 * - The saved `/list`, `/pantry` and `/plan` pages are refreshed after every accepted
 *   change to the list, the pantry or the plan (the plan writes list rows too), and after a
 *   newer `/list/__data.json` arrives. Otherwise an offline reload would show
 *   them as they were at the first visit. `/plan?week=` for this week and next
 *   week (by the device's date) is saved with them. A saved copy of another
 *   week never answers for a week (`searchSelectsData`).
 * - The editor pages (`/new`, `/recipes/x/edit`) are never saved: a form from
 *   a saved copy would edit an old version of the note. After an edit or a
 *   create, the index and the recipe page are saved afresh; after a rename,
 *   the old address is removed and `/list` and `/plan` (which show the title)
 *   are saved afresh.
 * - An update never takes over by itself: `install` does not call
 *   `skipWaiting()`, so a new worker waits until every page of the old one is
 *   closed. The layout (lib/client/sw-update.ts) offers "Reload"; the button
 *   posts `{ type: 'skip-waiting' }`, and only then does the worker skip the
 *   wait. The user picks the moment, so an edit or cook mode is not cut off.
 */
import { self } from '$app/service-worker';
import { assets, immutable } from '$app/manifest';
import { version } from '$app/env';
import { addDays, mondayOf, todayPlanDate } from '@dishdown/core';

const SHELL_CACHE = `dishdown-shell-${version}`;
const PAGE_CACHE = `dishdown-pages-${version}`;
const IMAGE_CACHE = 'dishdown-images';
const KEEP = new Set([SHELL_CACHE, PAGE_CACHE, IMAGE_CACHE]);

const NETWORK_TIMEOUT_MS = 4000;
const WARM_INTERVAL_MS = 6 * 60 * 60 * 1000;
const WARM_CONCURRENCY = 4;
const MAX_IMAGES = 300;
const WARM_STAMP = '/__dishdown/warmed';
/** SvelteKit adds this to `__data.json` requests. Its value changes per call, so it is not part of the cache key. */
const INVALIDATED_PARAM = 'x-sveltekit-invalidated';

const toPath = (p: string) => new URL(p, `${self.location.origin}/`).pathname;
const SHELL = [...immutable, ...assets].map((f) => toPath(f.path));
const SHELL_SET = new Set(SHELL);

self.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(SHELL_CACHE);
			await cache.addAll(SHELL);
			// Pages are best effort: an install never fails because a page did.
			await warm(true).catch(() => undefined);
		})()
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const name of await caches.keys()) {
				if (name.startsWith('dishdown-') && !KEEP.has(name)) await caches.delete(name);
			}
			await self.clients.claim();
		})()
	);
});

self.addEventListener('message', (event) => {
	const data = event.data as { type?: unknown } | null;
	if (data?.type === 'warm') event.waitUntil(warm(false).catch(() => undefined));
	// Sent by the layout when the user taps "Reload" on the update notice.
	if (data?.type === 'skip-waiting') void self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
	const request = event.request;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;
	const editOf = /^\/api\/recipes(?:\/([^/]+))?$/.exec(url.pathname);
	if (request.method === 'POST' && editOf) {
		event.respondWith(
			fetch(request).then((response) => {
				if (response.ok) event.waitUntil(afterEdit(response.clone(), editOf[1] ?? null));
				return response;
			})
		);
		return;
	}
	if (request.method === 'POST' && url.pathname === '/api/trash') {
		// A restore brings a recipe back into the gallery, the plan and the list (#129).
		event.respondWith(
			fetch(request).then((response) => {
				if (response.ok) event.waitUntil(refreshPage('/').then(refreshPages));
				return response;
			})
		);
		return;
	}
	const historyOf = /^\/api\/recipes\/([^/]+)\/history$/.exec(url.pathname)?.[1];
	if (request.method === 'POST' && (url.pathname === '/api/list' || url.pathname === '/api/plan' || url.pathname === '/api/pantry' || url.pathname === '/api/pantry/use' || historyOf)) {
		// Sent as is. A connection failure reaches the page as before.
		event.respondWith(
			fetch(request).then((response) => {
				if (response.ok) event.waitUntil(historyOf ? refreshPage(`/recipes/${historyOf}`) : refreshPages());
				return response;
			})
		);
		return;
	}
	if (request.method !== 'GET') return;
	if (url.pathname === '/api/list/events' || url.pathname === '/health' || url.pathname.startsWith('/__dishdown/')) {
		return;
	}
	// A share link's page and images are never saved: a revoked link must stop
	// working, also on a device that has this worker.
	if (url.pathname.startsWith('/s/')) return;
	// The calendar feed (#34) neither: a revoked address must stop at once.
	if (url.pathname.startsWith('/feed/')) return;
	// The token API and MCP (#40) are for other programs, never for this worker.
	if (url.pathname.startsWith('/api/v1/') || url.pathname === '/mcp') return;

	if (isEditorPage(url.pathname)) {
		event.respondWith(fetch(request).catch(() => offlineResponse(request, url)));
		return;
	}

	// Immutable files of a newer build are in the waiting worker's shell cache.
	if (SHELL_SET.has(url.pathname) || url.pathname.startsWith('/_app/immutable/')) {
		event.respondWith(cacheFirst(request));
	} else if (url.pathname.startsWith('/images/')) {
		event.respondWith(staleWhileRevalidate(event, request));
	} else if (request.mode === 'navigate' || url.pathname.endsWith('/__data.json') || url.pathname === '/api/list') {
		event.respondWith(networkFirst(event, request, url));
	}
	// Anything else (the dev server's modules, other API routes) goes to the network as usual.
});

async function cacheFirst(request: Request): Promise<Response> {
	// Any cache: after a deploy, the new build's files are in the next version's cache.
	const hit = await caches.match(request);
	if (hit) return hit;
	const response = await fetch(request);
	if (response.ok) await (await caches.open(SHELL_CACHE)).put(request, response.clone());
	return response;
}

/** The cache key: the URL without SvelteKit's invalidation parameter. */
function pageKey(url: URL): string {
	const key = new URL(url);
	key.searchParams.delete(INVALIDATED_PARAM);
	return key.href;
}

/** A response worth saving. A redirected response cannot answer a navigation later. */
function saveable(response: Response): boolean {
	return response.ok && response.type === 'basic' && !response.redirected;
}

/**
 * A `__data.json` answer can skip nodes: one digit per node (layouts, then the
 * page), `0` for a skipped one. For a skipped node the client keeps the data it
 * has, so a skipped layout is harmless in a saved answer. A skipped page node
 * is not: on another page it would keep that page's data. The client always
 * asks for the page node on navigation, so this keeps nearly every answer.
 */
function pageNodeLoaded(url: URL): boolean {
	const invalidated = url.searchParams.get(INVALIDATED_PARAM);
	return invalidated === null || invalidated.endsWith('1');
}

/**
 * True when the query string chooses the data, so a saved copy for another
 * query is a different page: `/plan?week=` (and its `__data.json`). Another
 * week's copy would show that week under this URL, and its "Next week" link
 * would lead back to it. Elsewhere the query is read on the client
 * (`?scale=`, the gallery filters), and any saved copy of the path will do.
 */
function searchSelectsData(url: URL): boolean {
	const page = url.pathname.replace(/\/__data\.json$/, '');
	return page === '/plan' && url.searchParams.has('week');
}

/**
 * `/plan` and the plan pages for this week and next week, by the device's
 * date. The plan links use `?week=`, so the bare `/plan` alone does not answer
 * them offline.
 */
function planPaths(): string[] {
	const monday = mondayOf(todayPlanDate());
	return ['/plan', `/plan?week=${monday}`, `/plan?week=${addDays(monday, 7)}`];
}

async function networkFirst(event: FetchEvent, request: Request, url: URL): Promise<Response> {
	const cache = await caches.open(PAGE_CACHE);
	const key = pageKey(url);
	const network = fetch(request).then(async (response) => {
		if (saveable(response) && (!url.pathname.endsWith('/__data.json') || pageNodeLoaded(url))) {
			await cache.put(key, response.clone());
			// In the background: the page should not wait for a second render.
			if (url.pathname === '/list/__data.json') event.waitUntil(refreshPages());
		} else if (response.status === 404) {
			// A page of a feature that was turned off (#124), or a recipe that is gone: the saved copy must not answer offline.
			await cache.delete(key);
		}
		return response;
	});
	// The request keeps running after a timeout, to refresh the saved copy.
	event.waitUntil(network.then(
		() => undefined,
		() => undefined
	));

	try {
		return await withTimeout(network, NETWORK_TIMEOUT_MS);
	} catch {
		const saved = (await cache.match(key)) ?? (searchSelectsData(url) ? undefined : await cache.match(key, { ignoreSearch: true }));
		if (saved) return saved;
		try {
			// Nothing saved: wait for a slow network after all.
			return await network;
		} catch {
			return offlineResponse(request, url);
		}
	}
}

async function staleWhileRevalidate(event: FetchEvent, request: Request): Promise<Response> {
	const cache = await caches.open(IMAGE_CACHE);
	const saved = await cache.match(request);
	const network = fetch(request).then(async (response) => {
		if (saveable(response)) {
			await cache.put(request, response.clone());
			await trimCache(cache, MAX_IMAGES);
		}
		return response;
	});
	if (saved) {
		event.waitUntil(network.then(
			() => undefined,
			() => undefined
		));
		return saved;
	}
	return network;
}

/** Deletes the oldest entries. Cache keys come back in insertion order. */
async function trimCache(cache: Cache, max: number): Promise<void> {
	const keys = await cache.keys();
	for (const key of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(key);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error('timeout')), ms);
		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error: unknown) => {
				clearTimeout(timer);
				reject(error instanceof Error ? error : new Error(String(error)));
			}
		);
	});
}

/**
 * The page for a navigation the worker has no copy of. The worker cannot read
 * the language cookie, so the page holds the English and the pt-PT text, and
 * a small script shows the one that `dishdown-language` names (default English).
 */
const OFFLINE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Offline · Dishdown</title><style>body{font:1rem/1.5 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;color:#2b2420;background:#faf7f2}a{color:#a3401b}@media (prefers-color-scheme:dark){body{color:#eee6dc;background:#161412}a{color:#f0936a}}</style></head><body><div lang="en"><h1>You are offline</h1><p>This page is not saved on this device. Pages you opened before are saved.</p><p><a href="/list">Shopping list</a> · <a href="/">Recipes</a></p></div><div lang="pt-PT" hidden><h1>Sem ligação</h1><p>Esta página não está guardada neste dispositivo. As páginas que abriu antes estão guardadas.</p><p><a href="/list">Lista de compras</a> · <a href="/">Receitas</a></p></div><script>var m=/(?:^|; )dishdown-language=([^;]*)/.exec(document.cookie);if(m&&m[1]==='pt-PT'){document.documentElement.lang='pt-PT';document.title='Sem ligação · Dishdown';document.querySelector('body>div[lang="en"]').hidden=true;document.querySelector('body>div[lang="pt-PT"]').hidden=false}</script></body></html>`;

function offlineResponse(request: Request, url: URL): Response {
	if (request.mode === 'navigate') {
		return new Response(OFFLINE_HTML, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } });
	}
	// `code` lets +error.svelte show its own text for it (lib/error-codes.ts).
	const body = JSON.stringify({ message: `You are offline and ${url.pathname} is not saved on this device.`, code: 'offline' });
	return new Response(body, { status: 503, headers: { 'content-type': 'application/json' } });
}

/** `/recipes/x` → `/recipes/x/__data.json`, `/` → `/__data.json`. */
/** `/plan?week=x` -> `/plan/__data.json?week=x`. */
function dataPath(page: string): string {
	const q = page.indexOf('?');
	const path = q === -1 ? page : page.slice(0, q);
	const search = q === -1 ? '' : page.slice(q);
	return `${path === '/' ? '' : path}/__data.json${search}`;
}

/** Fetches and saves one page or data URL. Failures are ignored: the old copy stays. */
async function save(cache: Cache, path: string): Promise<void> {
	const url = new URL(path, self.location.origin);
	try {
		const response = await fetch(url, { cache: 'no-store' });
		if (saveable(response)) await cache.put(pageKey(url), response);
	} catch {
		// Offline or a server error.
	}
}

let refreshing: Promise<void> | null = null;
let refreshAgain = false;

/**
 * Saves `/list` and `/plan` afresh, the HTML (a full load) and the
 * `__data.json` (a client-side navigation). Calls during a refresh cause one
 * more refresh.
 */
function refreshPages(): Promise<void> {
	if (refreshing) {
		refreshAgain = true;
		return refreshing;
	}
	refreshing = (async () => {
		const cache = await caches.open(PAGE_CACHE);
		do {
			refreshAgain = false;
			for (const path of ['/list', '/pantry', ...planPaths()]) {
				await save(cache, path);
				await save(cache, dataPath(path));
			}
		} while (refreshAgain);
	})().finally(() => {
		refreshing = null;
	});
	return refreshing;
}

/** Saves one page and its `__data.json` afresh (a recipe after a cook history change). */
async function refreshPage(path: string): Promise<void> {
	const cache = await caches.open(PAGE_CACHE);
	await save(cache, path);
	await save(cache, dataPath(path));
}

/** `/new`, `/import` and `/recipes/x/edit`, with their `__data.json`. */
function isEditorPage(pathname: string): boolean {
	const page = pathname.replace(/\/__data\.json$/, '') || '/';
	return page === '/new' || page === '/import' || /^\/recipes\/[^/]+\/edit$/.test(page);
}

/** After a saved edit (`oldSlug` set) or a create: save the pages that show the recipe. */
async function afterEdit(response: Response, oldSlug: string | null): Promise<void> {
	let slug: string | null;
	try {
		slug = ((await response.json()) as { slug: string | null }).slug;
	} catch {
		return;
	}
	const cache = await caches.open(PAGE_CACHE);
	if (slug === null) {
		// A delete: the recipe's pages go, and the pages
		// that listed it are saved afresh.
		if (oldSlug === null) return;
		for (const path of [`/recipes/${oldSlug}`, dataPath(`/recipes/${oldSlug}`)]) {
			await cache.delete(new URL(path, self.location.origin).href, { ignoreSearch: true });
		}
		await refreshPage('/');
		await refreshPages();
		return;
	}
	const renamed = oldSlug !== null && decodeURIComponent(oldSlug) !== slug;
	if (renamed) {
		for (const path of [`/recipes/${oldSlug}`, dataPath(`/recipes/${oldSlug}`)]) {
			await cache.delete(new URL(path, self.location.origin).href, { ignoreSearch: true });
		}
	}
	await refreshPage('/');
	await refreshPage(`/recipes/${slug}`);
	if (renamed) await refreshPages();
}

let warming: Promise<void> | null = null;

/** Saves every page and its data. Skipped when the last pass is recent, unless forced. */
function warm(force: boolean): Promise<void> {
	warming ??= (async () => {
		const cache = await caches.open(PAGE_CACHE);
		if (!force) {
			const stamp = await cache.match(WARM_STAMP);
			if (stamp && Date.now() - Number(await stamp.text()) < WARM_INTERVAL_MS) return;
		}
		const res = await fetch('/api/offline-pages', { cache: 'no-store' });
		if (!res.ok) return;
		const { pages } = (await res.json()) as { pages: string[] };
		const urls = [...new Set([...pages, ...planPaths()])].flatMap((p) => [p, dataPath(p)]);
		let next = 0;
		const worker = async () => {
			while (next < urls.length) await save(cache, urls[next++]!);
		};
		await Promise.all(Array.from({ length: WARM_CONCURRENCY }, worker));
		await cache.put(WARM_STAMP, new Response(String(Date.now())));
	})().finally(() => {
		warming = null;
	});
	return warming;
}
