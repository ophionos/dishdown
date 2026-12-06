<script lang="ts">
	import { formatPlanDate } from '@dishdown/core';
	import { page } from '$app/state';
	import type { ListOp, ListPlanSummary, ListRecipe } from '#lib/grocery-types.ts';
	import { formatScaleLabel } from '#lib/client/scale.ts';
	import { can } from '#lib/client/role.svelte.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';

	/** Where the list's rows come from: the planned meals and the recipes added from a recipe page. */
	let {
		plan,
		recipes,
		locale,
		run
	}: {
		plan: ListPlanSummary;
		recipes: ListRecipe[];
		/** The list's language. */
		locale: string;
		/** Sends a list change. */
		run: (op: ListOp) => unknown;
	} = $props();
</script>

{#if plan.meals > 0}
	<section class="recipes" aria-labelledby="plan-title">
		<h2 id="plan-title">{t().list.fromPlan}</h2>
		<p class="plan-line">
			<!-- The rows stay on the list while the plan is turned off (#124), without the link. -->
			{#if page.data.features.plan}
				<a href={plan.from ? `/plan?week=${plan.from}` : '/plan'}>{t().list.plannedMeals(plan.meals)}</a>
			{:else}
				{t().list.plannedMeals(plan.meals)}
			{/if}
			{#if plan.from && plan.to}
				<span class="muted"
					>· {formatPlanDate(plan.from, currentLanguage())}{#if plan.to !== plan.from}&nbsp;– {formatPlanDate(
							plan.to,
							currentLanguage()
						)}{/if}</span
				>
			{/if}
			{#if can.change}<button type="button" class="link-btn" onclick={() => run({ op: 'removePlan' })}>{t().list.remove}</button>{/if}
		</p>
	</section>
{/if}

{#if recipes.length > 0}
	<section class="recipes" aria-labelledby="recipes-title">
		<h2 id="recipes-title">{t().list.recipesOnList}</h2>
		<ul>
			{#each recipes as r (r.path)}
				<li>
					{#if r.slug}
						<a
							href={r.scale === 1 ? `/recipes/${r.slug}` : `/recipes/${r.slug}?scale=${r.scale}`}
							target="_blank"
							rel="noopener"
							lang={locale}
							title={t().list.opensInNewTab}>{r.title}</a
						>
					{:else}
						<span lang={locale}>{r.title}</span> <span class="muted">{t().list.missingNote}</span>
					{/if}
					{#if r.scale !== 1}<span class="muted">{formatScaleLabel(r.scale, currentLanguage())}</span>{/if}
					<span class="muted">· {t().list.items(r.keys.length)}</span>
					{#if can.change}
						<button
							type="button"
							class="link-btn"
							aria-label={t().list.removeRecipe(r.title)}
							onclick={() => run({ op: 'removeRecipe', path: r.path })}
						>
							{t().list.remove}
						</button>
					{/if}
				</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	.link-btn {
		border: 0;
		background: none;
		color: var(--accent);
		font-size: 0.875rem;
		font-weight: 600;
		padding: 0.25rem;
		cursor: pointer;
		border-radius: var(--radius-s);
	}

	.link-btn:hover {
		text-decoration: underline;
	}

	.recipes ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.recipes {
		margin-top: 1.75rem;
	}

	.recipes h2 {
		font-size: 1.05rem;
		margin: 0 0 0.5rem;
	}

	.recipes li {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.35rem;
		padding: 0.35rem 0;
	}

	.plan-line {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.35rem;
		margin: 0;
	}

	.muted {
		color: var(--text-muted);
		font-size: 0.9rem;
	}
</style>
