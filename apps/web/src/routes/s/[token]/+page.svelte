<script lang="ts">
	import RecipeDetail from '#lib/components/RecipeDetail.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	{#if data.kind === 'recipe'}<title>{data.recipe.title} · Dishdown: Redom Kitchen</title>{:else}<title>Dishdown: Redom Kitchen</title>{/if}
	<meta name="robots" content="noindex, nofollow" />
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<!-- The public page of a share link: the recipe, with scaling and timers, and nothing else. -->
{#if data.kind === 'recipe'}
	{#key data.recipe.slug}
		<RecipeDetail recipe={data.recipe} onList={null} densities={data.densities} shared />
	{/key}
{/if}
