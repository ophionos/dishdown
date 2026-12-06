<script lang="ts">
	import RecipeDetail from '#lib/components/RecipeDetail.svelte';
	import SharedList from '#lib/components/SharedList.svelte';
	import SharedPlan from '#lib/components/SharedPlan.svelte';
	import { t } from '#lib/i18n/use.svelte.ts';
	import type { PageProps } from './$types';

	let { data, params }: PageProps = $props();
</script>

<svelte:head>
	{#if data.kind === 'recipe'}
		<title>{data.recipe.title} · Dishdown: Redom Kitchen</title>
	{:else if data.kind === 'list'}
		<title>{t().sharedPage.listTitle} · Dishdown: Redom Kitchen</title>
	{:else}
		<title>{t().sharedPage.planTitle} · Dishdown: Redom Kitchen</title>
	{/if}
	<meta name="robots" content="noindex, nofollow" />
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<!-- The public page of a share link: a recipe, the shopping list or this week's plan, and nothing else. -->
{#if data.kind === 'recipe'}
	{#key data.recipe.slug}
		<RecipeDetail recipe={data.recipe} onList={null} densities={data.densities} shared />
	{/key}
{:else if data.kind === 'list'}
	<SharedList data={data.list} token={params.token} />
{:else}
	<SharedPlan data={data.plan} token={params.token} clockFormat={data.clockFormat} />
{/if}
