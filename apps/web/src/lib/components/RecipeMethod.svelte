<script lang="ts">
	import type { RecipeView } from '#lib/recipe-types.ts';
	import { displayTemperatures } from '@dishdown/core';
	import { currentUnits } from '#lib/client/units.svelte.ts';
	import { durationSpansToButtons } from '#lib/client/duration-buttons.ts';
	import { stepNumberStart } from '#lib/client/step-numbers.ts';
	import { t, currentLanguage } from '#lib/i18n/use.svelte.ts';

	/**
	 * The method of a recipe page and the note's other sections. Durations are
	 * buttons; RecipeDetail's listener starts the timers and styles the buttons.
	 */
	let { recipe, hasMethod }: { recipe: RecipeView; hasMethod: boolean } = $props();

	// Temperatures follow the device's units (#130); durations become buttons.
	function shown(html: string): string {
		return durationSpansToButtons(displayTemperatures(html, currentUnits(), recipe.locale), t().recipe.startTimerFor);
	}

	const methodHtml = $derived(shown(recipe.methodHtml));
</script>

{#if hasMethod}
	<section id="method" class="method" aria-labelledby="method-title">
		<h2 id="method-title" lang={currentLanguage()}>{t().recipe.method}</h2>
		{#if recipe.methodHtml}
			<div class="prose method-prose">{@html methodHtml}</div>
		{/if}
		{#each recipe.instructionGroups as group, gi (gi)}
			{#if group.heading}<h3>{group.heading}</h3>{/if}
			{#if group.steps.length > 0}
				<ol class="steps" start={stepNumberStart(recipe.instructionGroups, gi)}>
					{#each group.steps as step, si (si)}
						<li class="prose">{@html shown(step.html)}</li>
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
		<div class="prose">{@html shown(section.html)}</div>
	</section>
{/each}

<style>
	section {
		scroll-margin-top: 4rem;
	}

	@media (min-width: 48rem) {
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

	/* Prose from the server ({@html}). RecipeHero has the same rules for the intro. */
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

	/* Cook mode (on RecipeDetail's article): larger text for reading at a distance. */
	:global(.cook-mode) .method,
	:global(.cook-mode) .extra {
		font-size: 1.3rem;
		line-height: 1.65;
	}

	:global(.cook-mode) .steps li {
		padding-left: 3.25rem;
		padding-bottom: 1.5rem;
	}

	:global(.cook-mode) .steps li::before {
		width: 2.3rem;
		height: 2.3rem;
		font-size: 1.05rem;
	}

	/* Print (#39): cook mode does not change the print. */
	@media print {
		:global(.cook-mode) .method,
		:global(.cook-mode) .extra {
			font-size: inherit;
			line-height: inherit;
		}

		:global(.cook-mode) .steps li {
			padding: 0 0 1.1rem 2.75rem;
		}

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
	}
</style>
