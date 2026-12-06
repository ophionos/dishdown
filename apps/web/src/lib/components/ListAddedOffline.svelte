<script lang="ts">
	import { capitalizeFirst, formatPlanDate } from '@dishdown/core';
	import type { PendingAdd, PendingPlanRange, PendingRecipe } from '#lib/client/list-queue.ts';
	import type { PendingPantryAdd } from '#lib/client/pantry-queue.ts';
	import { formatScaleLabel } from '#lib/client/scale.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';

	/**
	 * Items typed while offline (#112), and recipes and planned days added
	 * offline (#135). They wait in the device's queue and are not on the server
	 * list yet, so they have no checkbox. Each one moves to its aisle when the
	 * server accepts it.
	 */
	let {
		adds,
		pantry,
		recipes,
		ranges,
		locale,
		sending,
		oncancel
	}: {
		adds: PendingAdd[];
		/** "Add to pantry" of items on the list (#136). */
		pantry: PendingPantryAdd[];
		recipes: PendingRecipe[];
		ranges: PendingPlanRange[];
		/** The list's language (also the recipes' language). */
		locale: string;
		/** True while the queue is being sent: a cancel could come too late, so it is off. */
		sending: boolean;
		/** Takes the entry with this id (an add's request id, a recipe's or a range's id) out of the queue. */
		oncancel: (id: string) => void;
	} = $props();

	// Dates are in the UI language, as on the plan page.
	function rangeText(range: PendingPlanRange): string {
		const lang = currentLanguage();
		return t().plan.rangeText(formatPlanDate(range.from, lang), formatPlanDate(range.to, lang));
	}
</script>

<section class="group" aria-labelledby="added-offline-title">
	<h2 id="added-offline-title">{t().list.addedOffline}</h2>
	<p class="help">{t().list.addedOfflineHelp}</p>
	<ul>
		{#each adds as add (add.requestId)}
			<li>
				<span class="text">
					<span class="name" lang={locale}>{capitalizeFirst(add.text)}</span>
					<span class="badge">{t().list.waitingToSend}</span>
				</span>
				<button
					type="button"
					class="link-btn"
					disabled={sending}
					aria-label={t().list.cancelAdd(capitalizeFirst(add.text))}
					onclick={() => oncancel(add.requestId)}
				>
					{t().list.remove}
				</button>
			</li>
		{/each}
		{#each recipes as recipe (recipe.id)}
			<li>
				<span class="text">
					<span class="name">
						<span lang={locale}>{recipe.title}</span>{#if recipe.scale !== 1}<span class="scale">{` · ${formatScaleLabel(recipe.scale, locale)}`}</span>{/if}
					</span>
					<span class="badge">{t().list.waitingToSend}</span>
				</span>
				<button
					type="button"
					class="link-btn"
					disabled={sending}
					aria-label={t().list.cancelAdd(recipe.title)}
					onclick={() => oncancel(recipe.id)}
				>
					{t().list.remove}
				</button>
			</li>
		{/each}
		{#each pantry as add (add.id)}
			<li>
				<span class="text">
					<span class="name" lang={locale}>{t().list.pantryAddQueued(capitalizeFirst(add.name))}</span>
					<span class="badge">{t().list.waitingToSend}</span>
				</span>
				<button
					type="button"
					class="link-btn"
					disabled={sending}
					aria-label={t().list.cancelPantryAdd(capitalizeFirst(add.name))}
					onclick={() => oncancel(add.id)}
				>
					{t().list.remove}
				</button>
			</li>
		{/each}
		{#each ranges as range (range.id)}
			<li>
				<span class="text">
					<span class="name">{t().list.plannedRange(rangeText(range))}</span>
					<span class="badge">{t().list.waitingToSend}</span>
				</span>
				<button
					type="button"
					class="link-btn"
					disabled={sending}
					aria-label={t().list.cancelRange(rangeText(range))}
					onclick={() => oncancel(range.id)}
				>
					{t().list.remove}
				</button>
			</li>
		{/each}
	</ul>
</section>

<style>
	.group {
		margin-bottom: 1rem;
		border: 1px dashed var(--border-strong);
		border-radius: var(--radius-l);
		background: var(--surface);
		overflow: hidden;
	}

	h2 {
		margin: 0;
		padding: 0.7rem 1rem 0.2rem;
		font-size: 0.8rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-muted);
		background: var(--surface-2);
	}

	.help {
		margin: 0;
		padding: 0 1rem 0.5rem;
		font-size: 0.85rem;
		color: var(--text-muted);
		background: var(--surface-2);
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.6rem 0.5rem 0.6rem 1rem;
		border-top: 1px solid var(--border);
	}

	.text {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.1rem 0.6rem;
		min-width: 0;
	}

	.name {
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.scale {
		font-weight: 400;
		color: var(--text-muted);
	}

	/* Text, not only colour, so it also reads in eInk. */
	.badge {
		padding: 0.05rem 0.5rem;
		border-radius: 999px;
		font-size: 0.75rem;
		font-weight: 600;
		background: var(--warn-soft);
		color: var(--warn);
		white-space: nowrap;
	}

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

	.link-btn:hover:not(:disabled) {
		text-decoration: underline;
	}

	.link-btn:disabled {
		color: var(--text-muted);
		cursor: default;
	}
</style>
