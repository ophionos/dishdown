<script lang="ts">
	import RecipeDetail from '#lib/components/RecipeDetail.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const recipe = $derived(data.recipe);
</script>

<svelte:head>
	<title>{recipe.title} · Dishdown: Redom Kitchen</title>
	<meta name="robots" content="noindex, nofollow" />
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<!-- A recipe of a shared week (#140): as a recipe link's page, read-only. -->
{#key recipe.slug}
	<RecipeDetail {recipe} onList={null} densities={data.densities} shared />
{/key}
