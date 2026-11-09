<script lang="ts">
	import { filterGalleryItems, sortGalleryItems } from '@dishdown/core';
	import { page } from '$app/state';
	import { afterNavigate, goto } from '$app/navigation';
	import RecipeCard from '#lib/components/RecipeCard.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import {
		DEFAULT_QUERY,
		isFiltered,
		parseGalleryQuery,
		SORT_OPTIONS,
		toFilterState,
		withGalleryQuery,
		type GalleryQuery
	} from '#lib/client/gallery-query.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// Read once from the URL, so the server HTML already shows the filtered list.
	let query = $state<GalleryQuery>(parseGalleryQuery(page.url.searchParams));

	// A link to "/" (the brand, the nav, a tag link with ?tag=) reuses this page; take the new URL.
	// The URL writes below are shallow navigations, which this callback skips.
	afterNavigate((navigation) => {
		if (navigation.shallow) return;
		if (urlTimer) {
			clearTimeout(urlTimer);
			urlTimer = null;
		}
		query = parseGalleryQuery(new URL(location.href).searchParams);
	});

	const filterState = $derived(toFilterState(query));
	const results = $derived(
		sortGalleryItems(
			filterGalleryItems(data.recipes, filterState, { myAllergens: [] }),
			filterState.sortField,
			filterState.sortDirection,
			{ cookHistoryEnabled: false }
		)
	);
	/** Rating sort only when a recipe has a rating. */
	const sortOptions = $derived(
		SORT_OPTIONS.filter((o) => o.field !== 'rating' || data.recipes.some((r) => r.rating > 0))
	);

	let urlTimer: ReturnType<typeof setTimeout> | null = null;

	// `location`, not `page.url`: after a shallow URL change, `page.url` can still hold the old URL (seen with replaceState).
	/** Writes the query to the URL (debounced: Safari limits history calls). */
	function syncUrl(delay = 300): void {
		if (urlTimer) clearTimeout(urlTimer);
		urlTimer = setTimeout(() => {
			urlTimer = null;
			const next = withGalleryQuery(location.href, query);
			if (next.href !== location.href) void goto(next, { state: page.state, shallow: true, replace: true });
		}, delay);
	}

	$effect(() => () => {
		if (urlTimer) clearTimeout(urlTimer);
	});

	function setTag(tag: string | null): void {
		query.tag = query.tag === tag ? null : tag;
		syncUrl(0);
	}

	function clearFilters(): void {
		query = { ...DEFAULT_QUERY, sort: query.sort };
		syncUrl(0);
	}

	function onSearchKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape' && query.search) {
			query.search = '';
			syncUrl(0);
		}
	}
</script>

<svelte:head>
	<title>Recipes · Dishdown: Redom Kitchen</title>
	<meta name="description" content="Recipes in Dishdown: Redom Kitchen." />
</svelte:head>

<div class="page">
	<div class="intro">
		<h1>Recipes</h1>
		{#if data.recipes.length > 0}
			<p class="count" role="status" aria-live="polite">
				{#if results.length === data.recipes.length}
					{data.recipes.length} {data.recipes.length === 1 ? 'recipe' : 'recipes'}
				{:else}
					Showing {results.length} of {data.recipes.length} recipes
				{/if}
			</p>
		{/if}
		<a class="btn new-link" href="/new"><Icon name="plus" /> New recipe</a>
	</div>

	{#if data.recipes.length === 0}
		<section class="empty" aria-labelledby="empty-title">
			<div class="empty-art" aria-hidden="true">
				<Icon name="chef" />
			</div>
			<h2 id="empty-title">No recipes yet</h2>
			<p>
				Dishdown reads recipes from Markdown files. Put your <code>.md</code> files in the
				<code>recipes</code> folder inside the data directory:
			</p>
			<pre><code>$DISHDOWN_DATA_DIR/recipes/</code></pre>
			<p class="hint">
				The default data directory is <code>./data</code> next to where the server starts, so the
				default folder is <code>./data/recipes/</code>. Subfolders are fine. Images go in
				<code>$DISHDOWN_DATA_DIR/images/</code> or next to the notes. Restart the server once after
				you create the folder. After that, new and changed files show up when you reload the page.
			</p>
		</section>
	{:else}
		<div class="toolbar" role="search" aria-label="Filter recipes">
			<div class="field search-field">
				<label for="recipe-search" class="visually-hidden">Search recipes</label>
				<span class="search-icon" aria-hidden="true"><Icon name="search" /></span>
				<input
					id="recipe-search"
					type="search"
					placeholder="Search recipes"
					autocomplete="off"
					spellcheck="false"
					bind:value={query.search}
					oninput={() => syncUrl()}
					onkeydown={onSearchKeydown}
				/>
			</div>
			<div class="field sort-field">
				<label for="recipe-sort">Sort</label>
				<select id="recipe-sort" bind:value={query.sort} onchange={() => syncUrl(0)}>
					{#each sortOptions as option (option.id)}
						<option value={option.id}>{option.label}</option>
					{/each}
				</select>
			</div>
			{#if data.folders.length > 0}
				<div class="field sort-field">
					<label for="recipe-folder">Folder</label>
					<select id="recipe-folder" bind:value={query.folder} onchange={() => syncUrl(0)}>
						<option value={null}>All folders</option>
						{#each data.folders as folder (folder)}
							<option value={folder}>{folder}</option>
						{/each}
					</select>
				</div>
			{/if}
		</div>

		{#if data.tags.length > 0}
			<div class="tag-filter" role="group" aria-label="Filter by tag">
				<button type="button" class="tag" aria-pressed={query.tag === null} onclick={() => setTag(null)}>
					All
				</button>
				{#each data.tags as tag (tag)}
					<button type="button" class="tag" aria-pressed={query.tag === tag} onclick={() => setTag(tag)}>
						{tag}
					</button>
				{/each}
			</div>
		{/if}

		{#if results.length > 0}
			<ul class="grid" lang={data.locale}>
				{#each results as recipe (recipe.slug)}
					<li><RecipeCard {recipe} lang={data.locale} /></li>
				{/each}
			</ul>
		{:else}
			<section class="empty small" aria-labelledby="nomatch-title">
				<h2 id="nomatch-title">No recipes match</h2>
				<p>Try another search word or tag.</p>
				{#if isFiltered(query)}
					<button type="button" class="btn" onclick={clearFilters}>Clear filters</button>
				{/if}
			</section>
		{/if}
	{/if}
</div>

<style>
	.page {
		max-width: var(--content-max);
		margin: 0 auto;
		padding: 1.5rem var(--gutter) 0;
	}

	.intro {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.25rem 1rem;
		margin-bottom: 1rem;
	}

	.new-link {
		margin-left: auto;
		align-self: center;
	}

	h1 {
		margin: 0;
		font-size: clamp(1.6rem, 4vw, 2.1rem);
		letter-spacing: -0.02em;
	}

	.count {
		margin: 0;
		color: var(--text-muted);
	}

	.toolbar {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
		align-items: center;
		margin-bottom: 0.75rem;
	}

	.field {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.search-field {
		position: relative;
		flex: 1 1 16rem;
	}

	.search-icon {
		position: absolute;
		left: 0.9rem;
		top: 50%;
		transform: translateY(-50%);
		display: grid;
		color: var(--text-muted);
		pointer-events: none;
	}

	input[type='search'],
	select {
		min-height: 2.75rem;
		border: 1px solid var(--border-strong);
		border-radius: 999px;
		background: var(--surface);
	}

	input[type='search'] {
		width: 100%;
		padding: 0.5rem 1rem 0.5rem 2.5rem;
	}

	input[type='search']::placeholder {
		color: var(--text-muted);
	}

	select {
		padding: 0.4rem 2rem 0.4rem 0.9rem;
		max-width: 14rem;
	}

	.sort-field label {
		color: var(--text-muted);
		font-size: 0.9rem;
		font-weight: 550;
	}

	.tag-filter {
		display: flex;
		gap: 0.4rem;
		overflow-x: auto;
		padding: 0.25rem 0.25rem 0.6rem;
		margin: 0 -0.25rem 0.75rem;
		scrollbar-width: thin;
	}

	.tag {
		flex: none;
		min-height: 2.25rem;
		padding: 0.3rem 0.9rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--surface);
		color: var(--text-muted);
		font-size: 0.9rem;
		font-weight: 550;
		cursor: pointer;
	}

	.tag:hover {
		border-color: var(--border-strong);
		color: var(--text);
	}

	.tag[aria-pressed='true'] {
		background: var(--text);
		border-color: var(--text);
		color: var(--bg);
	}

	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr));
		gap: 1rem;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	@media (max-width: 30rem) {
		.grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 0.75rem;
		}
	}

	.empty {
		max-width: 38rem;
		margin: 2rem auto;
		padding: 2rem clamp(1rem, 5vw, 2.5rem);
		text-align: center;
		background: var(--surface);
		border: 1px dashed var(--border-strong);
		border-radius: var(--radius-l);
	}

	.empty.small {
		margin-top: 1rem;
	}

	.empty h2 {
		margin: 0.5rem 0;
	}

	.empty p {
		color: var(--text-muted);
	}

	.empty .hint {
		font-size: 0.9rem;
		text-align: left;
	}

	.empty pre {
		display: inline-block;
		margin: 0.25rem 0 0.5rem;
		padding: 0.6rem 1rem;
		border-radius: var(--radius-s);
		background: var(--surface-2);
		font-family: var(--font-mono);
		font-size: 0.95rem;
		text-align: left;
		max-width: 100%;
		overflow-x: auto;
	}

	code {
		font-family: var(--font-mono);
		font-size: 0.92em;
	}

	.empty-art {
		display: inline-grid;
		place-items: center;
		width: 4rem;
		height: 4rem;
		border-radius: 50%;
		background: var(--accent-soft);
		color: var(--accent);
		font-size: 2rem;
	}
</style>
