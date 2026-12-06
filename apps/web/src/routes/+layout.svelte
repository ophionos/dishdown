<script lang="ts">
	import '#lib/styles/app.css';
	import { untrack } from 'svelte';
	import { browser } from '$app/env';
	import { afterNavigate, invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import { exclusive, flushQueue, readQueue, removeSent, sendPendingOp, sendableOps, singleFlight, writeQueue } from '#lib/client/list-queue.ts';
	import { noteUser } from '#lib/client/user-change.ts';
	import TimerTray from '#lib/components/TimerTray.svelte';
	import { timerStore } from '#lib/client/timers.svelte.ts';
	import { isSharePath } from '#lib/share-types.ts';
	import { THEME_COLORS } from '#lib/theme.ts';
	import Toast from '#lib/components/Toast.svelte';
	import { watchUpdate, type UpdateWatch } from '#lib/client/sw-update.ts';
	import Icon from '#lib/components/Icon.svelte';
	import { themeChoice } from '#lib/client/theme.svelte.ts';
	import { syncUnitsFromCookie } from '#lib/client/units.svelte.ts';
	import { syncLanguageFromCookie, t } from '#lib/i18n/use.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	// The device's theme: the server's cookie value, or the one just chosen on /settings.
	const theme = $derived(themeChoice.chosen ?? data.theme);

	// The offline data of another user goes first (lib/client/user-change.ts).
	// This runs while the layout starts, before any page's effects, because the list
	// page sends the check-off queue when it mounts. A share link's page is skipped:
	// it carries no user, and opening one must not clear a signed-in user's data.
	const userChange: Promise<void> =
		browser && !isSharePath(page.url.pathname)
			? noteUser(untrack(() => data.userId), { storage: safeLocalStorage(), caches: 'caches' in window ? window.caches : null }, untrack(() => data.role)).done
			: Promise.resolve();

	function safeLocalStorage(): Storage | null {
		try {
			return window.localStorage;
		} catch {
			return null;
		}
	}

	// `/import` is reached from New recipe, so it counts as Recipes too (#96).
	const onRecipes = $derived(
		page.url.pathname === '/' ||
			page.url.pathname === '/new' ||
			page.url.pathname === '/import' ||
			page.url.pathname.startsWith('/recipes/')
	);
	// The public page of a share link has no way into the app.
	const shared = $derived(isSharePath(page.url.pathname));

	// Offline changes wait in the device's queue: adds from a recipe page or the
	// plan page (#135), plan changes and pantry lines (#136). The list, plan and
	// pantry pages send the queue themselves (and say what was refused); on every
	// other page the layout sends it, so the changes reach the server without a
	// visit there. noteUser above has already removed another user's queue. A
	// refused entry is dropped here without a message.
	const flushStoredQueue = singleFlight(() =>
		exclusive(async () => {
			const path = location.pathname;
			if (path === '/list' || path === '/plan' || path === '/pantry' || isSharePath(path)) return;
			const store = safeLocalStorage();
			// The list's ops stay stored while the shopping list is turned off (#124).
			const queue = sendableOps(readQueue(store), data.features);
			if (queue.length === 0) return;
			const result = await flushQueue(queue, (op) => sendPendingOp(op));
			if (result.done.length === 0) return;
			// Read again: a page may have queued more during the flush.
			writeQueue(store, removeSent(readQueue(store), result.done));
			// A recipe page shows "On the list" from the list data.
			void invalidate('dishdown:list');
		})
	);

	// After mount (stored state never loads during render), and when the connection returns.
	$effect(() => {
		if (shared) return;
		void flushStoredQueue();
		const onOnline = () => void flushStoredQueue();
		window.addEventListener('online', onOnline);
		return () => window.removeEventListener('online', onOnline);
	});

	// A request that timed out while the device stayed online fires no `online`
	// event: try again after each navigation. An empty queue costs one read.
	afterNavigate(({ type }) => {
		if (type !== 'enter') void flushStoredQueue();
	});

	// Saved timers load after mount, so the server HTML (no timers) matches the first render.
	$effect(() => {
		timerStore.init();
	});

	// A page from the worker cache may carry an older language or unit system
	// (lib/i18n/use.svelte.ts, lib/client/units.svelte.ts). So does a page the
	// browser's back/forward cache restores after a change on /settings.
	$effect(() => {
		untrack(syncLanguageFromCookie);
		untrack(syncUnitsFromCookie);
		const restored = (e: PageTransitionEvent): void => {
			if (!e.persisted) return;
			syncLanguageFromCookie();
			syncUnitsFromCookie();
		};
		window.addEventListener('pageshow', restored);
		return () => window.removeEventListener('pageshow', restored);
	});

	// Set after mount only, so the server HTML matches the first render.
	let updateWaiting = $state(false);
	let watch: UpdateWatch | null = null;

	// Ask the service worker to refresh its offline copy of the pages. It skips
	// the request when its last pass is recent.
	// The worker is registered here, not by SvelteKit (`serviceWorker.register` is
	// false): a visitor of a share link must not get a worker that saves the
	// household's pages on their device.
	$effect(() => {
		if (shared || !('serviceWorker' in navigator)) return;
		const container = navigator.serviceWorker;
		let cancelled = false;
		// A new worker waits; the notice below lets the user choose the moment
		// to switch (lib/client/sw-update.ts).
		void container
			.register('/service-worker.js', { type: 'module' })
			.then((registration) => {
				if (cancelled) return;
				watch = watchUpdate(registration, container, {
					onWaiting: () => (updateWaiting = true),
					reload: () => location.reload()
				});
			})
			.catch(() => undefined);
		void userChange
			.then(() => navigator.serviceWorker.ready)
			.then((registration) => registration.active?.postMessage({ type: 'warm' }));
		return () => {
			cancelled = true;
			watch?.stop();
			watch = null;
		};
	});
</script>

<svelte:head>
	<link rel="icon" href="/icon.svg" type="image/svg+xml" />
	{#if !shared}
		<link rel="manifest" href="/manifest.webmanifest" />
		<!-- iOS ignores the manifest icons and does not take an SVG (#42). -->
		<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
	{/if}
	{#if theme === 'system'}
		<meta name="theme-color" content={THEME_COLORS.light} media="(prefers-color-scheme: light)" />
		<meta name="theme-color" content={THEME_COLORS.dark} media="(prefers-color-scheme: dark)" />
	{:else}
		<meta name="theme-color" content={THEME_COLORS[theme]} />
	{/if}
</svelte:head>

<a class="skip-link" href="#main">{t().nav.skip}</a>

<header class="site-header">
	<div class="header-inner">
		<svelte:element this={shared ? 'div' : 'a'} class="brand" href={shared ? undefined : '/'}>
			<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
				<!-- A plate with the Markdown "#" (issue #22). static/icon.svg is the same mark without the inner ring. -->
				<circle cx="16" cy="16" r="13.1" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="2" />
				<circle cx="16" cy="16" r="9.2" fill="none" stroke="var(--accent)" stroke-width="1" />
				<path d="M14 11.8v8.4M18 11.8v8.4M11.8 14h8.4M11.8 18h8.4" fill="none" stroke="var(--accent)" stroke-width="2.1" stroke-linecap="round" />
			</svg>
			<span class="brand-name">Dishdown<span class="brand-sep">:</span></span>
			<span class="brand-sub">Redom Kitchen</span>
		</svelte:element>
		{#if !shared}
			<!-- On a phone this bar sits at the bottom of the screen. -->
			<nav class="app-nav" aria-label={t().nav.main}>
				<ul>
					<li><a href="/" aria-current={onRecipes ? 'page' : undefined}><Icon name="book" /><span>{t().nav.recipes}</span></a></li>
					{#if data.features.plan}
						<li><a href="/plan" aria-current={page.url.pathname === '/plan' ? 'page' : undefined}><Icon name="calendar" /><span>{t().nav.plan}</span></a></li>
					{/if}
					{#if data.features.list}
						<li><a href="/list" aria-current={page.url.pathname === '/list' ? 'page' : undefined}><Icon name="cart" /><span>{t().nav.list}</span></a></li>
					{/if}
					{#if data.features.pantry}
						<li><a href="/pantry" aria-current={page.url.pathname === '/pantry' ? 'page' : undefined}><Icon name="jar" /><span>{t().nav.pantry}</span></a></li>
					{/if}
					<li><a href="/settings" aria-current={page.url.pathname === '/settings' ? 'page' : undefined}><Icon name="gear" /><span>{t().nav.settings}</span></a></li>
				</ul>
			</nav>
		{/if}
	</div>
</header>

<main id="main" tabindex="-1">
	{@render children()}
</main>

<TimerTray />

{#if updateWaiting && !shared}
	<Toast message={t().update.ready} actionLabel={t().update.reload} onaction={() => watch?.applyUpdate()} />
{/if}

<style>
	.skip-link {
		position: absolute;
		left: 0.75rem;
		top: -3rem;
		z-index: 100;
		padding: 0.6rem 1rem;
		border-radius: var(--radius-s);
		background: var(--accent);
		color: var(--on-accent);
		font-weight: 600;
		text-decoration: none;
	}

	.skip-link:focus {
		top: 0.75rem;
	}

	.site-header {
		background: color-mix(in srgb, var(--bg) 88%, transparent);
		border-bottom: 1px solid var(--border);
	}

	.header-inner {
		max-width: var(--content-max);
		margin: 0 auto;
		min-height: var(--header-h);
		padding: 0 var(--gutter);
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
	}

	.brand {
		display: flex;
		align-items: baseline;
		gap: 0.3rem;
		color: var(--text);
		text-decoration: none;
		min-width: 0;
	}

	.brand:hover {
		color: var(--text);
	}

	.brand-mark {
		width: 1.75rem;
		height: 1.75rem;
		align-self: center;
		margin-right: 0.25rem;
		flex: none;
	}

	.brand-name {
		font-weight: 750;
		font-size: 1.15rem;
		letter-spacing: -0.01em;
	}

	.brand-sep {
		color: var(--text-muted);
	}

	.brand-sub {
		color: var(--text-muted);
		font-size: 0.95rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	nav ul {
		display: flex;
		gap: 0.25rem;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	/* The same shape as .btn and the fields (bug bash, 2026-11-27): a pill here
	   next to 8px controls looked out of place, and line-height 1.55 put the
	   label above the middle. A fixed height and flex centering fix both. */
	nav a {
		display: inline-flex;
		align-items: center;
		height: var(--control-h-s);
		padding: 0 0.85rem;
		border-radius: var(--control-radius);
		color: var(--text-muted);
		font-weight: 600;
		line-height: 1.2;
		text-decoration: none;
		transition:
			background-color 0.15s ease,
			color 0.15s ease;
	}

	nav a:hover {
		background: var(--surface-2);
		color: var(--text);
	}

	nav a[aria-current='page'] {
		background: var(--accent-soft);
		color: var(--accent);
	}

	/* eInk has a white --accent-soft, so the current item needs another mark. */
	:global([data-theme='eink']) nav a[aria-current='page'] {
		background: var(--text);
		color: var(--bg);
	}

	/* The icons show only in the bottom bar. */
	nav a :global(svg) {
		display: none;
	}

	main {
		display: block;
		padding-bottom: calc(var(--tray-space, 0px) + var(--nav-space, 0px) + 2rem);
	}

	main:focus {
		outline: none;
	}

	/* Paper has no menu. */
	@media print {
		.skip-link,
		.site-header {
			display: none;
		}

		main {
			padding-bottom: 0;
		}
	}

	/* Between a phone and a laptop the menu shares the header with the name. On a
	   phone the menu is at the bottom, so the full name fits again. */
	@media (min-width: 34.01rem) and (max-width: 40rem) {
		.brand-sub {
			display: none;
		}

		.brand-sep {
			display: none;
		}
	}

	/* Phones: the menu is a bar at the bottom of the screen, in reach of a thumb.
	   The header keeps only the name.
	   --nav-space lifts the timer tray and the editor's save bar above it. */
	@media (max-width: 34rem) {
		:global(:root:has(nav.app-nav)) {
			--nav-space: calc(3.75rem + env(safe-area-inset-bottom));
		}

		.app-nav {
			position: fixed;
			z-index: 45;
			left: 0;
			right: 0;
			bottom: 0;
			padding-bottom: env(safe-area-inset-bottom);
			background: var(--surface);
			border-top: 1px solid var(--border);
		}

		nav ul {
			display: grid;
			grid-template-columns: repeat(5, minmax(0, 1fr));
			gap: 0;
		}

		nav a {
			flex-direction: column;
			justify-content: center;
			gap: 0.15rem;
			width: 100%;
			height: 3.75rem;
			padding: 0 0.25rem;
			border-radius: 0;
			font-size: 0.75rem;
		}

		nav a span {
			max-width: 100%;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		nav a :global(svg) {
			display: block;
			width: 1.4rem;
			height: 1.4rem;
		}

		/* A background on the whole cell is too heavy at the bottom: the current
		   item gets the accent colour and a bar on top. */
		nav a[aria-current='page'] {
			background: none;
			box-shadow: inset 0 3px 0 var(--accent);
		}

		:global([data-theme='eink']) nav a[aria-current='page'] {
			background: none;
			color: var(--text);
			box-shadow: inset 0 4px 0 var(--text);
			font-weight: 800;
		}
	}

	/* Five entries at 320px: a cell is 64px wide. At 11px semibold the longest
	   label ("Definições", about 58px) fits in 64px less 2 × 2px of padding.
	   Longer text is cut with an ellipsis (nav a span). */
	@media (max-width: 24rem) {
		nav a {
			padding: 0 0.125rem;
			font-size: 0.6875rem;
		}
	}
</style>
