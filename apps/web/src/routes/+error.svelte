<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>{page.status} · Dishdown: Redom Kitchen</title>
</svelte:head>

<div class="error">
	<p class="status">{page.status}</p>
	<!-- 503 is the service worker's answer for a page it has no copy of (the editor pages are never saved). -->
	<h1>{page.status === 404 ? 'Not found' : page.status === 503 ? 'You are offline' : 'Something went wrong'}</h1>
	<p>{page.error?.message ?? 'The page could not be loaded.'}</p>
	<a class="btn primary" href="/">Back to all recipes</a>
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
