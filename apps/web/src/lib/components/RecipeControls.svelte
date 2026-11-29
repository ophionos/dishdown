<script lang="ts">
	import type { RecipeView } from '#lib/recipe-types.ts';
	import { canStep, formatNumber, formatScaleLabel, SCALE_PRESETS, stepScale } from '#lib/client/scale.ts';
	import { t, currentLanguage } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';

	/** The bar above a recipe: the scaler, cook mode and its view, print. RecipeDetail keeps the state. */
	let {
		recipe,
		scale,
		scalable,
		servingsShown,
		cookMode,
		cookView,
		canStepView,
		wakeText,
		onscale,
		oncookmode,
		oncookview
	}: {
		recipe: RecipeView;
		/** The reader's scale, without the note's multiplier. */
		scale: number;
		/** True when an ingredient has a quantity: the scaler shows. */
		scalable: boolean;
		/** The servings at the current scale, or null when the note has none. */
		servingsShown: number | null;
		cookMode: boolean;
		cookView: 'all' | 'steps';
		/** True when the recipe has two steps or more, so "Step by step" can show. */
		canStepView: boolean;
		/** The screen wake lock's state in words, or empty. */
		wakeText: string;
		onscale: (next: number) => void;
		oncookmode: () => void;
		oncookview: (view: 'all' | 'steps') => void;
	} = $props();
</script>

<div class="controls" lang={currentLanguage()}>
	{#if scalable}
		<div class="scaler" role="group" aria-labelledby="scale-label">
			<span id="scale-label" class="scaler-label">{recipe.servings ? t().recipe.servings : t().recipe.scale}</span>
			<div class="stepper">
				<button
					type="button"
					class="icon-btn"
					disabled={!canStep(scale, -1, recipe.servings, recipe.multiplier)}
					onclick={() => onscale(stepScale(scale, -1, recipe.servings, recipe.multiplier))}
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
					onclick={() => onscale(stepScale(scale, 1, recipe.servings, recipe.multiplier))}
				>
					<Icon name="plus" /><span class="visually-hidden">{recipe.servings ? t().recipe.moreServings : t().recipe.larger}</span>
				</button>
			</div>
			<div class="presets">
				{#each SCALE_PRESETS as preset (preset)}
					<button type="button" class="btn preset" aria-pressed={scale === preset} onclick={() => onscale(preset)}>
						<span class="visually-hidden">{t().recipe.scalePreset}</span>{formatScaleLabel(preset, recipe.locale)}
					</button>
				{/each}
			</div>
		</div>
	{/if}
	<div class="cook">
		<button type="button" class="btn cook-btn" aria-pressed={cookMode} onclick={oncookmode}>
			<Icon name="chef" /> {t().recipe.cookMode}
		</button>
		{#if cookMode && canStepView}
			<div class="cook-view" role="group" aria-label={t().recipe.cookMode}>
				<button type="button" class="btn" aria-pressed={cookView === 'all'} onclick={() => oncookview('all')}>{t().recipe.allSteps}</button>
				<button type="button" class="btn" aria-pressed={cookView === 'steps'} onclick={() => oncookview('steps')}>{t().recipe.stepByStep}</button>
			</div>
		{/if}
		<span class="wake-status" role="status">{wakeText}</span>
		<!-- The print view is RecipeDetail's stylesheet; "Save as PDF" in the dialog gives a PDF. -->
		<button type="button" class="btn print-btn" onclick={() => window.print()}>
			<Icon name="printer" /> {t().recipe.print}
		</button>
	</div>
</div>

<style>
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

	.wake-status {
		color: var(--text-muted);
		font-size: 0.85rem;
	}

	.wake-status:empty {
		display: none;
	}

	@media print {
		.controls {
			display: none;
		}
	}
</style>
