<script lang="ts">
	import { filterGalleryItems, formatMinutes, rankBySearch, sortGalleryItems } from '@dishdown/core';
	import {
		browserStorage,
		readViewMode,
		writeViewMode,
		type ViewMode
	} from '#lib/client/recipe-view-mode.ts';
	import { page } from '$app/state';
	import { afterNavigate, goto } from '$app/navigation';
	import { cardTime } from '#lib/client/card-time.ts';
	import { can } from '#lib/client/role.svelte.ts';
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
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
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
		rankBySearch(
			sortGalleryItems(
				filterGalleryItems(data.recipes, filterState, { myAllergens: [] }),
				filterState.sortField,
				filterState.sortDirection,
				{ cookHistoryEnabled: false }
			),
			filterState.search
		)
	);
	/** Rating sort only when a recipe has a rating. */
	const sortOptions = $derived(
		SORT_OPTIONS.filter((o) => o.field !== 'rating' || data.recipes.some((r) => r.rating > 0))
	);

	/** Tags shown in a list row, as on a card; the rest is a "+n" chip. */
	const MAX_ROW_TAGS = 3;

	let urlTimer: ReturnType<typeof setTimeout> | null = null;

	// The server always renders the grid; the stored mode applies after mount (hydration).
	let viewMode = $state<ViewMode>('grid');
	$effect(() => {
		viewMode = readViewMode(browserStorage());
	});

	function setViewMode(mode: ViewMode): void {
		viewMode = mode;
		writeViewMode(mode, browserStorage());
	}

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
	<title>{t().recipes.title} · Dishdown: Redom Kitchen</title>
	<meta name="description" content={t().recipes.description} />
</svelte:head>

<div class="page">
	<div class="intro">
		<h1>{t().recipes.title}</h1>
		{#if data.recipes.length > 0}
			<p class="count" role="status" aria-live="polite">
				{#if results.length === data.recipes.length}
					{t().recipes.count(data.recipes.length)}
				{:else}
					{t().recipes.showing(results.length, data.recipes.length)}
				{/if}
			</p>
		{/if}
		{#if can.change}<a class="btn new-link" href="/new"><Icon name="plus" /> {t().recipes.newRecipe}</a>{/if}
	</div>

	{#if data.recipes.length === 0}
		<section class="empty" aria-labelledby="empty-title">
			<div class="empty-art" aria-hidden="true">
				<Icon name="chef" />
			</div>
			<h2 id="empty-title">{t().recipes.emptyTitle}</h2>
			<!-- Fixed markup from the UI text (keys ending in Html), never user data. -->
			<p>{@html t().recipes.emptyIntroHtml}</p>
			<pre><code>$DISHDOWN_DATA_DIR/recipes/</code></pre>
			<p class="hint">{@html t().recipes.emptyHintHtml}</p>
		</section>
	{:else}
		<div class="toolbar" role="search" aria-label={t().recipes.filter}>
			<div class="field search-field">
				<label for="recipe-search" class="visually-hidden">{t().recipes.search}</label>
				<span class="search-icon" aria-hidden="true"><Icon name="search" /></span>
				<input
					id="recipe-search"
					type="search"
					placeholder={t().recipes.search}
					title={t().recipes.searchHint}
					autocomplete="off"
					spellcheck="false"
					bind:value={query.search}
					oninput={() => syncUrl()}
					onkeydown={onSearchKeydown}
				/>
			</div>
			<div class="field sort-field">
				<label for="recipe-sort">{t().recipes.sort}</label>
				<select id="recipe-sort" bind:value={query.sort} onchange={() => syncUrl(0)}>
					{#each sortOptions as option (option.id)}
						<option value={option.id}>{t().recipes.sorts[option.id]}</option>
					{/each}
				</select>
			</div>
			{#if data.folders.length > 0}
				<div class="field sort-field">
					<label for="recipe-folder">{t().recipes.folder}</label>
					<select id="recipe-folder" bind:value={query.folder} onchange={() => syncUrl(0)}>
						<option value={null}>{t().recipes.allFolders}</option>
						{#each data.folders as folder (folder)}
							<option value={folder}>{folder}</option>
						{/each}
					</select>
				</div>
			{/if}
			<div class="view-toggle" role="group" aria-label={t().recipes.view}>
				<button type="button" aria-pressed={viewMode === 'grid'} onclick={() => setViewMode('grid')}>
					<Icon name="grid" /> {t().recipes.grid}
				</button>
				<button type="button" aria-pressed={viewMode === 'list'} onclick={() => setViewMode('list')}>
					<Icon name="list" /> {t().recipes.list}
				</button>
			</div>
		</div>

		{#if data.tags.length > 0}
			<div class="tag-filter" role="group" aria-label={t().recipes.byTag}>
				<button type="button" class="tag" aria-pressed={query.tag === null} onclick={() => setTag(null)}>
					{t().recipes.allTags}
				</button>
				{#each data.tags as tag (tag)}
					<button type="button" class="tag" aria-pressed={query.tag === tag} onclick={() => setTag(tag)}>
						{tag}
					</button>
				{/each}
			</div>
		{/if}

		{#if results.length > 0}
			{#if viewMode === 'list'}
				<ul class="rows" lang={data.locale}>
					{#each results as recipe (recipe.slug)}
						{const time = $derived(cardTime(recipe.meta.times))}
						{const shownTags = $derived(recipe.tags.slice(0, MAX_ROW_TAGS))}
						<li>
							<a class="row" href={recipe.href}>
								<span class="row-title">
									{#if recipe.meta.favorite}<span class="row-fav" title={t().recipes.favourite} lang={currentLanguage()}><Icon name="heart" filled /><span class="visually-hidden">{t().recipes.favourite}</span></span>{/if}
									{recipe.title}
								</span>
								<!-- The cells are always there (empty when unknown), so the columns line up.
								     The hidden labels are UI text; the list's `lang` is the recipe locale. -->
								<span class="row-meta">
									{#if time}<Icon name="clock" /> <span class="visually-hidden" lang={currentLanguage()}>{t().recipes[`${time.kind}Time`]}</span>{formatMinutes(time.minutes)}{/if}
								</span>
								<span class="row-meta">
									{#if recipe.servings}<Icon name="users" /> <span class="visually-hidden" lang={currentLanguage()}>{t().recipes.servings}</span>{recipe.servings}{/if}
								</span>
								<span class="row-meta row-rating">
									{#if recipe.rating > 0}<Icon name="star" filled /> <span class="visually-hidden" lang={currentLanguage()}>{t().recipes.rating}</span>{recipe.rating}/5{/if}
								</span>
								<span class="row-tags">
									{#if shownTags.length > 0}
										<span class="visually-hidden" lang={currentLanguage()}>{t().recipes.tags}</span>
										{#each shownTags as tag (tag)}<span class="chip">{tag}</span>{/each}
										{#if recipe.tags.length > shownTags.length}<span class="chip more">+{recipe.tags.length - shownTags.length}</span>{/if}
									{/if}
								</span>
							</a>
						</li>
					{/each}
				</ul>
			{:else}
				<ul class="grid" lang={data.locale}>
					{#each results as recipe (recipe.slug)}
						<li><RecipeCard {recipe} lang={data.locale} /></li>
					{/each}
				</ul>
			{/if}
		{:else}
			<section class="empty small" aria-labelledby="nomatch-title">
				<h2 id="nomatch-title">{t().recipes.noMatch}</h2>
				<p>{t().recipes.noMatchHint}</p>
				{#if isFiltered(query)}
					<button type="button" class="btn" onclick={clearFilters}>{t().recipes.clearFilters}</button>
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

	input[type='search'] {
		width: 100%;
		padding-left: 2.5rem;
	}

	select {
		max-width: 14rem;
	}

	.sort-field label {
		color: var(--text-muted);
		font-size: 0.9rem;
		font-weight: 550;
	}

	.view-toggle {
		display: inline-flex;
		margin-left: auto;
	}

	.view-toggle button {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		min-height: var(--control-h);
		padding: 0.35rem 0.8rem;
		border: 1px solid var(--border-strong);
		background: var(--surface);
		color: var(--text-muted);
		font-weight: 550;
		cursor: pointer;
	}

	.view-toggle button:first-child {
		border-radius: var(--control-radius) 0 0 var(--control-radius);
	}

	.view-toggle button:last-child {
		margin-left: -1px;
		border-radius: 0 var(--control-radius) var(--control-radius) 0;
	}

	.view-toggle button:hover {
		background: var(--surface-2);
		color: var(--text);
	}

	.view-toggle button[aria-pressed='true'] {
		background: var(--text);
		border-color: var(--text);
		color: var(--bg);
		position: relative;
	}

	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		overflow: hidden;
	}

	.rows li + li {
		border-top: 1px solid var(--border);
	}

	.row {
		position: relative;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.15rem 1rem;
		padding: 0.6rem 0.9rem;
		color: var(--text);
		text-decoration: none;
	}

	.row:hover {
		background: var(--surface-2);
	}

	.row-title {
		flex: 1 1 14rem;
		min-width: 0;
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.row-fav {
		display: none;
		margin-right: 0.35rem;
		color: var(--done);
		vertical-align: -0.1em;
	}

	.row-meta {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		color: var(--text-muted);
		font-size: 0.9rem;
		white-space: nowrap;
	}

	/* A phone shows the title, time and servings only (issue #24). */
	.row-rating,
	.row-tags {
		display: none;
	}

	.row-tags {
		gap: 0.3rem;
		max-width: 18rem;
		overflow: hidden;
	}

	.chip {
		flex: none;
		padding: 0.1rem 0.55rem;
		border-radius: 999px;
		background: var(--surface-2);
		color: var(--text-muted);
		font-size: 0.78rem;
		font-weight: 550;
		white-space: nowrap;
	}

	.chip.more {
		background: transparent;
	}

	/* Wider than a phone: one grid for all rows (subgrid), so each column is as
	   wide as its widest value and an empty column takes no room. Fixed flex
	   widths wrapped titles on a tablet next to an empty column (UX pass,
	   2026-11-28). The tags column comes only on wide screens. */
	@media (min-width: 30.01rem) {
		.rows {
			display: grid;
			grid-template-columns: minmax(0, 1fr) repeat(3, auto);
			column-gap: 1.25rem;
		}

		.rows li,
		.row {
			grid-column: 1 / -1;
			display: grid;
			grid-template-columns: subgrid;
			align-items: center;
			gap: 0 1.25rem;
		}

		.row-fav {
			display: inline;
		}

		.row-rating {
			display: inline-flex;
		}
	}

	@media (min-width: 48.01rem) {
		.rows {
			grid-template-columns: minmax(0, 1fr) repeat(4, auto);
		}

		.row-tags {
			display: flex;
		}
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
		/* 13rem: three columns on a 768 px tablet, four at the full content width. */
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 13rem), 1fr));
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

	/* The <code> of the {@html} UI text has no scoped class. */
	.empty :global(code) {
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
