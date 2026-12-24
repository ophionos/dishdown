<script lang="ts">
	import { page } from '$app/state';
	import type { Density } from '@dishdown/core';
	import type { RecipeView } from '#lib/recipe-types.ts';
	import { currentUnits } from '#lib/client/units.svelte.ts';
	import type { ListRecipe } from '#lib/grocery-types.ts';
	import { checkedKey, readIdSet, writeIdSet } from '#lib/client/session-store.ts';
	import { scaledLineParts } from '#lib/client/scale.ts';
	import { t, currentLanguage } from '#lib/i18n/use.svelte.ts';
	import { can } from '#lib/client/role.svelte.ts';
	import AddToList from './AddToList.svelte';

	/** The ingredients of a recipe page, with their checkboxes (sessionStorage). */
	let {
		recipe,
		scale,
		effective,
		onList,
		shared,
		densities
	}: {
		recipe: RecipeView;
		/** The reader's scale, without the note's multiplier. */
		scale: number;
		/** The note's multiplier times the reader's scale: the amounts shown. */
		effective: number;
		onList: ListRecipe | null;
		/** The public page of a share link: no list action. */
		shared: boolean;
		/** The density of each ingredient name that has one (#130). */
		densities: Record<string, Density>;
	} = $props();

	// --- Ingredient checkboxes (sessionStorage, restored after mount) ---------
	let checked = $state<Record<string, boolean>>({});
	let restored = false;
	const checkedCount = $derived(Object.values(checked).filter(Boolean).length);

	$effect(() => {
		const ids = readIdSet(checkedKey(recipe.slug));
		checked = Object.fromEntries([...ids].map((id) => [id, true]));
		restored = true;
	});

	function toggle(id: string, value: boolean): void {
		checked[id] = value;
		if (restored) writeIdSet(checkedKey(recipe.slug), Object.keys(checked).filter((k) => checked[k]));
	}

	function clearChecks(): void {
		checked = {};
		writeIdSet(checkedKey(recipe.slug), []);
	}
</script>

<section id="ingredients" class="ingredients" aria-labelledby="ingredients-title">
	<div class="section-head">
		<h2 id="ingredients-title" lang={currentLanguage()}>{t().recipe.ingredients}</h2>
		{#if checkedCount > 0}
			<button type="button" class="link-btn" lang={currentLanguage()} onclick={clearChecks}>{t().recipe.uncheckAll}</button>
		{/if}
	</div>
	{#if !shared && page.data.features.list && can.change}
		<div class="list-action" lang={currentLanguage()}>
			<AddToList {recipe} {scale} {onList} {densities} />
		</div>
	{/if}
	{#each recipe.ingredientGroups as group, gi (gi)}
		{#if group.heading}<h3>{group.heading}</h3>{/if}
		{#if group.lines.length > 0}
			<ul class="ingredient-list">
				{#each group.lines as line, li (li)}
					{const id = $derived(`${gi}-${li}`)}
					{const parts = $derived(scaledLineParts(line.parsed, effective, line.joiner, recipe.locale, {
						system: currentUnits(),
						density: line.parsed ? (densities[line.parsed.name] ?? null) : null
					}))}
					<li class={{ checked: checked[id] }}>
						<label>
							<input
								type="checkbox"
								checked={checked[id] ?? false}
								onchange={(e) => toggle(id, e.currentTarget.checked)}
							/>
							<span class="line">
								{#if parts}
									{#if parts.amount}<strong class="amount">{parts.amount}</strong>{/if}
									{parts.rest}
								{:else}
									{@html line.html}
								{/if}
							</span>
						</label>
					</li>
				{/each}
			</ul>
		{/if}
	{/each}
</section>

<style>
	section {
		scroll-margin-top: 4rem;
	}

	/* RecipeDetail's two columns: the ingredients box stays in view. */
	@media (min-width: 48rem) {
		:global(.layout:not(.single)) .ingredients {
			position: sticky;
			top: 1rem;
			max-height: calc(100vh - 2rem - var(--tray-space, 0px));
			overflow-y: auto;
		}

		section {
			scroll-margin-top: 1rem;
		}
	}

	h2 {
		margin: 0 0 0.75rem;
		font-size: 1.35rem;
		letter-spacing: -0.01em;
	}

	h3 {
		margin: 1.25rem 0 0.5rem;
		font-size: 0.95rem;
		font-weight: 700;
		color: var(--accent);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.section-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 1rem;
	}

	.list-action {
		margin: 0.25rem 0 0.75rem;
	}

	:global(.cook-mode) .list-action {
		display: none;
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

	.link-btn:hover {
		text-decoration: underline;
	}

	.ingredients {
		padding: 1.25rem;
		border-radius: var(--radius-l);
		background: var(--surface);
		border: 1px solid var(--border);
	}

	.ingredients h3:first-of-type {
		margin-top: 0.5rem;
	}

	.ingredient-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.ingredient-list li {
		border-bottom: 1px solid var(--border);
	}

	.ingredient-list li:last-child {
		border-bottom: 0;
	}

	.ingredient-list label {
		display: flex;
		align-items: flex-start;
		gap: 0.7rem;
		padding: 0.55rem 0;
		cursor: pointer;
	}

	.ingredient-list input {
		flex: none;
		width: 1.2rem;
		height: 1.2rem;
		margin: 0.17rem 0 0;
		accent-color: var(--herb);
		cursor: pointer;
	}

	.line :global(em) {
		font-style: normal;
		font-weight: 700;
	}

	.amount {
		font-weight: 700;
	}

	.checked .line {
		color: var(--text-muted);
		text-decoration: line-through;
		text-decoration-color: var(--border-strong);
	}

	/* Cook mode (on RecipeDetail's article): larger text for reading at a distance. */
	:global(.cook-mode) .ingredient-list {
		font-size: 1.12rem;
	}

	:global(.cook-mode) .ingredient-list input {
		width: 1.45rem;
		height: 1.45rem;
	}

	/* Print (#39): the ingredients at the current scale, without checkboxes. */
	@media print {
		.list-action,
		.link-btn,
		.ingredient-list input {
			display: none;
		}

		/* Landscape paper can be wider than 48rem: keep the screen's two columns, but
		   without the sticky, scrolling ingredients box that would cut the list. */
		:global(.layout:not(.single)) .ingredients,
		.ingredients {
			position: static;
			max-height: none;
			overflow: visible;
			padding: 0;
			border: 0;
			border-radius: 0;
		}

		:global(.cook-mode) .ingredient-list {
			font-size: inherit;
			line-height: inherit;
		}

		.checked .line {
			color: inherit;
			text-decoration: none;
		}

		.ingredient-list label {
			padding: 0.3rem 0;
		}

		.ingredient-list li {
			break-inside: avoid;
		}

		h2,
		h3 {
			break-after: avoid;
		}
	}
</style>
