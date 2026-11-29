<script lang="ts">
	import { formatMinutes, readRating } from '@dishdown/core';
	import { page } from '$app/state';
	import { afterNavigate, goto } from '$app/navigation';
	import type { RecipeView } from '#lib/recipe-types.ts';
	import { timerStore } from '#lib/client/timers.svelte.ts';
	import { ScreenWakeLock } from '#lib/client/wake-lock.svelte.ts';
	import { checkedKey, readIdSet, writeIdSet } from '#lib/client/session-store.ts';
	import { durationSpansToButtons, secondsFromDataset, stepSnippet } from '#lib/client/duration-buttons.ts';
	import {
		canStep,
		formatNumber,
		formatScaleLabel,
		parseScaleParam,
		SCALE_PRESETS,
		scaledLineParts,
		stepScale,
		withScaleParam
	} from '#lib/client/scale.ts';
	import { t, currentLanguage } from '#lib/i18n/use.svelte.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import Icon from './Icon.svelte';
	import AddToList from './AddToList.svelte';
	import CookHistory from './CookHistory.svelte';
	import CookSteps from './CookSteps.svelte';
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
		shares = []
	}: { recipe: RecipeView; onList: ListRecipe | null; shared?: boolean; shares?: ShareLinkView[] } = $props();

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
			g.steps.map((s, si) => ({ html: s.html, number: stepNumberStart(gi) + si, heading: g.heading || null }))
		)
	);
	const cookIngredients = $derived(
		recipe.ingredientGroups.flatMap((g, gi) =>
			g.lines.map((line, li) => {
				const parts = scaledLineParts(line.parsed, effective, line.joiner, recipe.locale);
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

	// --- Display data --------------------------------------------------------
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

	const hasIngredients = $derived(recipe.ingredientGroups.some((g) => g.lines.length > 0));
	const hasMethod = $derived(recipe.methodHtml.trim() !== '' || recipe.instructionGroups.some((g) => g.steps.length > 0));
	const noteHeadingFromNote = $derived(recipe.sections.find((s) => s.heading)?.heading ?? null);
	const notesHeading = $derived(noteHeadingFromNote ?? (recipe.sections.length > 0 ? t().recipe.notes : null));
	const showJumpBar = $derived(hasIngredients && hasMethod);
	const scalable = $derived(recipe.ingredientGroups.some((g) => g.lines.some((l) => l.parsed?.quantity != null)));

	const methodHtml = $derived(durationSpansToButtons(recipe.methodHtml, t().recipe.startTimerFor));

	function stepNumberStart(groupIndex: number): number {
		let n = 1;
		for (let i = 0; i < groupIndex; i++) n += recipe.instructionGroups[i]!.steps.length;
		return n;
	}
</script>

<article class="recipe" class:cook-mode={cookMode} lang={recipe.locale} {@attach timerButtons}>
	{#if !shared}
		<div class="top-links">
			<a class="back" href="/"><Icon name="back" /> {t().recipe.allRecipes}</a>
			<div class="top-actions">
				<ShareLinks slug={recipe.slug} links={shares} />
				<a class="btn small edit-link" href={`/recipes/${recipe.slug}/edit`}><Icon name="pencil" /> {t().common.edit}</a>
			</div>
		</div>
	{/if}

	<header class="hero" class:has-image={!!recipe.image}>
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
				{#each nutrition as n (n.key)}
					<div class="badge"><dt>{t().recipe.nutrition[n.key]}</dt><dd>{n.value}</dd></div>
				{/each}
			</dl>
			{#if source}
				<p class="source" lang={currentLanguage()}>
					<Icon name="link" /> {t().recipe.source}: <a href={source.href} rel="noopener noreferrer external" target="_blank">{source.host}<span class="visually-hidden">{t().recipe.opensInNewTab}</span></a>
				</p>
			{/if}
		</div>
	</header>

	{#if recipe.warnings.length > 0}
		<aside class="warnings" aria-label={t().recipe.problemsLabel} lang={currentLanguage()}>
			<strong>{t().recipe.problemsTitle}</strong>
			<ul>
				{#each recipe.warnings as w, i (i)}<li>{errorText(currentLanguage(), w)}</li>{/each}
			</ul>
		</aside>
	{/if}

	{#if hasIngredients || hasMethod}
		<div class="controls" lang={currentLanguage()}>
			{#if scalable}
				<div class="scaler" role="group" aria-labelledby="scale-label">
					<span id="scale-label" class="scaler-label">{recipe.servings ? t().recipe.servings : t().recipe.scale}</span>
					<div class="stepper">
						<button
							type="button"
							class="icon-btn"
							disabled={!canStep(scale, -1, recipe.servings, recipe.multiplier)}
							onclick={() => setScale(stepScale(scale, -1, recipe.servings, recipe.multiplier))}
						>
							<Icon name="minus" /><span class="visually-hidden">{recipe.servings ? t().recipe.fewerServings : t().recipe.smaller}</span>
						</button>
						<output class="scale-value" aria-live="polite" aria-atomic="true">
							{#if servingsShown !== null}
								{formatNumber(servingsShown, recipe.locale)}<span class="visually-hidden">{t().recipe.servingsUnit}</span>
							{:else}
								{formatScaleLabel(scale, recipe.locale)}
							{/if}
						</output>
						<button
							type="button"
							class="icon-btn"
							disabled={!canStep(scale, 1, recipe.servings, recipe.multiplier)}
							onclick={() => setScale(stepScale(scale, 1, recipe.servings, recipe.multiplier))}
						>
							<Icon name="plus" /><span class="visually-hidden">{recipe.servings ? t().recipe.moreServings : t().recipe.larger}</span>
						</button>
					</div>
					<div class="presets">
						{#each SCALE_PRESETS as preset (preset)}
							<button type="button" class="btn preset" aria-pressed={scale === preset} onclick={() => setScale(preset)}>
								<span class="visually-hidden">{t().recipe.scalePreset}</span>{formatScaleLabel(preset, recipe.locale)}
							</button>
						{/each}
					</div>
				</div>
			{/if}
			<div class="cook">
				<button type="button" class="btn cook-btn" aria-pressed={cookMode} onclick={toggleCookMode}>
					<Icon name="chef" /> {t().recipe.cookMode}
				</button>
				{#if cookMode && canStepView}
					<div class="cook-view" role="group" aria-label={t().recipe.cookMode}>
						<button type="button" class="btn" aria-pressed={cookView === 'all'} onclick={() => setCookView('all')}>{t().recipe.allSteps}</button>
						<button type="button" class="btn" aria-pressed={cookView === 'steps'} onclick={() => setCookView('steps')}>{t().recipe.stepByStep}</button>
					</div>
				{/if}
				<span class="wake-status" role="status">{wakeText}</span>
				<!-- The print view is the stylesheet below; "Save as PDF" in the dialog gives a PDF. -->
				<button type="button" class="btn print-btn" onclick={() => window.print()}>
					<Icon name="printer" /> {t().recipe.print}
				</button>
			</div>
		</div>
	{/if}

	{#if showSteps}
		<div class="step-view">
			<CookSteps steps={cookSteps} ingredients={cookIngredients} slug={recipe.slug} locale={recipe.locale} />
		</div>
	{/if}

	{#if showJumpBar}
		<nav class="jump" class:steps-hidden={showSteps} aria-label={t().recipe.sections} lang={currentLanguage()}>
			<a href="#ingredients">{t().recipe.ingredients}</a>
			<a href="#method">{t().recipe.method}</a>
			{#if notesHeading}<a href="#notes" lang={noteHeadingFromNote ? recipe.locale : currentLanguage()}>{notesHeading}</a>{/if}
			{#if !shared}<a href="#history">{t().recipe.history}</a>{/if}
		</nav>
	{/if}

	<div class="layout" class:steps-hidden={showSteps} class:single={!hasIngredients || !hasMethod}>
		{#if hasIngredients}
			<section id="ingredients" class="ingredients" aria-labelledby="ingredients-title">
				<div class="section-head">
					<h2 id="ingredients-title" lang={currentLanguage()}>{t().recipe.ingredients}</h2>
					{#if checkedCount > 0}
						<button type="button" class="link-btn" lang={currentLanguage()} onclick={clearChecks}>{t().recipe.uncheckAll}</button>
					{/if}
				</div>
				{#if !shared}
					<div class="list-action" lang={currentLanguage()}>
						<AddToList {recipe} {scale} {onList} />
					</div>
				{/if}
				{#each recipe.ingredientGroups as group, gi (gi)}
					{#if group.heading}<h3>{group.heading}</h3>{/if}
					{#if group.lines.length > 0}
						<ul class="ingredient-list">
							{#each group.lines as line, li (li)}
								{@const id = `${gi}-${li}`}
								{@const parts = scaledLineParts(line.parsed, effective, line.joiner, recipe.locale)}
								<li class:checked={checked[id]}>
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
		{/if}

		<div class="main-col">
			{#if hasMethod}
				<section id="method" class="method" aria-labelledby="method-title">
					<h2 id="method-title" lang={currentLanguage()}>{t().recipe.method}</h2>
					{#if recipe.methodHtml}
						<div class="prose method-prose">{@html methodHtml}</div>
					{/if}
					{#each recipe.instructionGroups as group, gi (gi)}
						{#if group.heading}<h3>{group.heading}</h3>{/if}
						{#if group.steps.length > 0}
							<ol class="steps" start={stepNumberStart(gi)}>
								{#each group.steps as step, si (si)}
									<li class="prose">{@html durationSpansToButtons(step.html, t().recipe.startTimerFor)}</li>
								{/each}
							</ol>
						{/if}
					{/each}
				</section>
			{/if}

			{#each recipe.sections as section, i (i)}
				<section class="extra" id={i === 0 ? 'notes' : undefined}>
					{#if section.heading}
						{#if section.level <= 2}<h2>{section.heading}</h2>{:else}<h3>{section.heading}</h3>{/if}
					{/if}
					<div class="prose">{@html durationSpansToButtons(section.html, t().recipe.startTimerFor)}</div>
				</section>
			{/each}

			{#if !shared}<CookHistory slug={recipe.slug} history={recipe.history} />{/if}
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

	/* Hero ------------------------------------------------------------------ */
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

	/* Controls -------------------------------------------------------------- */
	.controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem 1.5rem;
		padding: 0.75rem 1rem;
		margin-bottom: 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.scaler {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.75rem;
	}

	.scaler-label {
		font-weight: 650;
	}

	.stepper {
		display: flex;
		align-items: center;
		gap: 0.25rem;
	}

	.scale-value {
		min-width: 3.2rem;
		text-align: center;
		font-size: 1.15rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.presets {
		display: flex;
		gap: 0.3rem;
	}

	.preset {
		min-width: 3rem;
		min-height: 2.25rem;
		padding: 0.25rem 0.6rem;
		font-variant-numeric: tabular-nums;
	}

	.cook {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.25rem 0.75rem;
	}

	.cook-view {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
	}

	.cook-view .btn {
		white-space: nowrap;
	}

	/* The step view replaces the page on screen only: print always shows the full recipe. */
	@media screen {
		.jump.steps-hidden,
		.layout.steps-hidden {
			display: none;
		}
	}

	.wake-status {
		color: var(--text-muted);
		font-size: 0.85rem;
	}

	.wake-status:empty {
		display: none;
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

	section {
		scroll-margin-top: 4rem;
	}

	/* Two columns from 48rem, so a tablet in portrait shows the ingredients next
	   to the steps (UX pass, 2026-11-28). */
	@media (min-width: 48rem) {
		.layout:not(.single) {
			grid-template-columns: minmax(15rem, 20rem) minmax(0, 1fr);
			align-items: start;
			gap: 1.5rem;
		}

		.layout:not(.single) .ingredients {
			position: sticky;
			top: 1rem;
			max-height: calc(100vh - 2rem - var(--tray-space, 0px));
			overflow-y: auto;
		}

		section {
			scroll-margin-top: 1rem;
		}
	}

	@media (min-width: 60rem) {
		.layout:not(.single) {
			grid-template-columns: minmax(17rem, 22rem) minmax(0, 1fr);
			gap: 2.5rem;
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

	.cook-mode .list-action {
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

	/* Ingredients ----------------------------------------------------------- */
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

	/* Method ---------------------------------------------------------------- */
	.steps {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.steps li {
		position: relative;
		padding: 0 0 1.1rem 2.75rem;
	}

	.steps li::before {
		content: counter(list-item);
		position: absolute;
		left: 0;
		top: 0.05rem;
		display: grid;
		place-items: center;
		width: 1.9rem;
		height: 1.9rem;
		border-radius: 50%;
		background: var(--accent-soft);
		color: var(--accent);
		font-weight: 700;
		font-size: 0.9rem;
		font-variant-numeric: tabular-nums;
	}

	.extra {
		margin-top: 2rem;
		padding-top: 1.5rem;
		border-top: 1px solid var(--border);
	}

	.method + .extra {
		margin-top: 1rem;
	}

	/* Prose from the server ({@html}) ---------------------------------------- */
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

	/* Timer buttons in step text. */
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

	/* Cook mode: larger text for reading at a distance. */
	.cook-mode .method,
	.cook-mode .extra {
		font-size: 1.3rem;
		line-height: 1.65;
	}

	.cook-mode .steps li {
		padding-left: 3.25rem;
		padding-bottom: 1.5rem;
	}

	.cook-mode .steps li::before {
		width: 2.3rem;
		height: 2.3rem;
		font-size: 1.05rem;
	}

	.cook-mode .ingredient-list {
		font-size: 1.12rem;
	}

	.cook-mode .ingredient-list input {
		width: 1.45rem;
		height: 1.45rem;
	}

	.print-only {
		display: none;
	}

	/* Print (#39): the title, the image, the facts, the ingredients at the current
	   scale, the steps and the notes. No navigation, controls, timers, checkboxes or
	   cook history. Cook mode does not change the print. */
	@media print {
		.recipe {
			max-width: none;
			padding: 0;
		}

		.top-links,
		.step-view,
		.controls,
		.jump,
		.warnings,
		.tags,
		.list-action,
		.link-btn,
		.from-history,
		.ingredient-list input {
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

		/* Landscape paper can be wider than 48rem: keep the screen's two columns, but
		   without the sticky, scrolling ingredients box that would cut the list. */
		.layout:not(.single) .ingredients,
		.ingredients {
			position: static;
			max-height: none;
			overflow: visible;
			padding: 0;
			border: 0;
			border-radius: 0;
		}

		.cook-mode .method,
		.cook-mode .extra,
		.cook-mode .ingredient-list {
			font-size: inherit;
			line-height: inherit;
		}

		.cook-mode .steps li {
			padding: 0 0 1.1rem 2.75rem;
		}

		.checked .line {
			color: inherit;
			text-decoration: none;
		}

		.ingredient-list label {
			padding: 0.3rem 0;
		}

		.ingredient-list li,
		.steps li {
			break-inside: avoid;
		}

		h2,
		h3 {
			break-after: avoid;
		}

		/* A step number keeps a ring, because paper leaves out the filled circle. */
		.steps li::before {
			border: 1.5px solid currentColor;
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
