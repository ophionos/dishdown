<script lang="ts">
	import { fitTimeWindow, formatPlanDate, mealPortions, type TimeWindow } from '@dishdown/core';
	import type { PlanEntryView, PlanMealType, PlanOp } from '#lib/plan-types.ts';
	import { formatNumber, formatScaleLabel } from '#lib/client/scale.ts';
	import { entryTitle, formatMealMinutes, recipeHref } from '#lib/client/plan-view.ts';
	import type { PlanDragAttach } from '#lib/client/plan-drag-dom.ts';
	import { can } from '#lib/client/role.svelte.ts';
	import { isScaleInRange, MAX_SCALE, MIN_SCALE } from '#lib/scale-range.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';

	/** One meal of the plan page, with its editor. The page keeps which editor is open. */
	let {
		entry: e,
		window,
		locale,
		mealTypes,
		busy,
		queued = false,
		editing,
		onedit,
		run,
		onerror,
		drag
	}: {
		entry: PlanEntryView;
		/** The time window of the slot, or null (queue, other meals). */
		window: TimeWindow | null;
		/** The recipes' language. */
		locale: string;
		mealTypes: PlanMealType[];
		/** True while the page saves a change. */
		busy: boolean;
		/** True when a change of this meal waits in the device's queue (#136). */
		queued?: boolean;
		/** True when this entry's editor is open. */
		editing: boolean;
		/** Opens the editor of an entry, or closes the open one (null). */
		onedit: (id: number | null) => void;
		/** Sends a plan change; true when the server applied it. */
		run: (op: PlanOp) => Promise<boolean>;
		onerror: (message: string) => void;
		/** Drag and drop of the row (#134); the editor's move form stays. */
		drag: PlanDragAttach;
	} = $props();

	let editScale = $state(1);
	let editRedom = $state(false);
	let editPortions = $state(2);
	let moveDate = $state('');
	let moveType = $state('');

	const href = $derived(recipeHref(e));
	const fit = $derived(e.leftoversOf === null ? fitTimeWindow(e.recipe?.totalTime ?? null, window) : 'unknown');

	function loadEditor(): void {
		editScale = e.scale;
		editRedom = e.redomPortions !== null;
		editPortions = e.redomPortions ?? e.recipe?.servings ?? 2;
		moveDate = e.date ?? '';
		moveType = String(e.mealTypeId ?? mealTypes[0]?.id ?? '');
	}

	// The row mounts with its editor open when the entry moved to another place
	// (a change from another device): the editor starts from the entry.
	// svelte-ignore state_referenced_locally
	if (editing) loadEditor();

	function openEdit(): void {
		if (editing) {
			onedit(null);
			return;
		}
		loadEditor();
		onedit(e.id);
	}

	async function saveScale(): Promise<void> {
		if (!isScaleInRange(editScale)) {
			onerror(t().plan.scaleRange(MIN_SCALE, MAX_SCALE));
			return;
		}
		if (editScale !== e.scale) await run({ op: 'setScale', id: e.id, scale: editScale });
	}

	async function saveRedom(): Promise<void> {
		if (editRedom && !(editPortions > 0 && editPortions <= 100)) {
			onerror(t().plan.extraPortionsRange);
			return;
		}
		await run({ op: 'setRedom', id: e.id, portions: editRedom ? editPortions : null });
	}

	async function move(toQueue: boolean): Promise<void> {
		const mealTypeId = moveType === '' ? null : Number(moveType);
		if (!toQueue && moveDate === '') {
			onerror(t().plan.chooseDate);
			return;
		}
		if (await run({ op: 'moveEntry', id: e.id, date: toQueue ? null : moveDate, mealTypeId })) onedit(null);
	}

	async function remove(): Promise<void> {
		if (await run({ op: 'removeEntry', id: e.id })) onedit(null);
	}

	// A derived, not `can.change` in the template: that reads `page.data`, so each load remade
	// the attachment, and its cleanup ended the drag (#239).
	const canDrag = $derived(can.change);
</script>

<!-- Getters and canDrag, so a new entry object, busy value or page load does not remake the attachment mid-drag. -->
<li class={['entry', { leftovers: e.leftoversOf !== null }]} {@attach canDrag ? drag(() => e, () => busy) : undefined}>
	<div class="entry-main">
		<span class="entry-title" lang={locale}>
			{#if href}<a {href}>{entryTitle(e)}</a>{:else}{entryTitle(e)}{/if}
		</span>
		{#if e.recipe && e.recipe.slug === null}
			<span class="muted">{t().plan.missingNote}</span>
		{/if}
		<span class="tags">
			{#if e.leftoversOf}
				<span class="tag leftovers-tag"
					>{e.leftoversOf.date
						? t().plan.leftoversFrom(formatPlanDate(e.leftoversOf.date, currentLanguage()))
						: t().plan.leftovers}</span
				>
			{/if}
			{#if e.leftoversOf === null && e.scale !== 1}
				<span class="tag">{formatScaleLabel(e.scale, currentLanguage())}</span>
			{/if}
			{#if e.redomPortions !== null}
				<span class="tag redom" title={t().plan.redomHint}>Redom +{e.redomPortions}</span>
			{/if}
			{#if queued}<span class="tag queued">{t().list.waitingToSend}</span>{/if}
			{#if e.onList}<span class="tag on-list">{t().plan.onList}</span>{/if}
			{#if e.leftoversOf === null && e.recipe?.totalTime}
				<span class={['tag time', { 'too-long': fit === 'too-long' }]}>
					<Icon name="clock" />
					{formatMealMinutes(e.recipe.totalTime)}
				</span>
			{/if}
		</span>
		{#if can.change}
		<button
			type="button"
			class="icon-btn quick-remove"
			aria-label={e.redomPortions !== null ? t().plan.removeEntryAndLeftovers(entryTitle(e)) : t().plan.removeEntry(entryTitle(e))}
			title={t().plan.removeFromPlan}
			disabled={busy}
			onclick={remove}
		>
			<Icon name="trash" />
		</button>
		<button
			type="button"
			class={['icon-btn edit', { open: editing }]}
			aria-expanded={editing}
			aria-label={editing ? t().plan.closeEditor(entryTitle(e)) : t().plan.changeEntry(entryTitle(e))}
			title={editing ? t().plan.closeEditorShort : t().plan.change}
			onclick={openEdit}
		>
			{#if editing}<span class="arrow up"><Icon name="back" /></span>{:else}<Icon name="pencil" />{/if}
		</button>
		{/if}
	</div>
	{#if fit === 'too-long' && window?.kind === 'home'}
		<p class="warn">
			{t().plan.tooLong(formatMealMinutes(e.recipe!.totalTime!), formatMealMinutes(window.end - window.start))}
		</p>
	{:else if fit === 'away'}
		<p class="warn">{t().plan.nobodyHome}</p>
	{/if}

	{#if editing && can.change}
		<div class="editor" data-plan-editor>
			{#if e.recipe && e.leftoversOf === null}
				<div class="field-row">
					<label>
						{t().plan.scale}
						<input type="number" min={MIN_SCALE} max={MAX_SCALE} step="0.05" bind:value={editScale} />
					</label>
					<button type="button" class="btn small" disabled={busy} onclick={saveScale}>{t().plan.setScale}</button>
					{#if e.recipe.servings}
						{const base = $derived(e.recipe.servings * e.recipe.multiplier)}
						<span class="hint">
							<Icon name="users" />
							{isScaleInRange(editScale) && editScale !== 1
								? t().plan.servesScaled(formatNumber(base, currentLanguage()), formatNumber(base * editScale, currentLanguage()))
								: t().plan.serves(formatNumber(base, currentLanguage()))}
						</span>
					{/if}
				</div>
			{/if}
			{#if e.leftoversOf === null}
				<div class="field-row">
					<label class="check">
						<input type="checkbox" bind:checked={editRedom} />
						{t().plan.redomCheck}
					</label>
					{#if editRedom}
						<label>
							{t().plan.extraPortions}
							<input type="number" min="1" max="100" step="1" bind:value={editPortions} />
						</label>
					{/if}
					<button type="button" class="btn small" disabled={busy} onclick={saveRedom}>{t().plan.save}</button>
				</div>
				{#if e.recipe && editRedom && isScaleInRange(editScale) && editPortions > 0 && editPortions <= 100}
					{const split = $derived(mealPortions(e.recipe.servings, e.recipe.multiplier, editScale, editPortions))}
					<p class="hint">
						{#if split}
							{t().plan.redomSplit(
								formatNumber(split.eaten, currentLanguage()),
								formatNumber(split.extra, currentLanguage()),
								formatNumber(split.total, currentLanguage())
							)}
						{:else}
							{t().plan.redomNoServings}
						{/if}
					</p>
				{/if}
				<p class="hint">{t().plan.redomHelp}</p>
			{/if}
			<div class="field-row">
				<label>
					{t().plan.date}
					<input type="date" bind:value={moveDate} />
				</label>
				<label>
					{t().plan.meal}
					<select bind:value={moveType}>
						{#each mealTypes as mt (mt.id)}
							<option value={String(mt.id)}>{mt.name}</option>
						{/each}
					</select>
				</label>
				<button type="button" class="btn small" disabled={busy} onclick={() => move(false)}>{t().plan.move}</button>
				{#if e.date !== null}
					<button type="button" class="btn small" disabled={busy} onclick={() => move(true)}>{t().plan.toQueue}</button>
				{/if}
			</div>
			<div class="field-row remove-row">
				<button type="button" class="btn small danger" disabled={busy} onclick={remove}>
					<Icon name="trash" />
					{t().plan.removeFromPlan}{#if e.redomPortions !== null}&nbsp;{t().plan.andLeftovers}{/if}
				</button>
			</div>
		</div>
	{/if}
</li>

<style>
	.field-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.75rem;
		margin: 0.5rem 0 0;
	}

	input[type='date'],
	input[type='number'],
	select {
		min-height: var(--control-h-s);
		padding-top: 0.3rem;
		padding-bottom: 0.3rem;
	}

	input[type='number'] {
		width: 5.5rem;
	}

	label {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.9rem;
	}

	.entry {
		padding: 0.35rem 0;
	}

	/* The row before is another PlanEntry: global, because it is another instance. */
	:global(.entry) + .entry {
		border-top: 1px dashed var(--border);
	}

	.entry-main {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.5rem;
	}

	.entry-title {
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.leftovers .entry-title {
		font-weight: 500;
		font-style: italic;
	}

	.tags {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}

	.tag {
		display: inline-flex;
		align-items: center;
		gap: 0.2rem;
		padding: 0.02rem 0.45rem;
		border-radius: 999px;
		font-size: 0.75rem;
		font-weight: 600;
		background: var(--surface-2);
		color: var(--text-muted);
		white-space: nowrap;
	}

	.tag.redom,
	.tag.leftovers-tag {
		background: var(--accent-soft);
		color: var(--accent);
	}

	.tag.on-list {
		background: var(--herb-soft);
		color: var(--herb);
	}

	/* Text, not only colour, so it also reads in eInk. */
	.tag.queued {
		background: var(--warn-soft);
		color: var(--warn);
	}

	.tag.too-long {
		background: var(--warn-soft);
		color: var(--warn);
	}

	.quick-remove,
	.edit {
		width: var(--control-h-s);
		height: var(--control-h-s);
	}

	/* The row's two buttons sit together on the right. */
	.quick-remove {
		margin-left: auto;
		color: var(--text-muted);
	}

	.quick-remove:hover {
		color: var(--done);
		background: var(--done-soft);
	}

	/* Open: the pressed style, as .btn[aria-pressed='true']. */
	.edit.open,
	.edit.open:hover {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--on-accent);
	}

	.warn {
		margin: 0.25rem 0 0;
		font-size: 0.85rem;
		color: var(--warn);
	}

	.editor {
		margin: 0.4rem 0 0.2rem;
		padding: 0.25rem 0.75rem 0.6rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}

	.muted {
		margin: 0.35rem 0 0;
		color: var(--text-muted);
		font-size: 0.9rem;
	}

	.arrow {
		display: inline-flex;
	}

	.arrow.up {
		transform: rotate(90deg);
	}

	/* The delete action of the editor: its own row, on the right. */
	.remove-row {
		justify-content: flex-end;
		margin-top: 0.6rem;
		padding-top: 0.5rem;
		border-top: 1px solid var(--border);
	}

	.btn.danger {
		color: var(--done);
		border-color: var(--done);
	}

	.btn.danger:hover {
		background: var(--done-soft);
	}

	.hint {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		margin: 0.2rem 0 0;
		font-size: 0.85rem;
		color: var(--text-muted);
	}

	.hint :global(svg) {
		width: 1rem;
		height: 1rem;
	}
</style>
