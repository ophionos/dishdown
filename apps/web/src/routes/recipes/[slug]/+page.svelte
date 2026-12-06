<script lang="ts">
	import RecipeDetail from '#lib/components/RecipeDetail.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const recipe = $derived(data.recipe);
	const description = $derived(
		recipe.introHtml
			.replace(/<[^>]*>/g, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 160)
	);
</script>

<svelte:head>
	<title>{recipe.title} · Dishdown: Redom Kitchen</title>
	{#if description}<meta name="description" content={description} />{/if}
</svelte:head>

<!-- Keyed: a link from one recipe to another reuses this page, and each recipe needs fresh state. -->
{#key recipe.slug}
	<RecipeDetail {recipe} onList={data.onList} shares={data.shares} densities={data.densities} />
{/key}
