<script lang="ts">
	import { formatMinutes } from '@dishdown/core';
	import type { GalleryCard } from '#lib/recipe-types.ts';
	import { cardTime } from '#lib/client/card-time.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';

	let { recipe, lang }: { recipe: GalleryCard; lang: string } = $props();

	const MAX_TAGS = 3;
	const shownTags = $derived(recipe.tags.slice(0, MAX_TAGS));
	const hiddenTags = $derived(recipe.tags.length - shownTags.length);
	const external = $derived(recipe.image !== null && /^https?:\/\//i.test(recipe.image));
	/** A stable hue per title, for the placeholder. */
	const hue = $derived(
		[...recipe.title].reduce((h, ch) => (h * 31 + ch.codePointAt(0)!) % 360, 17)
	);
	const initial = $derived([...recipe.title.trim()][0]?.toLocaleUpperCase(lang) ?? '?');
	const time = $derived(cardTime(recipe.meta.times));
	/** The image URL that failed to load. A new URL (after an edit) is tried again. */
	let failedImage = $state<string | null>(null);
	const showImage = $derived(recipe.image !== null && recipe.image !== failedImage);
</script>

<article class="card" {lang}>
	<div class="media">
		{#if showImage && recipe.image}
			<!-- A URL that does not load shows the placeholder (issue #18). Svelte replays an
			     error that fired before hydration. -->
			<img
				src={recipe.image}
				alt=""
				loading="lazy"
				decoding="async"
				referrerpolicy={external ? 'no-referrer' : undefined}
				onerror={() => (failedImage = recipe.image)}
			/>
		{:else}
			<div class="placeholder" style:--hue={hue} aria-hidden="true">
				<span>{initial}</span>
			</div>
		{/if}
		{#if recipe.meta.favorite}
			<span class="fav" title={t().recipes.favourite} lang={currentLanguage()}><Icon name="heart" filled /><span class="visually-hidden">{t().recipes.favourite}</span></span>
		{/if}
	</div>
	<div class="body">
		<h2 class="title"><a href={recipe.href}>{recipe.title}</a></h2>
		<!-- The card's `lang` is the recipe locale; the hidden labels are UI text. -->
		<div class="meta">
			{#if time}
				<span class="time"><Icon name="clock" /> <span class="visually-hidden" lang={currentLanguage()}>{t().recipes[`${time.kind}Time`]}</span>{formatMinutes(time.minutes)}</span>
			{/if}
			{#if recipe.servings}
				<span class="time"><Icon name="users" /> <span class="visually-hidden" lang={currentLanguage()}>{t().recipes.servings}</span>{recipe.servings}</span>
			{/if}
			{#if recipe.rating > 0}
				<span class="time"><Icon name="star" filled /> <span class="visually-hidden" lang={currentLanguage()}>{t().recipes.rating}</span>{recipe.rating}/5</span>
			{/if}
		</div>
		{#if shownTags.length > 0}
			<ul class="tags" aria-label={t().recipes.tags}>
				{#each shownTags as tag (tag)}
					<li>{tag}</li>
				{/each}
				{#if hiddenTags > 0}
					<li class="more">+{hiddenTags}</li>
				{/if}
			</ul>
		{/if}
	</div>
</article>

<style>
	.card {
		position: relative;
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		overflow: hidden;
		box-shadow: var(--shadow-s);
		transition:
			box-shadow 0.2s ease,
			transform 0.2s ease,
			border-color 0.2s ease;
	}

	.card:hover {
		box-shadow: var(--shadow);
		transform: translateY(-2px);
		border-color: var(--border-strong);
	}

	/* The whole card is the link's click target; the focus ring goes on the card. */
	.card:focus-within {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}

	.title a:focus-visible {
		outline: none;
	}

	.media {
		position: relative;
		aspect-ratio: 4 / 3;
		background: var(--surface-2);
	}

	/* Absolute, so a tall image cannot stretch the 4:3 box (a flex item's
	   min-height is its content's height; bug bash, 2026-11-09). */
	.media img {
		position: absolute;
		inset: 0;
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.placeholder {
		width: 100%;
		height: 100%;
		display: grid;
		place-items: center;
		/* light-dark() follows the theme's color-scheme (app.css), not the OS. */
		background:
			radial-gradient(
				circle at 30% 25%,
				light-dark(hsl(var(--hue) 55% 88% / 0.9), hsl(var(--hue) 35% 32% / 0.9)),
				transparent 60%
			),
			linear-gradient(
				135deg,
				light-dark(hsl(var(--hue) 40% 82%), hsl(var(--hue) 25% 22%)),
				light-dark(hsl(calc(var(--hue) + 40) 45% 74%), hsl(calc(var(--hue) + 40) 25% 18%))
			);
	}

	:global(:root[data-theme='eink']) .placeholder {
		filter: grayscale(1);
	}

	.placeholder span {
		display: grid;
		place-items: center;
		width: 4.5rem;
		height: 4.5rem;
		border-radius: 50%;
		background: light-dark(rgb(255 255 255 / 0.55), rgb(0 0 0 / 0.25));
		box-shadow: inset 0 0 0 6px light-dark(rgb(255 255 255 / 0.35), rgb(255 255 255 / 0.06));
		color: light-dark(hsl(var(--hue) 35% 28%), hsl(var(--hue) 45% 80%));
		font-size: 2rem;
		font-weight: 700;
	}

	.fav {
		position: absolute;
		top: 0.6rem;
		right: 0.6rem;
		display: grid;
		place-items: center;
		width: 2rem;
		height: 2rem;
		border-radius: 50%;
		background: var(--surface);
		color: var(--done);
		box-shadow: var(--shadow-s);
	}

	.body {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		padding: 0.85rem 1rem 1rem;
		flex: 1;
	}

	.title {
		margin: 0;
		font-size: 1.05rem;
		font-weight: 650;
	}

	.title a {
		color: var(--text);
		text-decoration: none;
	}

	/* Stretch the link over the whole card. */
	.title a::after {
		content: '';
		position: absolute;
		inset: 0;
	}

	.meta {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 0.85rem;
		color: var(--text-muted);
		font-size: 0.875rem;
	}

	.time {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
	}

	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		list-style: none;
		margin: auto 0 0;
		padding: 0.2rem 0 0;
	}

	.tags li {
		padding: 0.1rem 0.55rem;
		border-radius: 999px;
		background: var(--surface-2);
		color: var(--text-muted);
		font-size: 0.78rem;
		font-weight: 550;
	}

	.tags .more {
		background: transparent;
	}
</style>
