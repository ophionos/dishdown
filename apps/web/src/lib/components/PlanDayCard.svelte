<script lang="ts">
	import type { Snippet } from 'svelte';
	import { formatPlanDate, formatTimeWindow, makeTimeWindow, type ClockFormat, type TimeWindow } from '@dishdown/core';
	import type { PlanDay, PlanEntryView, PlanMealType, PlanOp } from '#lib/plan-types.ts';
	import { slotKey } from '#lib/client/plan-view.ts';
	import { slotDropValue } from '#lib/client/plan-drag.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import { dayNutrition } from '#lib/plan-nutrition.ts';
	import { can } from '#lib/client/role.svelte.ts';
	import ClockInput from './ClockInput.svelte';
	import Icon from './Icon.svelte';

	/**
	 * One day of the plan page: a slot per meal type, with its time window
	 * editor. The page keeps which window editor is open (one at a time) and
	 * renders the meals and the add forms (`entryRow`, `addForm`).
	 */
	let {
		day,
		showNutrition,
		mealTypes,
		today,
		clockFormat,
		busy,
		copied,
		windowSlot,
		weekDates,
		run,
		onerror,
		onwindowslot,
		oncopy,
		onadd,
		entryRow,
		addForm
	}: {
		day: PlanDay;
		/** Show the day's nutrition total (the Nutrition feature is on). */
		showNutrition: boolean;
		mealTypes: PlanMealType[];
		today: string;
		clockFormat: ClockFormat;
		/** True while the page saves a change. */
		busy: boolean;
		/** The copied window, or null. */
		copied: TimeWindow | null;
		/** The slot whose window editor is open, or null. */
		windowSlot: string | null;
		/** Every date of the week shown ("Apply to week"). */
		weekDates: string[];
		/** Sends a plan change; true when the server applied it. */
		run: (op: PlanOp) => Promise<boolean>;
		onerror: (message: string) => void;
		/** Opens the window editor of a slot, or closes the open one (null). */
		onwindowslot: (key: string | null) => void;
		/** "Copy": the window the editor describes. */
		oncopy: (window: TimeWindow) => void;
		/** Opens the add form of a slot. */
		onadd: (date: string, mealTypeId: number) => void;
		entryRow: Snippet<[PlanEntryView, TimeWindow | null]>;
		addForm: Snippet<[string | null, number | null]>;
	} = $props();

	const nutrition = $derived(showNutrition ? dayNutrition(day) : null);
	const number = $derived(new Intl.NumberFormat(currentLanguage(), { maximumFractionDigits: 0 }));

	let windowStart = $state<number | null>(null);
	let windowEnd = $state<number | null>(null);
	let windowAway = $state(false);

	const typeIds = $derived(new Set(mealTypes.map((m) => m.id)));

	function windowOf(day: PlanDay, mealTypeId: number): TimeWindow | null {
		return day.windows.find((w) => w.mealTypeId === mealTypeId)?.window ?? null;
	}

	/** True when the day has no window of its own and shows the meal type's default (#64). */
	function isInherited(day: PlanDay, mealTypeId: number): boolean {
		return day.windows.find((w) => w.mealTypeId === mealTypeId)?.inherited === true;
	}

	function entriesOf(day: PlanDay, mealTypeId: number): PlanEntryView[] {
		return day.entries.filter((e) => e.mealTypeId === mealTypeId);
	}

	/** Entries without a meal type, or with one that no longer exists. */
	function otherEntries(day: PlanDay): PlanEntryView[] {
		return day.entries.filter((e) => e.mealTypeId === null || !typeIds.has(e.mealTypeId));
	}

	function openWindow(date: string, mealTypeId: number, current: TimeWindow | null): void {
		onwindowslot(slotKey(date, mealTypeId));
		windowAway = current?.kind === 'away';
		windowStart = current?.kind === 'home' ? current.start : null;
		windowEnd = current?.kind === 'home' ? current.end : null;
	}

	/** The window the form describes, or null (with the error shown) when it is not valid. */
	function formWindow(): TimeWindow | null {
		if (windowAway) return { kind: 'away' };
		const window = windowStart === null || windowEnd === null ? null : makeTimeWindow(windowStart, windowEnd);
		if (window === null) onerror(t().plan.windowInvalid);
		return window;
	}

	async function saveWindow(event: SubmitEvent, date: string, mealTypeId: number): Promise<void> {
		event.preventDefault();
		const window = formWindow();
		if (window === null) return;
		if (await run({ op: 'setWindow', date, mealTypeId, window })) onwindowslot(null);
	}

	async function applyWindowToWeek(mealTypeId: number): Promise<void> {
		const window = formWindow();
		if (window === null) return;
		if (await run({ op: 'setWindows', mealTypeId, dates: weekDates, window })) onwindowslot(null);
	}

	function copyWindow(): void {
		const window = formWindow();
		if (window === null) return;
		oncopy(window);
	}

	async function pasteWindow(date: string, mealTypeId: number): Promise<void> {
		if (copied !== null) await run({ op: 'setWindow', date, mealTypeId, window: copied });
	}

	async function clearWindow(date: string, mealTypeId: number): Promise<void> {
		if (await run({ op: 'setWindow', date, mealTypeId, window: null })) onwindowslot(null);
	}
</script>

<li class={['day', { today: day.date === today }]} aria-current={day.date === today ? 'date' : undefined}>
	<h2>
		{formatPlanDate(day.date, currentLanguage(), 'long')}
		{#if day.date === today}<span class="today-tag">{t().plan.today}</span>{/if}
	</h2>
	{#if nutrition}
		<p class="nutrition">
			{#if nutrition.counted === 0}
				{t().plan.nutritionNone(nutrition.missing)}
			{:else}
				{t().plan.nutritionLine(number.format(nutrition.calories), number.format(nutrition.protein), number.format(nutrition.fat), number.format(nutrition.carbs))}{nutrition.missing > 0
					? ' · ' + t().plan.nutritionIncomplete(nutrition.missing)
					: ''}
			{/if}
		</p>
	{/if}
	{#each mealTypes as mt (mt.id)}
		{const window = $derived(windowOf(day, mt.id))}
		{const key = $derived(slotKey(day.date, mt.id))}
		<section
			class={['slot', { away: window?.kind === 'away' }]}
			data-plan-drop={slotDropValue(day.date, mt.id)}
			aria-label={t().plan.slotLabel(mt.name, formatPlanDate(day.date, currentLanguage()))}
		>
			<div class="slot-head">
				<h3>{mt.name}</h3>
				{#if can.change}
				<button
					type="button"
					class={['window', { set: window !== null, inherited: isInherited(day, mt.id) }]}
					aria-expanded={windowSlot === key}
					title={isInherited(day, mt.id) ? t().plan.defaultTimeFor(mt.name) : t().plan.windowHint}
					onclick={() => (windowSlot === key ? onwindowslot(null) : openWindow(day.date, mt.id, window))}
				>
					{#if window?.kind === 'away'}{t().plan.notAtHome}{:else if window}{formatTimeWindow(window, clockFormat)}{:else}{t().plan.setTime}{/if}
				</button>
				{:else if window}
					<span class={['window set', { inherited: isInherited(day, mt.id) }]}>
						{#if window.kind === 'away'}{t().plan.notAtHome}{:else}{formatTimeWindow(window, clockFormat)}{/if}
					</span>
				{/if}
				{#if copied !== null && can.change}
					<button
						type="button"
						class="btn small paste-btn"
						disabled={busy}
						aria-label={t().plan.pasteWindowFor(mt.name, formatPlanDate(day.date, currentLanguage()))}
						onclick={() => pasteWindow(day.date, mt.id)}
					>
						{t().plan.pasteWindow}
					</button>
				{/if}
				{#if can.change}
				<button
					type="button"
					class={['icon-btn add-btn', { 'after-paste': copied !== null }]}
					aria-label={t().plan.addMealFor(mt.name, formatPlanDate(day.date, currentLanguage()))}
					title={t().plan.addMeal}
					onclick={() => onadd(day.date, mt.id)}
				>
					<Icon name="plus" />
				</button>
				{/if}
			</div>
			{#if windowSlot === key}
				<form class="window-form" onsubmit={(event) => saveWindow(event, day.date, mt.id)}>
					<label class="check">
						<input type="checkbox" bind:checked={windowAway} />
						{t().plan.notAtHome}
					</label>
					{#if !windowAway}
						<div class="clock-field">{t().plan.from} <ClockInput bind:value={windowStart} format={clockFormat} label={t().plan.from} /></div>
						<div class="clock-field">{t().plan.to} <ClockInput bind:value={windowEnd} format={clockFormat} label={t().plan.to} /></div>
					{/if}
					<button type="submit" class="btn small primary" disabled={busy}>{t().plan.save}</button>
					<button type="button" class="btn small" disabled={busy} onclick={() => applyWindowToWeek(mt.id)}>
						{t().plan.applyWeek}
					</button>
					<button type="button" class="btn small" disabled={busy} onclick={copyWindow}>{t().plan.copyWindow}</button>
					{#if window && !isInherited(day, mt.id)}
						<button type="button" class="btn small" disabled={busy} onclick={() => clearWindow(day.date, mt.id)}>
							{t().plan.clear}
						</button>
					{/if}
				</form>
			{/if}
			{#if entriesOf(day, mt.id).length > 0}
				<ul class="entries">
					{#each entriesOf(day, mt.id) as e (e.id)}
						{@render entryRow(e, window)}
					{/each}
				</ul>
			{/if}
			{@render addForm(day.date, mt.id)}
		</section>
	{/each}
	{#if otherEntries(day).length > 0}
		<!-- Not a drop target (#134): "Other" is no meal type. -->
		<section class="slot" aria-label={t().plan.otherMeals(formatPlanDate(day.date, currentLanguage()))}>
			<div class="slot-head"><h3>{t().plan.other}</h3></div>
			<ul class="entries">
				{#each otherEntries(day) as e (e.id)}
					{@render entryRow(e, null)}
				{/each}
			</ul>
		</section>
	{/if}
</li>

<style>
	.day {
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
	}

	/* No overflow: hidden here: it would clip the recipe suggestions (#67). The
	   children that paint a background round their own corners instead. */
	.day > :first-child {
		border-radius: calc(var(--radius-l) - 1px) calc(var(--radius-l) - 1px) 0 0;
	}

	.day > :last-child {
		border-bottom-left-radius: calc(var(--radius-l) - 1px);
		border-bottom-right-radius: calc(var(--radius-l) - 1px);
	}

	.day.today {
		border-color: var(--accent);
		box-shadow: 0 0 0 1px var(--accent);
	}

	.day h2 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
		padding: 0.6rem 1rem;
		font-size: 1rem;
		background: var(--surface-2);
	}

	.nutrition {
		margin: 0;
		padding: 0 1rem 0.6rem;
		font-size: 0.85rem;
		color: var(--text-muted);
		background: var(--surface-2);
	}

	.day h2::first-letter {
		text-transform: uppercase;
	}

	.today-tag {
		padding: 0.05rem 0.5rem;
		border-radius: 999px;
		font-size: 0.75rem;
		background: var(--accent-soft);
		color: var(--accent);
	}

	.slot {
		padding: 0.5rem 1rem 0.6rem;
		border-top: 1px solid var(--border);
	}

	.slot.away {
		background: repeating-linear-gradient(-45deg, transparent 0 10px, var(--surface-2) 10px 12px);
	}

	.slot-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.slot-head h3 {
		margin: 0;
		font-size: 0.78rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-muted);
	}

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

	/* The meal type's default (#64): set, but lighter than a day's own time. */
	.window.set.inherited {
		border-style: dotted;
		color: var(--text-muted);
	}

	.paste-btn {
		margin-left: auto;
	}

	.add-btn {
		margin-left: auto;
		width: var(--control-h-s);
		height: var(--control-h-s);
	}

	.window-form {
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

	label {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.9rem;
	}

	.entries {
		list-style: none;
		margin: 0.35rem 0 0;
		padding: 0;
	}

	.add-btn.after-paste {
		margin-left: 0;
	}
</style>
