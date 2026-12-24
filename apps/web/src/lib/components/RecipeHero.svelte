<script lang="ts">
	import { formatMinutes, readRating } from '@dishdown/core';
	import { page } from '$app/state';
	import type { RecipeView } from '#lib/recipe-types.ts';
	import { formatNumber, formatScaleLabel } from '#lib/client/scale.ts';
	import { t, currentLanguage } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';

	/** The top of a recipe page: image, tags, title, intro, facts and source. */
	let {
		recipe,
		shared,
		scale,
		servingsShown,
		scalable
	}: {
		recipe: RecipeView;
		/** The public page of a share link: tags are not links. */
		shared: boolean;
		/** The reader's scale, without the note's multiplier. */
		scale: number;
		/** The servings at the current scale, or null when the note has none. */
		servingsShown: number | null;
		/** True when an ingredient has a quantity, so the page shows the scaler. */
		scalable: boolean;
	} = $props();

	const rating = $derived(readRating(recipe.frontmatter, 'rating'));
	const times = $derived(
		[
			{ label: t().recipe.prep, value: recipe.meta.times.prep },
			{ label: t().recipe.cook, value: recipe.meta.times.cook },
			{ label: t().recipe.total, value: recipe.meta.times.total }
		].filter((t): t is { label: string; value: number } => typeof t.value === 'number' && t.value > 0)
	);
	const NUTRITION = ['calories', 'carbs', 'fat', 'protein'] as const;
	const nutrition = $derived(
		NUTRITION.flatMap((key) => {
			const v = recipe.frontmatter[key];
			return typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? [{ key, value: String(v) }] : [];
		})
	);
	const source = $derived.by(() => {
		const v = recipe.frontmatter.source;
		if (typeof v !== 'string' || !/^https?:\/\//i.test(v.trim())) return null;
		try {
			const url = new URL(v.trim());
			return { href: url.href, host: url.hostname.replace(/^www\./, '') };
		} catch {
			return null;
		}
	});
	const externalImage = $derived(recipe.image !== null && /^https?:\/\//i.test(recipe.image));
</script>

<header class={['hero', { 'has-image': !!recipe.image }]}>
	{#if recipe.image}
		<figure class="hero-image">
			<img
				src={recipe.image}
				alt=""
				decoding="async"
				fetchpriority="high"
				referrerpolicy={externalImage ? 'no-referrer' : undefined}
			/>
		</figure>
	{/if}
	<div class="hero-text">
		{#if recipe.tags.length > 0}
			<ul class="tags" aria-label={t().recipe.tags} lang={currentLanguage()}>
				{#each recipe.tags as tag (tag)}
					<li>{#if shared}<span>{tag}</span>{:else}<a href="/?tag={encodeURIComponent(tag)}">{tag}</a>{/if}</li>
				{/each}
			</ul>
		{/if}
		<h1>
			{recipe.title}
			{#if recipe.meta.favorite}
				<span class="fav" title={t().recipe.favourite}><Icon name="heart" filled /><span class="visually-hidden">{t().recipe.favouriteHidden}</span></span>
			{/if}
		</h1>
		{#if recipe.introHtml}
			<div class="prose intro">{@html recipe.introHtml}</div>
		{/if}

		<dl class="badges" lang={currentLanguage()}>
			{#each times as t (t.label)}
				<div class="badge"><dt><Icon name="clock" /> {t.label}</dt><dd>{formatMinutes(t.value)}</dd></div>
			{/each}
			{#if recipe.servings}
				<div class="badge"><dt><Icon name="users" /> {t().recipe.serves}</dt><dd>{formatNumber(servingsShown ?? recipe.servings, recipe.locale)}</dd></div>
			{/if}
			{#if rating > 0}
				<div class="badge"><dt><Icon name="star" filled /> {t().recipe.rating}</dt><dd>{rating}/5</dd></div>
			{/if}
			{#if scalable && !recipe.servings && scale !== 1}
				<!-- On screen the scaler shows this; on paper the scaler is hidden. -->
				<div class="badge print-only"><dt>{t().recipe.scale}</dt><dd>{formatScaleLabel(scale, recipe.locale)}</dd></div>
			{/if}
			{#if recipe.meta.cookedCount > 0}
				<div class="badge from-history"><dt>{t().recipe.cooked}</dt><dd>{recipe.meta.cookedCount}×</dd></div>
			{/if}
			{#if recipe.meta.lastMade}
				<div class="badge from-history"><dt>{t().recipe.lastMade}</dt><dd>{recipe.meta.lastMade}</dd></div>
			{/if}
			{#each recipe.meta.diet as diet (diet)}
				<div class="badge herb"><dt class="visually-hidden">{t().recipe.diet}</dt><dd>{diet}</dd></div>
			{/each}
			{#if recipe.meta.allergens.length > 0}
				<div class="badge warn"><dt>{t().recipe.allergens}</dt><dd>{recipe.meta.allergens.join(', ')}</dd></div>
			{/if}
			{#if page.data.features.nutrition}
				{#each nutrition as n (n.key)}
					<div class="badge"><dt>{t().recipe.nutrition[n.key]}</dt><dd>{n.value}</dd></div>
				{/each}
			{/if}
		</dl>
		{#if source}
			<p class="source" lang={currentLanguage()}>
				<Icon name="link" /> {t().recipe.source}: <a href={source.href} rel="noopener noreferrer external" target="_blank">{source.host}<span class="visually-hidden">{t().recipe.opensInNewTab}</span></a>
			</p>
		{/if}
	</div>
</header>

<style>
	.hero {
		display: grid;
		gap: 1.25rem;
		margin-bottom: 1.5rem;
	}

	.hero-image {
		margin: 0 calc(-1 * var(--gutter));
		aspect-ratio: 16 / 10;
		background: var(--surface-2);
		overflow: hidden;
	}

	.hero-image img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	@media (min-width: 48rem) {
		.hero.has-image {
			grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
			align-items: center;
			gap: 2rem;
		}

		.hero-image {
			order: 2;
			margin: 0;
			border-radius: var(--radius-l);
			aspect-ratio: 4 / 3;
			box-shadow: var(--shadow);
		}
	}

	/* A phone in landscape: the title and a 4:3 image filled more than the
	   screen, and the ingredients started on the third screen (UX pass, 2026-11-28). */
	@media (max-height: 32rem) {
		.hero-image {
			max-height: 60vh;
		}

		.hero {
			margin-bottom: 1rem;
		}
	}

	h1 {
		margin: 0.25rem 0 0.5rem;
		font-size: clamp(1.8rem, 5vw, 2.75rem);
		letter-spacing: -0.025em;
	}

	.fav {
		display: inline-flex;
		vertical-align: middle;
		color: var(--done);
		font-size: 0.6em;
	}

	.intro {
		color: var(--text-muted);
		font-size: 1.075rem;
	}

	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.tags a,
	.tags span {
		display: inline-block;
		padding: 0.15rem 0.65rem;
		border-radius: 999px;
		background: var(--accent-soft);
		color: var(--accent);
		font-size: 0.8rem;
		font-weight: 600;
		text-decoration: none;
	}

	.tags a:hover {
		text-decoration: underline;
	}

	.badges {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin: 1rem 0 0;
	}

	.badge {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.35rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--surface);
		font-size: 0.875rem;
	}

	.badge dt {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		color: var(--text-muted);
		text-transform: capitalize;
	}

	.badge dd {
		margin: 0;
		font-weight: 650;
	}

	.badge.herb {
		background: var(--herb-soft);
		border-color: transparent;
		color: var(--herb);
	}

	.badge.warn {
		background: var(--warn-soft);
		border-color: transparent;
	}

	.badge.warn dt,
	.badge.warn dd {
		color: var(--warn);
	}

	.source {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		margin: 0.75rem 0 0;
		color: var(--text-muted);
		font-size: 0.9rem;
	}

	/* Prose from the server ({@html}): the intro. RecipeMethod has the same rules. */
	.prose :global(p) {
		margin: 0 0 0.75rem;
	}

	.prose :global(p:last-child) {
		margin-bottom: 0;
	}

	.prose :global(ul),
	.prose :global(ol) {
		padding-left: 1.25rem;
		margin: 0 0 0.75rem;
	}

	.prose :global(img) {
		display: block;
		max-width: 100%;
		height: auto;
		border-radius: var(--radius);
		margin: 0.75rem 0;
	}

	.prose :global(blockquote) {
		margin: 0.75rem 0;
		padding: 0.25rem 1rem;
		border-left: 3px solid var(--border-strong);
		color: var(--text-muted);
	}

	.prose :global(code) {
		font-family: var(--font-mono);
		font-size: 0.9em;
		padding: 0.1em 0.3em;
		border-radius: 4px;
		background: var(--surface-2);
	}

	.prose :global(pre) {
		overflow-x: auto;
		padding: 0.75rem;
		border-radius: var(--radius-s);
		background: var(--surface-2);
	}

	.prose :global(table) {
		border-collapse: collapse;
		display: block;
		overflow-x: auto;
	}

	.prose :global(th),
	.prose :global(td) {
		border: 1px solid var(--border);
		padding: 0.3rem 0.6rem;
	}

	.prose :global(.dd-wikilink) {
		font-weight: 550;
	}

	.print-only {
		display: none;
	}

	@media print {
		.tags,
		.from-history {
			display: none;
		}

		.badge.print-only {
			display: inline-flex;
		}

		.hero,
		.hero.has-image {
			display: flex;
			flex-direction: row-reverse;
			align-items: flex-start;
			gap: 1.5rem;
			margin-bottom: 1.25rem;
		}

		.hero-text {
			flex: 1;
		}

		.hero-image {
			order: 0;
			flex: 0 0 38%;
			margin: 0;
			aspect-ratio: 4 / 3;
			border-radius: var(--radius);
			box-shadow: none;
			break-inside: avoid;
		}

		h1 {
			font-size: 1.9rem;
		}

		.badges {
			gap: 0.35rem;
		}

		.badge {
			padding: 0.15rem 0.6rem;
		}

		/* Paper shows the link's address, not the host name alone. */
		.source a::after {
			content: ' (' attr(href) ')';
			font-size: 0.85em;
			word-break: break-all;
		}
	}
</style>
