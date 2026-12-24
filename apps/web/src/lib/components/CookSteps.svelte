<script lang="ts" module>
	export interface CookStep {
		html: string;
		number: number;
		heading: string | null;
	}

	export interface CookIngredient {
		id: string;
		amount: string;
		rest: string;
		/** The original line, when the amount could not be scaled. */
		html: string | null;
		name: string | null;
	}
</script>

<script lang="ts">
	import { displayTemperatures } from '@dishdown/core';
	import { currentUnits } from '#lib/client/units.svelte.ts';
	import { durationSpansToButtons } from '#lib/client/duration-buttons.ts';
	import { readCookStep, writeCookStep } from '#lib/client/session-store.ts';
	import { ingredientsForStep, stepText } from '#lib/client/step-ingredients.ts';
	import { timerStore } from '#lib/client/timers.svelte.ts';
	import { t, currentLanguage } from '#lib/i18n/use.svelte.ts';

	/**
	 * One step at a time, for cooking with one hand. The "Step n of m" heading is an
	 * `aria-live="polite"` region, so a screen reader announces each change; the focus
	 * stays on the button that was pressed.
	 */
	let {
		steps,
		ingredients,
		slug,
		locale
	}: { steps: CookStep[]; ingredients: CookIngredient[]; slug: string; locale: string } = $props();

	let index = $state(0);
	let loaded = false;

	// Restored after mount, so the server HTML and the first client render agree.
	$effect(() => {
		index = readCookStep(slug);
		loaded = true;
	});

	const current = $derived(Math.max(0, Math.min(index, steps.length - 1)));
	const step = $derived(steps[current]);
	const matched = $derived.by(() => {
		if (!step) return [];
		const found = ingredientsForStep(
			stepText(step.html),
			ingredients.map((i) => i.name)
		);
		return found.map((i) => ingredients[i]!);
	});

	function go(delta: number): void {
		const next = Math.max(0, Math.min(current + delta, steps.length - 1));
		if (next === current) return;
		index = next;
		if (loaded) writeCookStep(slug, next);
	}

	let area: HTMLElement | undefined = $state();
	let bar: HTMLElement | undefined = $state();

	// Shows the step when this view opens and when a timer starts (#248): on a phone the
	// step bar, moved up by the timer tray, can cover it. A step in full view does not move.
	$effect(() => {
		void timerStore.lastStarted;
		// Two frames: the tray appears in the first, and sets --tray-space from its height after it.
		let frame = requestAnimationFrame(() => {
			frame = requestAnimationFrame(() => {
				if (!area || !bar) return;
				const { top, bottom } = area.getBoundingClientRect();
				// The bar is sticky on a phone. On a wide screen it can be below the window's edge.
				if (top < 0 || bottom > Math.min(bar.getBoundingClientRect().top, window.innerHeight)) area.scrollIntoView({ block: 'start' });
			});
		});
		return () => cancelAnimationFrame(frame);
	});

	function typing(target: EventTarget | null): boolean {
		if (!(target instanceof HTMLElement)) return false;
		return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
		if (typing(event.target)) return;
		if (event.key === 'ArrowRight' || event.key === 'PageDown') go(1);
		else if (event.key === 'ArrowLeft' || event.key === 'PageUp') go(-1);
		else return;
		event.preventDefault();
	}

	// Swipe: touch and pen only, so a mouse can still select text.
	let start: { x: number; y: number } | null = null;

	function onPointerDown(event: PointerEvent): void {
		if (event.pointerType === 'mouse' || !event.isPrimary) return;
		if (event.target instanceof Element && event.target.closest('button, a')) return;
		start = { x: event.clientX, y: event.clientY };
	}

	function onPointerUp(event: PointerEvent): void {
		if (!start) return;
		const dx = event.clientX - start.x;
		const dy = event.clientY - start.y;
		start = null;
		if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) go(dx < 0 ? 1 : -1);
	}
</script>

<svelte:window onkeydown={onKeydown} />

{#if step}
	<div class="cook-steps" lang={currentLanguage()}>
		<div class="step-area" bind:this={area} role="group" aria-label={t().recipe.stepByStep} onpointerdown={onPointerDown} onpointerup={onPointerUp} onpointercancel={() => (start = null)}>
			<div class="step-head" aria-live="polite" aria-atomic="true">
				<h2 class="step-title">{t().recipe.stepOf(step.number, steps.length)}</h2>
				{#if step.heading}<p class="step-group" lang={locale}>{step.heading}</p>{/if}
			</div>
			<div class="step-text" lang={locale}>{@html durationSpansToButtons(displayTemperatures(step.html, currentUnits(), locale), t().recipe.startTimerFor)}</div>

			{#if matched.length > 0}
				<div class="step-ingredients">
					<h3>{t().recipe.forThisStep}</h3>
					<ul>
						{#each matched as ing (ing.id)}
							<li lang={locale}>
								{#if ing.html !== null}
									{@html ing.html}
								{:else}
									{#if ing.amount}<strong>{ing.amount}</strong>{/if}
									{ing.rest}
								{/if}
							</li>
						{/each}
					</ul>
				</div>
			{/if}
		</div>

		<div class="step-bar" bind:this={bar}>
			<button type="button" class="btn" disabled={current === 0} onclick={() => go(-1)}>{t().recipe.previousStep}</button>
			<button type="button" class="btn" disabled={current >= steps.length - 1} onclick={() => go(1)}>{t().recipe.nextStep}</button>
		</div>
	</div>
{/if}

<style>
	.cook-steps {
		display: grid;
		gap: 1rem;
		margin-bottom: 1.5rem;
	}

	/* pan-y keeps vertical scrolling; the pointer handlers only read horizontal moves. */
	.step-area {
		touch-action: pan-y;
		scroll-margin-top: 0.75rem;
		min-height: 40vh;
		padding: 1.25rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
	}

	.step-title {
		margin: 0;
		font-size: 1rem;
		font-weight: 700;
		color: var(--accent);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.step-group {
		margin: 0.25rem 0 0;
		color: var(--text-muted);
		font-weight: 600;
	}

	.step-text {
		margin: 0.75rem 0 0;
		font-size: 1.6rem;
		line-height: 1.5;
	}

	.step-text :global(p) {
		margin: 0 0 0.75rem;
	}

	.step-text :global(p:last-child) {
		margin-bottom: 0;
	}

	.step-ingredients {
		margin-top: 1.5rem;
		padding-top: 1rem;
		border-top: 1px solid var(--border);
	}

	.step-ingredients h3 {
		margin: 0 0 0.5rem;
		font-size: 0.95rem;
		font-weight: 700;
		color: var(--text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.step-ingredients ul {
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: 1.15rem;
		line-height: 1.5;
	}

	.step-ingredients li {
		padding: 0.2rem 0;
	}

	/* An unscaled line keeps the author's `*200 g*`: bold, as in the ingredient list. */
	.step-ingredients li :global(em) {
		font-style: normal;
		font-weight: 700;
	}

	.step-bar {
		display: flex;
		gap: 0.75rem;
	}

	.step-bar .btn {
		flex: 1;
		justify-content: center;
		min-height: 3.5rem;
		font-size: 1.15rem;
	}

	@media (max-width: 34rem) {
		.step-bar {
			position: sticky;
			bottom: calc(var(--nav-space, 0px) + var(--tray-space, 0px));
			z-index: 20;
			margin: 0 calc(-1 * var(--gutter));
			padding: 0.5rem var(--gutter);
			background: var(--bg);
			border-top: 1px solid var(--border);
		}
	}
</style>
