<script lang="ts">
	import { formatPlanDate, formatTimeWindow, type ClockFormat } from '@dishdown/core';
	import type { SharedPlanData } from '#lib/share-types.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';

	/**
	 * This week of a plan link (#140): the days with their meals. A meal with a
	 * recipe opens it under the same token. No other link.
	 */
	let { data, token, clockFormat = '24h' }: { data: SharedPlanData; token: string; clockFormat?: ClockFormat } = $props();

	const lang = $derived(currentLanguage());
</script>

<div class="page">
	<header>
		<h1>{t().sharedPage.planTitle}</h1>
		<p class="summary">{t().sharedPage.planWeek(formatPlanDate(data.from, lang), formatPlanDate(data.to, lang))}</p>
	</header>

	<ol class="days">
		{#each data.days as day (day.date)}
			{const other = $derived(day.meals.filter((m) => m.mealTypeId === null || !data.mealTypes.some((mt) => mt.id === m.mealTypeId)))}
			<li class="day">
				<h2>{formatPlanDate(day.date, lang, 'long')}</h2>
				{#each data.mealTypes as mt (mt.id)}
					{const meals = $derived(day.meals.filter((m) => m.mealTypeId === mt.id))}
					{const window = $derived(day.windows.find((w) => w.mealTypeId === mt.id)?.window ?? null)}
					{#if meals.length > 0 || window !== null}
						<section class="slot" aria-label={mt.name}>
							<h3>
								<span lang={data.locale}>{mt.name}</span>
								{#if window}
									<span class="window">
										{window.kind === 'away' ? t().sharedPage.planNotAtHome : formatTimeWindow(window, clockFormat)}
									</span>
								{/if}
							</h3>
							{@render mealList(meals)}
						</section>
					{/if}
				{/each}
				{#if other.length > 0}
					<section class="slot" aria-label={t().sharedPage.planOther}>
						<h3>{t().sharedPage.planOther}</h3>
						{@render mealList(other)}
					</section>
				{/if}
				{#if day.meals.length === 0}<p class="none">{t().sharedPage.planNothing}</p>{/if}
			</li>
		{/each}
	</ol>
</div>

{#snippet mealList(meals: SharedPlanData['days'][number]['meals'])}
	<ul>
		{#each meals as meal, i (i)}
			<li lang={data.locale}>
				{#if meal.recipeId}<a href={`/s/${token}/r/${meal.recipeId}`}>{meal.title}</a>{:else}{meal.title}{/if}
				{#if meal.leftovers}<span class="badge" lang={lang}>{t().sharedPage.planLeftovers}</span>{/if}
			</li>
		{/each}
	</ul>
{/snippet}

<style>
	.page {
		max-width: 40rem;
		margin: 0 auto;
		padding: 1rem;
	}

	h1 {
		margin: 0;
	}

	.summary {
		margin: 0.25rem 0 1rem;
		color: var(--text-muted);
	}

	.days {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.75rem;
	}

	.day {
		padding: 0.75rem 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
	}

	h2 {
		margin: 0 0 0.4rem;
		font-size: 1rem;
	}

	h2::first-letter {
		text-transform: uppercase;
	}

	h3 {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.2rem 0.6rem;
		margin: 0.5rem 0 0.2rem;
		font-size: 0.8rem;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--text-muted);
	}

	.window {
		font-variant-numeric: tabular-nums;
		text-transform: none;
		letter-spacing: 0;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li {
		padding: 0.2rem 0;
	}

	.badge {
		margin-left: 0.4rem;
		padding: 0.05rem 0.5rem;
		border-radius: 999px;
		background: var(--surface-2);
		color: var(--text-muted);
		font-size: 0.75rem;
	}

	.none {
		margin: 0;
		color: var(--text-muted);
	}
</style>
