<script lang="ts">
	import { page } from '$app/state';
	import { isSharePath } from '#lib/share-types.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';

	/** The code's text, else a text by status, else the server's (English) message. */
	const detail = $derived.by(() => {
		const error = page.error;
		if (error?.code) return errorText(currentLanguage(), error);
		if (page.status === 404) return t().error.notFoundHint;
		if (page.status === 503) return t().errors.offline;
		if (page.status >= 500) return t().error.notLoaded;
		return error?.message || t().error.notLoaded;
	});
</script>

<svelte:head>
	<title>{page.status} · Dishdown: Redom Kitchen</title>
</svelte:head>

<div class="error">
	<p class="status">{page.status}</p>
	<!-- 503 is the service worker's answer for a page it has no copy of (the editor pages are never saved). -->
	<h1>{page.status === 404 ? t().error.notFound : page.status === 503 ? t().error.offline : t().error.failed}</h1>
	<p>{detail}</p>
	<!-- The public page of a share link has no way into the app (DESIGN.md §11 step 6e). -->
	{#if !isSharePath(page.url.pathname)}<a class="btn primary" href="/">{t().error.back}</a>{/if}
</div>

<style>
	.error {
		max-width: 32rem;
		margin: 4rem auto;
		padding: 0 var(--gutter);
		text-align: center;
	}

	.status {
		margin: 0;
		color: var(--accent);
		font-size: 3rem;
		font-weight: 800;
		letter-spacing: -0.03em;
	}

	h1 {
		margin: 0.25rem 0 0.5rem;
	}

	p {
		color: var(--text-muted);
	}
</style>
