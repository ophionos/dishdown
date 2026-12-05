<script lang="ts">
	import { page } from '$app/state';
	import type { PlanRecipeOption } from '#lib/plan-types.ts';
	import { slotKey } from '#lib/client/plan-view.ts';
	import { t } from '#lib/i18n/use.svelte.ts';
	import RecipeCombobox from './RecipeCombobox.svelte';
	import SuggestPanel from './SuggestPanel.svelte';

	/** The add form of a plan slot or the queue. The page keeps the text and which form is open. */
	let {
		date,
		mealTypeId,
		recipes,
		locale,
		busy,
		text = $bindable(''),
		suggesting,
		onsuggest,
		onsubmit,
		onpick,
		onclose
	}: {
		/** The plan slot; both null for the queue. */
		date: string | null;
		mealTypeId: number | null;
		recipes: PlanRecipeOption[];
		/** The recipes' language. */
		locale: string;
		/** True while the page saves a change. */
		busy: boolean;
		text?: string;
		/** True when the suggestions of this form are open. */
		suggesting: boolean;
		onsuggest: (open: boolean) => void;
		onsubmit: (event: SubmitEvent) => void;
		onpick: (slug: string) => void;
		onclose: () => void;
	} = $props();

	const id = $derived(`add-${slotKey(date, mealTypeId)}`);

	// Escape closes the suggestions first (focus back on "Suggest"), then the form.
	function addKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		if (suggesting) {
			onsuggest(false);
			(event.currentTarget as HTMLElement).querySelector<HTMLElement>('button[aria-expanded]')?.focus();
		} else {
			onclose();
		}
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="add-wrap" onkeydown={addKeydown}>
<form class="add" {onsubmit}>
	<label class="visually-hidden" for={id}>{t().plan.recipeOrMeal}</label>
	<RecipeCombobox
		{id}
		options={recipes}
		lang={locale}
		placeholder={t().plan.recipeOrMealPlaceholder}
		autofocus
		bind:value={text}
	/>
	<button type="submit" class="btn small primary" disabled={busy || text.trim() === ''}>{t().plan.add}</button>
	{#if page.data.features.suggest}
		<button type="button" class="btn small" aria-expanded={suggesting} onclick={() => onsuggest(!suggesting)}>
			{t().plan.suggest}
		</button>
	{/if}
	<button type="button" class="btn small" onclick={onclose}>{t().common.cancel}</button>
</form>
{#if suggesting && page.data.features.suggest}
	<SuggestPanel
		{date}
		mealTypeId={date === null ? null : mealTypeId}
		{locale}
		{busy}
		{onpick}
		onclose={() => onsuggest(false)}
	/>
{/if}
</div>

<style>
	.add-wrap {
		display: contents;
	}

	.add {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.75rem;
		margin: 0.5rem 0 0;
	}

	.add :global(.combo) {
		flex: 1;
		min-width: 12rem;
	}

	.add :global(.combo input) {
		min-height: var(--control-h-s);
		padding-top: 0.3rem;
		padding-bottom: 0.3rem;
	}

	label {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.9rem;
	}
</style>
