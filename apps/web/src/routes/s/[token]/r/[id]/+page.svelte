<script lang="ts">
	import RecipeDetail from '#lib/components/RecipeDetail.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { t } from '#lib/i18n/use.svelte.ts';
	import type { PageProps } from './$types';

	let { data, params }: PageProps = $props();
	const recipe = $derived(data.recipe);
</script>

<svelte:head>
	<title>{recipe.title} · Dishdown: Redom Kitchen</title>
	<meta name="robots" content="noindex, nofollow" />
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<!-- A recipe of a shared week (#140): as a recipe link's page, read-only. The way back to the week is the only link. -->
<p class="back-row"><a class="back" href={`/s/${params.token}`}><Icon name="back" /> {t().sharedPage.backToWeek}</a></p>
{#key recipe.slug}
	<RecipeDetail {recipe} onList={null} densities={data.densities} shared />
{/key}

<style>
	.back-row {
		max-width: 60rem;
		margin: 0.75rem auto 0;
		padding: 0 1rem;
	}

	.back {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		color: var(--text-muted);
		text-decoration: none;
	}
</style>
