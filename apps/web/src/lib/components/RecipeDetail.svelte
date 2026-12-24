<script lang="ts">
	import { page } from '$app/state';
	import { afterNavigate, goto } from '$app/navigation';
	import type { Density } from '@dishdown/core';
	import type { RecipeView } from '#lib/recipe-types.ts';
	import { currentUnits } from '#lib/client/units.svelte.ts';
	import { timerStore } from '#lib/client/timers.svelte.ts';
	import { ScreenWakeLock } from '#lib/client/wake-lock.svelte.ts';
	import { secondsFromDataset, stepSnippet } from '#lib/client/duration-buttons.ts';
	import { parseScaleParam, scaledLineParts, withScaleParam } from '#lib/client/scale.ts';
	import { stepNumberStart } from '#lib/client/step-numbers.ts';
	import { t, currentLanguage } from '#lib/i18n/use.svelte.ts';
	import { can } from '#lib/client/role.svelte.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import Icon from './Icon.svelte';
	import CookHistory from './CookHistory.svelte';
	import CookSteps from './CookSteps.svelte';
	import RecipeControls from './RecipeControls.svelte';
	import RecipeHero from './RecipeHero.svelte';
	import RecipeIngredients from './RecipeIngredients.svelte';
	import RecipeMethod from './RecipeMethod.svelte';
	import ShareLinks from './ShareLinks.svelte';
	import type { ListRecipe } from '#lib/grocery-types.ts';
	import type { ShareLinkView } from '#lib/share-types.ts';

	/** Keyed by slug in the route, so every recipe gets fresh scale, checks and cook mode. */
	/**
	 * `shared`: the public page of a share link. It has
	 * no links into the app, no list action and no cook history. The server
	 * already left the private data out of `recipe`.
	 */
	let {
		recipe,
		onList,
		shared = false,
		shares = [],
		densities = {}
	}: {
		recipe: RecipeView;
		onList: ListRecipe | null;
		shared?: boolean;
		shares?: ShareLinkView[];
		/** The density of each ingredient name that has one (#130), for the device's units. */
		densities?: Record<string, Density>;
	} = $props();

	// --- Scaling -------------------------------------------------------------
	// Read from the URL during render, so the server HTML already shows scaled amounts.
	let scale = $state(parseScaleParam(page.url.searchParams.get('scale')));

	// A link to this recipe with another ?scale= (a timer's link) reuses this component.
	afterNavigate((navigation) => {
		if (navigation.shallow) return;
		scale = parseScaleParam(new URL(location.href).searchParams.get('scale'));
	});
	const effective = $derived(recipe.multiplier * scale);
	const servingsShown = $derived(recipe.servings ? recipe.servings * effective : null);

	// Browser-only handlers read `location`: after a shallow URL change, `page.url` can still hold the old URL (seen with replaceState).
	function setScale(next: number): void {
		scale = next;
		const url = withScaleParam(location.href, next);
		if (url.href !== location.href) void goto(url, { state: page.state, shallow: true, replace: true });
	}

	// The ingredient checkboxes live in RecipeIngredients.

	// --- Cook mode -----------------------------------------------------------
	const wakeLock = new ScreenWakeLock();
	let cookMode = $state(false);

	async function toggleCookMode(): Promise<void> {
		cookMode = !cookMode;
		if (cookMode) await wakeLock.enable();
		else await wakeLock.disable();
	}

	// All steps on the page, or one step at a time. A per-device choice, read after mount.
	const COOK_VIEW_KEY = 'dishdown.cookView.v1';
	let cookView = $state<'all' | 'steps'>('all');

	$effect(() => {
		try {
			if (localStorage.getItem(COOK_VIEW_KEY) === 'steps') cookView = 'steps';
		} catch {
			// Storage blocked: the default stays.
		}
	});

	function setCookView(view: 'all' | 'steps'): void {
		cookView = view;
		try {
			localStorage.setItem(COOK_VIEW_KEY, view);
		} catch {
			// The choice then lasts only for this visit.
		}
	}

	// Steps from every group, numbered as on the page.
	const cookSteps = $derived(
		recipe.instructionGroups.flatMap((g, gi) =>
			g.steps.map((s, si) => ({ html: s.html, number: stepNumberStart(recipe.instructionGroups, gi) + si, heading: g.heading || null }))
		)
	);
	const cookIngredients = $derived(
		recipe.ingredientGroups.flatMap((g, gi) =>
			g.lines.map((line, li) => {
				const parts = scaledLineParts(line.parsed, effective, line.joiner, recipe.locale, {
					system: currentUnits(),
					density: line.parsed ? (densities[line.parsed.name] ?? null) : null
				});
				return {
					id: `${gi}-${li}`,
					amount: parts?.amount ?? '',
					rest: parts?.rest ?? '',
					html: parts ? null : line.html,
					name: line.parsed?.name ?? null
				};
			})
		)
	);
	const canStepView = $derived(cookSteps.length >= 2);
	const showSteps = $derived(cookMode && cookView === 'steps' && canStepView);

	// Release the lock when the page goes away.
	$effect(() => () => {
		void wakeLock.disable();
	});

	const wakeText = $derived.by(() => {
		if (!cookMode) return '';
		switch (wakeLock.state) {
			case 'on':
				return t().recipe.wakeOn;
			case 'pending':
				return t().recipe.wakePending;
			case 'unsupported':
				return t().recipe.wakeUnsupported;
			case 'failed':
				return t().recipe.wakeFailed;
			default:
				return '';
		}
	});

	// --- Timers --------------------------------------------------------------
	function visibleText(el: Element): string {
		const clone = el.cloneNode(true) as Element;
		for (const hidden of clone.querySelectorAll('.visually-hidden')) hidden.remove();
		return clone.textContent ?? '';
	}

	/** One delegated listener for every duration button in the recipe body. */
	function timerButtons(node: HTMLElement) {
		const onClick = (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof Element)) return;
			const button = target.closest<HTMLButtonElement>('button.dd-duration');
			if (!button || !node.contains(button)) return;
			const seconds = secondsFromDataset(button.dataset);
			if (seconds === null) return;
			const phrase = visibleText(button);
			const step = button.closest('li, p, td') ?? button;
			timerStore.start({
				label: stepSnippet(visibleText(step), phrase),
				recipeTitle: recipe.title,
				href: location.pathname + location.search,
				seconds
			});
			button.classList.add('is-started');
		};
		node.addEventListener('click', onClick);
		return () => node.removeEventListener('click', onClick);
	}

	// --- Display data (the hero's own facts are in RecipeHero) ---------------
	const hasIngredients = $derived(recipe.ingredientGroups.some((g) => g.lines.length > 0));
	const hasMethod = $derived(recipe.methodHtml.trim() !== '' || recipe.instructionGroups.some((g) => g.steps.length > 0));
	const noteHeadingFromNote = $derived(recipe.sections.find((s) => s.heading)?.heading ?? null);
	const notesHeading = $derived(noteHeadingFromNote ?? (recipe.sections.length > 0 ? t().recipe.notes : null));
	const showJumpBar = $derived(hasIngredients && hasMethod);
	const scalable = $derived(recipe.ingredientGroups.some((g) => g.lines.some((l) => l.parsed?.quantity != null)));
</script>

<article class={['recipe', { 'cook-mode': cookMode }]} lang={recipe.locale} {@attach timerButtons}>
	{#if !shared}
		<div class="top-links">
			<a class="back" href="/"><Icon name="back" /> {t().recipe.allRecipes}</a>
			<div class="top-actions">
				{#if page.data.features.share && can.change}<ShareLinks slug={recipe.slug} links={shares} />{/if}
				{#if can.change}<a class="btn small edit-link" href={`/recipes/${recipe.slug}/edit`}><Icon name="pencil" /> {t().common.edit}</a>{/if}
			</div>
		</div>
	{/if}

	<RecipeHero {recipe} {shared} {scale} {servingsShown} {scalable} />

	{#if recipe.warnings.length > 0}
		<aside class="warnings" aria-label={t().recipe.problemsLabel} lang={currentLanguage()}>
			<strong>{t().recipe.problemsTitle}</strong>
			<ul>
				{#each recipe.warnings as w, i (i)}<li>{errorText(currentLanguage(), w)}</li>{/each}
			</ul>
		</aside>
	{/if}

	{#if hasIngredients || hasMethod}
		<RecipeControls
			{recipe}
			{scale}
			{scalable}
			{servingsShown}
			{cookMode}
			{cookView}
			{canStepView}
			{wakeText}
			onscale={setScale}
			oncookmode={toggleCookMode}
			oncookview={setCookView}
		/>
	{/if}

	{#if showSteps}
		<div class="step-view">
			<CookSteps steps={cookSteps} ingredients={cookIngredients} slug={recipe.slug} locale={recipe.locale} />
		</div>
	{/if}

	{#if showJumpBar}
		<nav class={['jump', { 'steps-hidden': showSteps }]} aria-label={t().recipe.sections} lang={currentLanguage()}>
			<a href="#ingredients">{t().recipe.ingredients}</a>
			<a href="#method">{t().recipe.method}</a>
			{#if notesHeading}<a href="#notes" lang={noteHeadingFromNote ? recipe.locale : currentLanguage()}>{notesHeading}</a>{/if}
			{#if !shared}<a href="#history">{t().recipe.history}</a>{/if}
		</nav>
	{/if}

	<div class={['layout', { 'steps-hidden': showSteps, single: !hasIngredients || !hasMethod }]}>
		{#if hasIngredients}
			<RecipeIngredients {recipe} {scale} {effective} {onList} {shared} {densities} />
		{/if}

		<div class="main-col">
			<RecipeMethod {recipe} {hasMethod} />

			{#if !shared && page.data.features.cookHistory}<CookHistory slug={recipe.slug} {scale} history={recipe.history} />{/if}

			{#if !shared && recipe.usedIn.length > 0}
				<section id="used-in" class="used-in" aria-labelledby="used-in-title">
					<h2 id="used-in-title" lang={currentLanguage()}>{t().recipe.usedIn}</h2>
					<ul>
						{#each recipe.usedIn as user (user.slug)}
							<li><a href={`/recipes/${encodeURIComponent(user.slug)}`} lang={recipe.locale}>{user.title}</a></li>
						{/each}
					</ul>
				</section>
			{/if}
		</div>
	</div>
</article>

<style>
	.recipe {
		max-width: var(--content-max);
		margin: 0 auto;
		padding: 1rem var(--gutter) 0;
	}

	.top-links {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		margin-bottom: 1rem;
	}

	.top-actions {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.cook-mode .top-actions {
		display: none;
	}

	.back {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		color: var(--text-muted);
		font-weight: 550;
		text-decoration: none;
	}

	.back:hover {
		color: var(--accent);
	}

	/* The hero, the controls, the ingredients and the method have their own
	   components (RecipeHero, RecipeControls, RecipeIngredients, RecipeMethod). */
	.warnings {
		margin: 0 0 1.25rem;
		padding: 0.75rem 1rem;
		border-radius: var(--radius);
		background: var(--warn-soft);
		color: var(--warn);
		font-size: 0.9rem;
	}

	.warnings ul {
		margin: 0.25rem 0 0;
		padding-left: 1.25rem;
	}

	/* The step view replaces the page on screen only: print always shows the full recipe. */
	@media screen {
		.jump.steps-hidden,
		.layout.steps-hidden {
			display: none;
		}
	}

	/* Jump bar (mobile) ------------------------------------------------------ */
	.jump {
		position: sticky;
		top: 0;
		z-index: 20;
		display: flex;
		gap: 0.25rem;
		margin: 0 calc(-1 * var(--gutter)) 1rem;
		padding: 0.5rem var(--gutter);
		background: color-mix(in srgb, var(--bg) 92%, transparent);
		backdrop-filter: blur(8px);
		border-bottom: 1px solid var(--border);
		/* Four labels do not fit a 360 px phone: the bar scrolls, the page does not. */
		overflow-x: auto;
		scrollbar-width: none;
	}

	.jump a {
		flex: 1 0 auto;
		padding: 0.5rem 0.6rem;
		white-space: nowrap;
		border-radius: 999px;
		background: var(--surface);
		border: 1px solid var(--border);
		color: var(--text);
		font-weight: 600;
		font-size: 0.9rem;
		text-align: center;
		text-decoration: none;
	}

	.jump a:hover {
		border-color: var(--border-strong);
	}

	/* Below 24rem, four labels do not fit: smaller text, and a fade at the right
	   edge shows that the bar scrolls. */
	@media (max-width: 24rem) {
		.jump {
			gap: 0.2rem;
			mask-image: linear-gradient(to right, #000 calc(100% - 1.5rem), transparent);
		}

		.jump a {
			padding: 0.45rem 0.5rem;
			font-size: 0.82rem;
		}
	}

	@media (min-width: 48rem) {
		.jump {
			display: none;
		}
	}

	/* Layout ----------------------------------------------------------------- */
	.layout {
		display: grid;
		gap: 1.5rem;
	}

	/* Two columns from 48rem, so a tablet in portrait shows the ingredients next
	   to the steps (UX pass, 2026-11-28). RecipeIngredients makes its box sticky. */
	@media (min-width: 48rem) {
		.layout:not(.single) {
			grid-template-columns: minmax(15rem, 20rem) minmax(0, 1fr);
			align-items: start;
			gap: 1.5rem;
		}
	}

	@media (min-width: 60rem) {
		.layout:not(.single) {
			grid-template-columns: minmax(17rem, 22rem) minmax(0, 1fr);
			gap: 2.5rem;
		}
	}

	/* Timer buttons in step text (RecipeMethod's prose; the listener is timerButtons). */
	.recipe :global(button.dd-duration) {
		display: inline-flex;
		align-items: center;
		gap: 0.3em;
		margin: 0 0.05em;
		padding: 0.05em 0.55em 0.05em 0.45em;
		border: 1px solid color-mix(in srgb, var(--herb) 45%, transparent);
		border-radius: 999px;
		background: var(--herb-soft);
		color: var(--herb);
		font-weight: 650;
		line-height: 1.35;
		cursor: pointer;
		vertical-align: baseline;
		white-space: nowrap;
	}

	.recipe :global(button.dd-duration::before) {
		content: '';
		width: 0.85em;
		height: 0.85em;
		flex: none;
		background: currentColor;
		mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.5' stroke-linecap='round'%3E%3Ccircle cx='12' cy='13' r='8'/%3E%3Cpath d='M12 9v4l2 2M10 2h4'/%3E%3C/svg%3E")
			center / contain no-repeat;
	}

	.recipe :global(button.dd-duration:hover) {
		background: var(--herb);
		color: var(--surface);
	}

	.recipe :global(button.dd-duration.is-started) {
		border-style: solid;
		border-color: var(--herb);
	}

	/* Print (#39): the title, the image, the facts, the ingredients at the current
	   scale, the steps and the notes. No navigation, controls, timers, checkboxes or
	   cook history. Cook mode does not change the print. Each part's component has
	   its own print rules. */
	.used-in {
		margin-top: 2rem;
	}

	.used-in h2 {
		margin: 0 0 0.5rem;
	}

	.used-in ul {
		margin: 0;
		padding-left: 1.25rem;
	}

	@media print {
		.recipe {
			max-width: none;
			padding: 0;
		}

		.top-links,
		.step-view,
		.jump,
		.used-in,
		.warnings {
			display: none;
		}

		/* A duration reads as plain text. */
		.recipe :global(button.dd-duration) {
			display: inline;
			padding: 0;
			margin: 0;
			border: 0;
			background: none;
			color: inherit;
			font: inherit;
			white-space: normal;
		}

		.recipe :global(button.dd-duration::before) {
			display: none;
		}
	}
</style>
