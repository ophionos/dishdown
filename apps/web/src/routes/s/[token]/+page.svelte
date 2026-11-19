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

<!-- The public page of a share link (DESIGN.md §11 step 6e): the recipe, with scaling and timers, and nothing else. -->
{#key recipe.slug}
	<RecipeDetail {recipe} onList={null} shared />
{/key}
