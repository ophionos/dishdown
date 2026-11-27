<script lang="ts">
	import '#lib/styles/app.css';
	import { untrack } from 'svelte';
	import { browser } from '$app/env';
	import { page } from '$app/state';
	import { noteUser } from '#lib/client/user-change.ts';
	import TimerTray from '#lib/components/TimerTray.svelte';
	import { timerStore } from '#lib/client/timers.svelte.ts';
	import { isSharePath } from '#lib/share-types.ts';
	import { THEME_COLORS } from '#lib/theme.ts';
	import { themeChoice } from '#lib/client/theme.svelte.ts';
	import { syncLanguageFromCookie, t } from '#lib/i18n/use.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	// The device's theme (step 7b): the server's cookie value, or the one just chosen on /settings.
	const theme = $derived(themeChoice.chosen ?? data.theme);

	// Step 7: the offline data of another user goes first (lib/client/user-change.ts).
	// This runs while the layout starts, before any page's effects, because the list
	// page sends the check-off queue when it mounts. A share link's page is skipped:
	// it carries no user, and opening one must not clear a signed-in user's data.
	const userChange: Promise<void> =
		browser && !isSharePath(page.url.pathname)
			? noteUser(untrack(() => data.userId), { storage: safeLocalStorage(), caches: 'caches' in window ? window.caches : null }).done
			: Promise.resolve();

	function safeLocalStorage(): Storage | null {
		try {
			return window.localStorage;
		} catch {
			return null;
		}
	}

	const onRecipes = $derived(page.url.pathname === '/' || page.url.pathname === '/new' || page.url.pathname.startsWith('/recipes/'));
	// The public page of a share link (DESIGN.md §11 step 6e) has no way into the app.
	const shared = $derived(isSharePath(page.url.pathname));

	// Saved timers load after mount, so the server HTML (no timers) matches the first render.
	$effect(() => {
		timerStore.init();
	});

	// A page from the worker cache may carry an older language (lib/i18n/use.svelte.ts).
	$effect(() => {
		untrack(syncLanguageFromCookie);
	});

	// Ask the service worker to refresh its offline copy of the pages. It skips
	// the request when its last pass is recent.
	// The worker is registered here, not by SvelteKit (`serviceWorker.register` is
	// false): a visitor of a share link must not get a worker that saves the
	// household's pages on their device.
	$effect(() => {
		if (shared || !('serviceWorker' in navigator)) return;
		void navigator.serviceWorker.register('/service-worker.js', { type: 'module' }).catch(() => undefined);
		void userChange
			.then(() => navigator.serviceWorker.ready)
			.then((registration) => registration.active?.postMessage({ type: 'warm' }));
	});
</script>

<svelte:head>
	<link rel="icon" href="/icon.svg" type="image/svg+xml" />
	{#if !shared}<link rel="manifest" href="/manifest.webmanifest" />{/if}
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
				<circle cx="16" cy="17" r="12" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="2" />
				<circle cx="16" cy="17" r="7" fill="none" stroke="var(--accent)" stroke-width="1.5" opacity="0.6" />
				<path d="M16 3v4" stroke="var(--herb)" stroke-width="2.5" stroke-linecap="round" />
				<path d="M16 6c2-3 5-3 6-2-1 2-3 3-6 2z" fill="var(--herb)" />
			</svg>
			<span class="brand-name">Dishdown<span class="brand-sep">:</span></span>
			<span class="brand-sub">Redom Kitchen</span>
		</svelte:element>
		{#if !shared}
			<nav aria-label={t().nav.main}>
				<ul>
					<li><a href="/" aria-current={onRecipes ? 'page' : undefined}>{t().nav.recipes}</a></li>
					<li><a href="/plan" aria-current={page.url.pathname === '/plan' ? 'page' : undefined}>{t().nav.plan}</a></li>
					<li><a href="/list" aria-current={page.url.pathname === '/list' ? 'page' : undefined}>{t().nav.list}</a></li>
					<li><a href="/settings" aria-current={page.url.pathname === '/settings' ? 'page' : undefined}>{t().nav.settings}</a></li>
				</ul>
			</nav>
		{/if}
	</div>
</header>

<main id="main" tabindex="-1">
	{@render children()}
</main>

<TimerTray />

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

	main {
		display: block;
		padding-bottom: calc(var(--tray-space, 0px) + 2rem);
	}

	main:focus {
		outline: none;
	}

	@media (max-width: 40rem) {
		.brand-sub {
			display: none;
		}

		.brand-sep {
			display: none;
		}
	}

	/* Four menu items leave no room for the name on a phone (bug bash, 2026-11-09):
	   the mark stays, and the name stays for screen readers. */
	@media (max-width: 30rem) {
		.header-inner {
			gap: 0.5rem;
		}

		.brand-name {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}

		nav a {
			padding: 0 0.6rem;
		}
	}
</style>
