<script lang="ts">
	import { formatTimeWindow, makeTimeWindow, type ClockFormat, type TimeWindow } from '@dishdown/core';
	import type { PlanMealType, PlanOp } from '#lib/plan-types.ts';
	import { t } from '#lib/i18n/use.svelte.ts';
	import ClockInput from './ClockInput.svelte';
	import Icon from './Icon.svelte';

	/** The meal types panel of the plan page: names, order, leftovers and default times. */
	let {
		mealTypes,
		clockFormat,
		busy,
		run,
		onerror,
		onadd
	}: {
		mealTypes: PlanMealType[];
		clockFormat: ClockFormat;
		/** True while the page saves a change. */
		busy: boolean;
		/** Sends a plan change; true when the server applied it. */
		run: (op: PlanOp) => Promise<boolean>;
		onerror: (message: string) => void;
		/** Adds a meal type; true when the server applied it. */
		onadd: (name: string) => Promise<boolean>;
	} = $props();

	let newTypeName = $state('');

	// The default window editor of one meal type (#64).
	let defaultType = $state<number | null>(null);
	let defaultStart = $state<number | null>(null);
	let defaultEnd = $state<number | null>(null);

	function openDefault(id: number, current: TimeWindow | null): void {
		defaultType = id;
		defaultStart = current?.kind === 'home' ? current.start : null;
		defaultEnd = current?.kind === 'home' ? current.end : null;
	}

	async function saveDefault(event: SubmitEvent, id: number): Promise<void> {
		event.preventDefault();
		const window = defaultStart === null || defaultEnd === null ? null : makeTimeWindow(defaultStart, defaultEnd);
		if (window === null) {
			onerror(t().plan.windowInvalid);
			return;
		}
		if (await run({ op: 'setMealTypeWindow', id, window })) defaultType = null;
	}

	async function removeDefault(id: number): Promise<void> {
		if (await run({ op: 'setMealTypeWindow', id, window: null })) defaultType = null;
	}

	async function addMealType(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const name = newTypeName.trim();
		if (!name) return;
		if (await onadd(name)) newTypeName = '';
	}

	async function renameMealType(id: number, input: HTMLInputElement): Promise<void> {
		const name = input.value.trim();
		const current = mealTypes.find((m) => m.id === id)?.name;
		if (!name || name === current) {
			input.value = current ?? '';
			return;
		}
		await run({ op: 'renameMealType', id, name });
	}
</script>

<details class="panel types">
	<summary><h2>{t().plan.mealTypes}</h2></summary>
	<ul class="type-list">
		{#each mealTypes as mt, i (mt.id)}
			<li>
				<label class="visually-hidden" for={`type-${mt.id}`}>{t().plan.name}</label>
				<input
					id={`type-${mt.id}`}
					type="text"
					value={mt.name}
					maxlength="60"
					onchange={(event) => renameMealType(mt.id, event.currentTarget)}
				/>
				<button
					type="button"
					class="icon-btn"
					aria-label={t().plan.moveTypeUp(mt.name)}
					disabled={i === 0 || busy}
					onclick={() => run({ op: 'moveMealType', id: mt.id, offset: -1 })}
				>
					<span class="arrow up"><Icon name="back" /></span>
				</button>
				<button
					type="button"
					class="icon-btn"
					aria-label={t().plan.moveTypeDown(mt.name)}
					disabled={i === mealTypes.length - 1 || busy}
					onclick={() => run({ op: 'moveMealType', id: mt.id, offset: 1 })}
				>
					<span class="arrow down"><Icon name="back" /></span>
				</button>
				<label class="check">
					<input
						type="checkbox"
						checked={mt.takesLeftovers}
						disabled={busy}
						onchange={(event) => run({ op: 'setTakesLeftovers', id: mt.id, takesLeftovers: event.currentTarget.checked })}
					/>
					{t().plan.takesLeftovers}
				</label>
				<button
					type="button"
					class="window"
					class:set={mt.defaultWindow !== null}
					aria-expanded={defaultType === mt.id}
					aria-label={`${t().plan.defaultTimeFor(mt.name)}: ${mt.defaultWindow ? formatTimeWindow(mt.defaultWindow, clockFormat) : '–'}`}
					onclick={() => (defaultType === mt.id ? (defaultType = null) : openDefault(mt.id, mt.defaultWindow))}
				>
					{t().plan.defaultTime}{#if mt.defaultWindow}: {formatTimeWindow(mt.defaultWindow, clockFormat)}{/if}
				</button>
				<button
					type="button"
					class="icon-btn remove"
					aria-label={t().plan.removeType(mt.name)}
					title={t().common.remove}
					disabled={busy}
					onclick={() => run({ op: 'removeMealType', id: mt.id })}
				>
					<Icon name="trash" />
				</button>
				{#if defaultType === mt.id}
					<form class="window-form default-form" onsubmit={(event) => saveDefault(event, mt.id)}>
						<div class="clock-field">{t().plan.from} <ClockInput bind:value={defaultStart} format={clockFormat} label={t().plan.from} /></div>
						<div class="clock-field">{t().plan.to} <ClockInput bind:value={defaultEnd} format={clockFormat} label={t().plan.to} /></div>
						<button type="submit" class="btn small primary" disabled={busy}>{t().plan.save}</button>
						{#if mt.defaultWindow}
							<button type="button" class="btn small" disabled={busy} onclick={() => removeDefault(mt.id)}>
								{t().plan.removeDefaultTime}
							</button>
						{/if}
					</form>
				{/if}
			</li>
		{/each}
	</ul>
	<p class="muted">{t().plan.defaultTimeHelp}</p>
	<p class="muted">{t().plan.leftoversTypeHelp}</p>
	<form class="field-row" onsubmit={addMealType}>
		<label class="visually-hidden" for="new-type">{t().plan.newMealType}</label>
		<input id="new-type" type="text" placeholder={t().plan.newMealType} maxlength="60" bind:value={newTypeName} />
		<button type="submit" class="btn small" disabled={busy || newTypeName.trim() === ''}>
			<Icon name="plus" /> {t().plan.add}
		</button>
	</form>
</details>

<style>
	.window {
		padding: 0.1rem 0.55rem;
		border: 1px dashed var(--border-strong);
		border-radius: 999px;
		background: none;
		color: var(--text-muted);
		font-size: 0.8rem;
		font-variant-numeric: tabular-nums;
		cursor: pointer;
	}

	.window.set {
		border-style: solid;
		color: var(--text);
	}

	.default-form {
		flex-basis: 100%;
	}

	.window-form,
	.field-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.75rem;
		margin: 0.5rem 0 0;
	}

	.clock-field {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
	}

	input[type='text'] {
		min-height: var(--control-h-s);
		padding-top: 0.3rem;
		padding-bottom: 0.3rem;
	}

	label {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.9rem;
	}

	.panel {
		margin-top: 1.5rem;
		padding: 0.9rem 1rem 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
	}

	.panel h2 {
		margin: 0;
		font-size: 1.05rem;
	}

	.muted {
		margin: 0.35rem 0 0;
		color: var(--text-muted);
		font-size: 0.9rem;
	}

	.types summary {
		cursor: pointer;
	}

	.types summary h2 {
		display: inline;
	}

	.type-list {
		list-style: none;
		margin: 0.75rem 0 0;
		padding: 0;
		display: grid;
		gap: 0.4rem;
	}

	.type-list li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
	}

	.type-list input[type='text'] {
		flex: 1;
		min-width: 8rem;
	}

	.type-list .icon-btn {
		width: var(--control-h-s);
		height: var(--control-h-s);
	}

	.arrow {
		display: inline-flex;
	}

	.arrow.up {
		transform: rotate(90deg);
	}

	.arrow.down {
		transform: rotate(-90deg);
	}

	.remove:hover {
		color: var(--done);
		background: var(--done-soft);
	}
</style>
