<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { invalidate } from '$app/navigation';
	import {
		addDays,
		fitTimeWindow,
		formatPlanDate,
		formatTimeWindow,
		makeTimeWindow,
		mealPortions,
		todayPlanDate,
		type TimeWindow
	} from '@dishdown/core';
	import type { PlanAnswer, PlanData, PlanDay, PlanEntryView, PlanOp, PlanSkippedMeal } from '#lib/plan-types.ts';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { formatNumber, formatScaleLabel } from '#lib/client/scale.ts';
	import { newestOf } from '#lib/client/newest.ts';
	import { retryKey, type RetryKey } from '#lib/client/retry-key.ts';
	import { isScaleInRange, MAX_SCALE, MIN_SCALE } from '#lib/scale-range.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import Icon from '#lib/components/Icon.svelte';
	import SuggestPanel from '#lib/components/SuggestPanel.svelte';
	import RecipeCombobox from '#lib/components/RecipeCombobox.svelte';
	import { findByTitle } from '#lib/client/recipe-match.ts';
	import ClockInput from '#lib/components/ClockInput.svelte';
	import { page } from '$app/state';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// The load data, or the week the last POST answered with while that is newer
	// and the same week: a load started by an SSE event can finish after the
	// POST (newestOf).
	let posted = $state<PlanData | null>(null);
	const plan = $derived(newestOf(data.plan, posted, (a, b) => a.from === b.from));
	// The server's date for the first render (the HTML must match it), then the
	// device's after mount: the two can differ, and a page from the worker cache
	// carries the date it was saved on.
	// svelte-ignore state_referenced_locally
	let today = $state<string>(data.today);
	let errorMessage = $state('');
	let notice = $state('');
	let live = $state<'connecting' | 'live' | 'offline'>('connecting');

	// Open editors. One of each at a time; the key names the slot or the entry.
	let windowSlot = $state<string | null>(null);
	let windowStart = $state<number | null>(null);
	let windowEnd = $state<number | null>(null);
	const clockFormat = $derived(page.data.clockFormat);
	let windowAway = $state(false);
	// A copied window (client state only; it survives a change of week).
	let copied = $state<TimeWindow | null>(null);

	let addSlot = $state<string | null>(null);
	let addText = $state('');
	// The add form whose suggestions are open (the same key as addSlot).
	let suggestSlot = $state<string | null>(null);

	let editId = $state<number | null>(null);
	let editScale = $state(1);
	let editRedom = $state(false);
	let editPortions = $state(2);
	let moveDate = $state('');
	let moveType = $state('');

	let newTypeName = $state('');

	const typeIds = $derived(new Set(plan.mealTypes.map((m) => m.id)));
	// Dates and numbers shown are in the UI language; `plan.locale` is the
	// recipes' language (it marks recipe text with `lang`).
	const weekLabel = $derived(
		`${formatPlanDate(plan.from, currentLanguage())} – ${formatPlanDate(plan.to, currentLanguage())}`
	);
	const isThisWeek = $derived(today >= plan.from && today <= plan.to);

	// In this week, the days before today fold away, so the page starts at today.
	const pastDays = $derived(isThisWeek ? plan.days.filter((d) => d.date < today) : []);
	const comingDays = $derived(isThisWeek ? plan.days.filter((d) => d.date >= today) : plan.days);
	const pastMealCount = $derived(pastDays.reduce((n, d) => n + d.entries.length, 0));

	// "Add days to list": defaults to the rest of the week shown (from today in
	// this week). A derived string notifies only when it changes, so a plan
	// change keeps a range the reader typed, and another week resets it.
	const weekFrom = $derived(isThisWeek ? today : plan.from);
	const weekTo = $derived(plan.to);
	let listFrom = $derived(weekFrom);
	let listTo = $derived(weekTo);

	let requestSeq = 0;
	// Runs in flight: busy while any is, so a finished run does not clear the
	// flag of another that is still waiting.
	let inFlight = $state(0);
	const busy = $derived(inFlight > 0);
	// The meals the last "Add to list" skipped (see addDaysToList).
	let lastSkipped: PlanSkippedMeal[] = [];

	// One request id per add action, kept for its retries (#lib/request-id.ts).
	const addKey = retryKey();

	/** `key`: the retry key of an add; settled once the server answered. */
	async function run(op: PlanOp, key?: RetryKey): Promise<boolean> {
		errorMessage = '';
		notice = '';
		inFlight++;
		const seq = ++requestSeq;
		try {
			const { skipped, ...next } = await postOp<PlanAnswer>(`/api/plan?week=${plan.from}`, op);
			key?.settle();
			lastSkipped = skipped ?? [];
			if (seq === requestSeq) posted = next;
			return true;
		} catch (e) {
			if (e instanceof ListRequestError && e.status === 0) {
				// No answer: the server may have applied it. A retry keeps the id.
				errorMessage = t().plan.offlineAction;
				return false;
			}
			key?.settle();
			errorMessage = errorText(currentLanguage(), e);
			await invalidate('dishdown:plan');
			return false;
		} finally {
			inFlight--;
		}
	}

	function slotKey(date: string | null, mealTypeId: number | null): string {
		return `${date ?? 'queue'}:${mealTypeId ?? 'none'}`;
	}

	function windowOf(day: PlanDay, mealTypeId: number): TimeWindow | null {
		return day.windows.find((w) => w.mealTypeId === mealTypeId)?.window ?? null;
	}

	/** True when the day has no window of its own and shows the meal type's default (#64). */
	function isInherited(day: PlanDay, mealTypeId: number): boolean {
		return day.windows.find((w) => w.mealTypeId === mealTypeId)?.inherited === true;
	}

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
			errorMessage = t().plan.windowInvalid;
			return;
		}
		if (await run({ op: 'setMealTypeWindow', id, window })) defaultType = null;
	}

	async function removeDefault(id: number): Promise<void> {
		if (await run({ op: 'setMealTypeWindow', id, window: null })) defaultType = null;
	}

	function entriesOf(day: PlanDay, mealTypeId: number): PlanEntryView[] {
		return day.entries.filter((e) => e.mealTypeId === mealTypeId);
	}

	/** Entries without a meal type, or with one that no longer exists. */
	function otherEntries(day: PlanDay): PlanEntryView[] {
		return day.entries.filter((e) => e.mealTypeId === null || !typeIds.has(e.mealTypeId));
	}

	function typeName(id: number | null): string {
		return plan.mealTypes.find((m) => m.id === id)?.name ?? t().plan.other;
	}

	/** "45 min", "1h30". */
	function formatMinutes(minutes: number): string {
		if (minutes < 60) return `${minutes} min`;
		const m = minutes % 60;
		return m === 0 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 60)}h${String(m).padStart(2, '0')}`;
	}

	function entryTitle(e: PlanEntryView): string {
		return e.recipe?.title ?? e.label ?? '';
	}

	function recipeHref(e: PlanEntryView): string | null {
		if (!e.recipe?.slug) return null;
		const base = `/recipes/${encodeURIComponent(e.recipe.slug)}`;
		return e.leftoversOf === null && e.scale !== 1 ? `${base}?scale=${e.scale}` : base;
	}

	// --- Windows ---

	function openWindow(date: string, mealTypeId: number, current: TimeWindow | null): void {
		windowSlot = slotKey(date, mealTypeId);
		windowAway = current?.kind === 'away';
		windowStart = current?.kind === 'home' ? current.start : null;
		windowEnd = current?.kind === 'home' ? current.end : null;
	}

	/** The window the form describes, or null (with the error shown) when it is not valid. */
	function formWindow(): TimeWindow | null {
		if (windowAway) return { kind: 'away' };
		const window = windowStart === null || windowEnd === null ? null : makeTimeWindow(windowStart, windowEnd);
		if (window === null) errorMessage = t().plan.windowInvalid;
		return window;
	}

	async function saveWindow(event: SubmitEvent, date: string, mealTypeId: number): Promise<void> {
		event.preventDefault();
		const window = formWindow();
		if (window === null) return;
		if (await run({ op: 'setWindow', date, mealTypeId, window })) windowSlot = null;
	}

	async function applyWindowToWeek(mealTypeId: number): Promise<void> {
		const window = formWindow();
		if (window === null) return;
		const dates = plan.days.map((d) => d.date);
		if (await run({ op: 'setWindows', mealTypeId, dates, window })) windowSlot = null;
	}

	function copyWindow(): void {
		const window = formWindow();
		if (window === null) return;
		errorMessage = '';
		copied = window;
		windowSlot = null;
	}

	async function pasteWindow(date: string, mealTypeId: number): Promise<void> {
		if (copied !== null) await run({ op: 'setWindow', date, mealTypeId, window: copied });
	}

	// Escape ends a copy, unless a form or an editor is open: they take it first.
	function pageKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || event.defaultPrevented || copied === null) return;
		if (windowSlot !== null || addSlot !== null || editId !== null) return;
		copied = null;
	}

	async function clearWindow(date: string, mealTypeId: number): Promise<void> {
		if (await run({ op: 'setWindow', date, mealTypeId, window: null })) windowSlot = null;
	}

	// --- Adding a meal ---

	// The button that opened the add form: focus goes back to it when the form
	// closes (Cancel, Escape or an add), not to the page body.
	let addOpener: HTMLElement | null = null;

	function openAdd(date: string | null, mealTypeId: number | null): void {
		addOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		addSlot = slotKey(date, mealTypeId);
		addText = '';
		suggestSlot = null;
	}

	function closeAdd(): void {
		addSlot = null;
		suggestSlot = null;
		const opener = addOpener;
		addOpener = null;
		void tick().then(() => {
			if (opener?.isConnected) opener.focus();
		});
	}

	// Escape closes the suggestions first (focus back on "Suggest"), then the form.
	function addKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		if (suggestSlot !== null) {
			suggestSlot = null;
			(event.currentTarget as HTMLElement).querySelector<HTMLElement>('button[aria-expanded]')?.focus();
		} else {
			closeAdd();
		}
	}

	async function addSuggested(slug: string, date: string | null, mealTypeId: number | null): Promise<void> {
		const requestId = addKey.idFor(JSON.stringify(['entry', date, mealTypeId, slug]));
		if (await run({ op: 'addEntry', date, mealTypeId, slug, label: null, scale: 1, requestId }, addKey)) closeAdd();
	}

	async function addMeal(event: SubmitEvent, date: string | null, mealTypeId: number | null): Promise<void> {
		event.preventDefault();
		const text = addText.trim();
		if (!text) return;
		// A recipe title (any case, accents optional) picks the recipe; any other
		// text is a custom meal.
		const recipe = findByTitle(data.recipes, text);
		const slug = recipe?.slug ?? null;
		const label = recipe ? null : text;
		const requestId = addKey.idFor(JSON.stringify(['entry', date, mealTypeId, slug, label]));
		const ok = await run({ op: 'addEntry', date, mealTypeId, slug, label, scale: 1, requestId }, addKey);
		if (ok) {
			addText = '';
			closeAdd();
		}
	}

	// --- Editing a meal ---

	function openEdit(e: PlanEntryView): void {
		if (editId === e.id) {
			editId = null;
			return;
		}
		editId = e.id;
		editScale = e.scale;
		editRedom = e.redomPortions !== null;
		editPortions = e.redomPortions ?? e.recipe?.servings ?? 2;
		moveDate = e.date ?? '';
		moveType = String(e.mealTypeId ?? plan.mealTypes[0]?.id ?? '');
	}

	async function saveScale(e: PlanEntryView): Promise<void> {
		if (!isScaleInRange(editScale)) {
			errorMessage = t().plan.scaleRange(MIN_SCALE, MAX_SCALE);
			return;
		}
		if (editScale !== e.scale) await run({ op: 'setScale', id: e.id, scale: editScale });
	}

	async function saveRedom(e: PlanEntryView): Promise<void> {
		if (editRedom && !(editPortions > 0 && editPortions <= 100)) {
			errorMessage = t().plan.extraPortionsRange;
			return;
		}
		await run({ op: 'setRedom', id: e.id, portions: editRedom ? editPortions : null });
	}

	async function move(e: PlanEntryView, toQueue: boolean): Promise<void> {
		const mealTypeId = moveType === '' ? null : Number(moveType);
		if (!toQueue && moveDate === '') {
			errorMessage = t().plan.chooseDate;
			return;
		}
		if (await run({ op: 'moveEntry', id: e.id, date: toQueue ? null : moveDate, mealTypeId })) editId = null;
	}

	async function remove(e: PlanEntryView): Promise<void> {
		if (await run({ op: 'removeEntry', id: e.id })) editId = null;
	}

	// --- Shopping list ---

	async function addDaysToList(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (listTo < listFrom) {
			errorMessage = t().plan.listRangeInvalid;
			return;
		}
		if (await run({ op: 'addToList', from: listFrom, to: listTo })) {
			const skipped = lastSkipped;
			const lang = currentLanguage();
			const range = t().plan.rangeText(formatPlanDate(listFrom, lang), formatPlanDate(listTo, lang));
			if (skipped.length === 0) {
				notice = t().plan.addedToList(range);
			} else {
				const names = skipped.map((m) => `${m.title} (${formatPlanDate(m.date, lang)})`).join(', ');
				notice = t().plan.addedToListExcept(range, names, skipped.length);
			}
		}
	}

	// --- Meal types ---

	async function addMealType(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const name = newTypeName.trim();
		if (!name) return;
		const requestId = addKey.idFor(JSON.stringify(['mealType', name]));
		if (await run({ op: 'addMealType', name, requestId }, addKey)) newTypeName = '';
	}

	async function renameMealType(id: number, input: HTMLInputElement): Promise<void> {
		const name = input.value.trim();
		const current = plan.mealTypes.find((m) => m.id === id)?.name;
		if (!name || name === current) {
			input.value = current ?? '';
			return;
		}
		await run({ op: 'renameMealType', id, name });
	}

	onMount(() => {
		today = todayPlanDate();

		// Live updates from other devices (SSE). EventSource reconnects by itself.
		const source = new EventSource('/api/plan/events');
		const onRevision = (event: MessageEvent<string>) => {
			live = 'live';
			try {
				const { revision } = JSON.parse(event.data) as { revision: number };
				if (revision !== plan.revision) void invalidate('dishdown:plan');
			} catch {
				void invalidate('dishdown:plan');
			}
		};
		source.addEventListener('hello', onRevision);
		source.addEventListener('change', onRevision);
		source.onerror = () => {
			live = 'offline';
		};
		return () => source.close();
	});
</script>

<svelte:head>
	<title>{t().plan.pageTitle} · Dishdown: Redom Kitchen</title>
</svelte:head>


{#snippet entryRow(e: PlanEntryView, window: TimeWindow | null)}
	{@const href = recipeHref(e)}
	{@const fit = e.leftoversOf === null ? fitTimeWindow(e.recipe?.totalTime ?? null, window) : 'unknown'}
	<li class="entry" class:leftovers={e.leftoversOf !== null}>
		<div class="entry-main">
			<span class="entry-title" lang={plan.locale}>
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
				{#if e.onList}<span class="tag on-list">{t().plan.onList}</span>{/if}
				{#if e.leftoversOf === null && e.recipe?.totalTime}
					<span class="tag time" class:too-long={fit === 'too-long'}>
						<Icon name="clock" />
						{formatMinutes(e.recipe.totalTime)}
					</span>
				{/if}
			</span>
			<button
				type="button"
				class="icon-btn quick-remove"
				aria-label={e.redomPortions !== null ? t().plan.removeEntryAndLeftovers(entryTitle(e)) : t().plan.removeEntry(entryTitle(e))}
				title={t().plan.removeFromPlan}
				disabled={busy}
				onclick={() => remove(e)}
			>
				<Icon name="trash" />
			</button>
			<button
				type="button"
				class="icon-btn edit"
				class:open={editId === e.id}
				aria-expanded={editId === e.id}
				aria-label={editId === e.id ? t().plan.closeEditor(entryTitle(e)) : t().plan.changeEntry(entryTitle(e))}
				title={editId === e.id ? t().plan.closeEditorShort : t().plan.change}
				onclick={() => openEdit(e)}
			>
				{#if editId === e.id}<span class="arrow up"><Icon name="back" /></span>{:else}<Icon name="pencil" />{/if}
			</button>
		</div>
		{#if fit === 'too-long' && window?.kind === 'home'}
			<p class="warn">
				{t().plan.tooLong(formatMinutes(e.recipe!.totalTime!), formatMinutes(window.end - window.start))}
			</p>
		{:else if fit === 'away'}
			<p class="warn">{t().plan.nobodyHome}</p>
		{/if}

		{#if editId === e.id}
			<div class="editor">
				{#if e.recipe && e.leftoversOf === null}
					<div class="field-row">
						<label>
							{t().plan.scale}
							<input type="number" min={MIN_SCALE} max={MAX_SCALE} step="0.05" bind:value={editScale} />
						</label>
						<button type="button" class="btn small" disabled={busy} onclick={() => saveScale(e)}>{t().plan.setScale}</button>
						{#if e.recipe.servings}
							{@const base = e.recipe.servings * e.recipe.multiplier}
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
						<button type="button" class="btn small" disabled={busy} onclick={() => saveRedom(e)}>{t().plan.save}</button>
					</div>
					{#if e.recipe && editRedom && isScaleInRange(editScale) && editPortions > 0 && editPortions <= 100}
						{@const split = mealPortions(e.recipe.servings, e.recipe.multiplier, editScale, editPortions)}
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
							{#each plan.mealTypes as mt (mt.id)}
								<option value={String(mt.id)}>{mt.name}</option>
							{/each}
						</select>
					</label>
					<button type="button" class="btn small" disabled={busy} onclick={() => move(e, false)}>{t().plan.move}</button>
					{#if e.date !== null}
						<button type="button" class="btn small" disabled={busy} onclick={() => move(e, true)}>{t().plan.toQueue}</button>
					{/if}
				</div>
				<div class="field-row remove-row">
					<button type="button" class="btn small danger" disabled={busy} onclick={() => remove(e)}>
						<Icon name="trash" />
						{t().plan.removeFromPlan}{#if e.redomPortions !== null}&nbsp;{t().plan.andLeftovers}{/if}
					</button>
				</div>
			</div>
		{/if}
	</li>
{/snippet}

{#snippet addForm(date: string | null, mealTypeId: number | null)}
	{#if addSlot === slotKey(date, mealTypeId)}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="add-wrap" onkeydown={addKeydown}>
		<form class="add" onsubmit={(event) => addMeal(event, date, mealTypeId)}>
			<label class="visually-hidden" for={`add-${slotKey(date, mealTypeId)}`}>{t().plan.recipeOrMeal}</label>
			<RecipeCombobox
				id={`add-${slotKey(date, mealTypeId)}`}
				options={data.recipes}
				lang={plan.locale}
				placeholder={t().plan.recipeOrMealPlaceholder}
				autofocus
				bind:value={addText}
			/>
			<button type="submit" class="btn small primary" disabled={busy || addText.trim() === ''}>{t().plan.add}</button>
			<button
				type="button"
				class="btn small"
				aria-expanded={suggestSlot === slotKey(date, mealTypeId)}
				onclick={() => (suggestSlot = suggestSlot === slotKey(date, mealTypeId) ? null : slotKey(date, mealTypeId))}
			>
				{t().plan.suggest}
			</button>
			<button type="button" class="btn small" onclick={closeAdd}>{t().common.cancel}</button>
		</form>
		{#if suggestSlot === slotKey(date, mealTypeId)}
			<SuggestPanel
				date={date}
				mealTypeId={date === null ? null : mealTypeId}
				locale={plan.locale}
				{busy}
				onpick={(slug) => addSuggested(slug, date, mealTypeId)}
				onclose={() => (suggestSlot = null)}
			/>
		{/if}
		</div>
	{/if}
{/snippet}

{#snippet dayCard(day: PlanDay)}
	<li class="day" class:today={day.date === today} aria-current={day.date === today ? 'date' : undefined}>
		<h2>
			{formatPlanDate(day.date, currentLanguage(), 'long')}
			{#if day.date === today}<span class="today-tag">{t().plan.today}</span>{/if}
		</h2>
		{#each plan.mealTypes as mt (mt.id)}
			{@const window = windowOf(day, mt.id)}
			{@const key = slotKey(day.date, mt.id)}
			<section
				class="slot"
				class:away={window?.kind === 'away'}
				aria-label={t().plan.slotLabel(mt.name, formatPlanDate(day.date, currentLanguage()))}
			>
				<div class="slot-head">
					<h3>{mt.name}</h3>
					<button
						type="button"
						class="window"
						class:set={window !== null}
						class:inherited={isInherited(day, mt.id)}
						aria-expanded={windowSlot === key}
						title={isInherited(day, mt.id) ? t().plan.defaultTimeFor(mt.name) : t().plan.windowHint}
						onclick={() => (windowSlot === key ? (windowSlot = null) : openWindow(day.date, mt.id, window))}
					>
						{#if window?.kind === 'away'}{t().plan.notAtHome}{:else if window}{formatTimeWindow(window, clockFormat)}{:else}{t().plan.setTime}{/if}
					</button>
					{#if copied !== null}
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
					<button
						type="button"
						class="icon-btn add-btn"
						class:after-paste={copied !== null}
						aria-label={t().plan.addMealFor(mt.name, formatPlanDate(day.date, currentLanguage()))}
						title={t().plan.addMeal}
						onclick={() => openAdd(day.date, mt.id)}
					>
						<Icon name="plus" />
					</button>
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
{/snippet}

<svelte:window onkeydown={pageKeydown} />

<div class="page" class:copying={copied !== null}>
	<header class="head">
		<div>
			<h1>{t().plan.pageTitle}</h1>
			<p class="summary">
				{weekLabel}
				<span class="live" data-state={live} title={t().plan.liveHint}>
					{live === 'live' ? t().plan.live : live === 'connecting' ? t().plan.connecting : t().plan.offline}
				</span>
			</p>
		</div>
		<nav class="week-nav" aria-label={t().plan.weeks}>
			<a class="btn small" href={`/plan?week=${addDays(plan.from, -7)}`} aria-label={t().plan.previousWeek}>
				<Icon name="back" />
			</a>
			{#if !isThisWeek}
				<a class="btn small" href="/plan">{t().plan.thisWeek}</a>
			{/if}
			<a class="btn small next" href={`/plan?week=${addDays(plan.from, 7)}`} aria-label={t().plan.nextWeek}>
				<Icon name="back" />
			</a>
		</nav>
	</header>

	{#if errorMessage}
		<p class="error" role="alert">{errorMessage}</p>
	{/if}
	{#if notice}
		<p class="notice" role="status">{notice} <a href="/list">{t().plan.openList}</a></p>
	{/if}

	{#if plan.mealTypes.length === 0}
		<p class="empty">{@html t().plan.noMealTypesHtml}</p>
	{/if}

	{#if pastDays.length > 0}
		<details class="past-days">
			<summary>{t().plan.earlierDays(pastDays.length, pastMealCount)}</summary>
			<ol class="days">
				{#each pastDays as day (day.date)}
					{@render dayCard(day)}
				{/each}
			</ol>
		</details>
	{/if}

	<ol class="days">
		{#each comingDays as day (day.date)}
			{@render dayCard(day)}
		{/each}
	</ol>

	<section class="panel" aria-labelledby="queue-title">
		<div class="panel-head">
			<h2 id="queue-title">{t().plan.queue} <span class="count">{plan.queue.length}</span></h2>
			<button type="button" class="btn small" onclick={() => openAdd(null, null)}>
				<Icon name="plus" /> {t().plan.add}
			</button>
		</div>
		<p class="muted">{t().plan.queueHelp}</p>
		{#if plan.queue.length > 0}
			<ul class="entries">
				{#each plan.queue as e (e.id)}
					{@render entryRow(e, null)}
				{/each}
			</ul>
		{/if}
		{@render addForm(null, null)}
	</section>

	<section class="panel" aria-labelledby="to-list-title">
		<h2 id="to-list-title">{t().plan.toListTitle}</h2>
		<p class="muted">{t().plan.toListHelp}</p>
		<form class="field-row" onsubmit={addDaysToList}>
			<label>{t().plan.dateFrom} <input type="date" bind:value={listFrom} required /></label>
			<label>{t().plan.dateTo} <input type="date" bind:value={listTo} required /></label>
			<button type="submit" class="btn primary" disabled={busy}><Icon name="cart" /> {t().plan.addToList}</button>
		</form>
	</section>

	<details class="panel types">
		<summary><h2>{t().plan.mealTypes}</h2></summary>
		<ul class="type-list">
			{#each plan.mealTypes as mt, i (mt.id)}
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
						disabled={i === plan.mealTypes.length - 1 || busy}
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
	<div role="status">
		{#if copied !== null}
			<div class="copy-bar">
				<span>
					{t().plan.copiedWindow(copied.kind === 'away' ? t().plan.notAtHome : formatTimeWindow(copied, clockFormat))}
				</span>
				<button type="button" class="btn small" onclick={() => (copied = null)}>{t().plan.copyDone}</button>
			</div>
		{/if}
	</div>
</div>

<style>
	.page {
		max-width: 52rem;
		margin: 0 auto;
		padding: 1.5rem var(--gutter) 2rem;
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.75rem 1rem;
	}

	h1 {
		margin: 0;
		font-size: clamp(1.6rem, 4vw, 2.1rem);
		letter-spacing: -0.02em;
	}

	.summary {
		margin: 0.25rem 0 0;
		color: var(--text-muted);
	}

	.live {
		display: inline-block;
		margin-left: 0.4rem;
		padding: 0.05rem 0.5rem;
		border-radius: 999px;
		font-size: 0.75rem;
		font-weight: 600;
		background: var(--surface-2);
		color: var(--text-muted);
	}

	.live[data-state='live'] {
		background: var(--herb-soft);
		color: var(--herb);
	}

	.live[data-state='offline'] {
		background: var(--warn-soft);
		color: var(--warn);
	}

	.week-nav {
		display: flex;
		gap: 0.4rem;
	}

	.week-nav .next :global(svg) {
		transform: rotate(180deg);
	}

	.error,
	.notice {
		margin: 1rem 0 0;
		padding: 0.6rem 0.9rem;
		border-radius: var(--radius);
		font-weight: 550;
	}

	.error {
		background: var(--done-soft);
		color: var(--done);
	}

	.notice {
		background: var(--herb-soft);
		color: var(--herb);
	}

	.empty {
		margin: 1rem 0 0;
		color: var(--text-muted);
	}

	.days {
		list-style: none;
		margin: 1.25rem 0 0;
		padding: 0;
		display: grid;
		gap: 0.9rem;
	}

	/* Days before today, this week only. */
	.past-days {
		margin-top: 1.25rem;
	}

	.past-days summary {
		cursor: pointer;
		padding: 0.6rem 1rem;
		border: 1px dashed var(--border-strong);
		border-radius: var(--radius-l);
		color: var(--text-muted);
		font-size: 0.9rem;
		font-weight: 600;
	}

	.past-days summary:hover {
		color: var(--text);
	}

	.past-days .days {
		margin-top: 0.9rem;
	}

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

	.default-form {
		flex-basis: 100%;
	}

	.add-wrap {
		display: contents;
	}

	.paste-btn {
		margin-left: auto;
	}

	.add-btn {
		margin-left: auto;
		width: var(--control-h-s);
		height: var(--control-h-s);
	}

	.window-form,
	.add,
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

	.add :global(.combo) {
		flex: 1;
		min-width: 12rem;
	}

	.add :global(.combo input) {
		min-height: var(--control-h-s);
		padding-top: 0.3rem;
		padding-bottom: 0.3rem;
	}

	input[type='text'],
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

	.entries {
		list-style: none;
		margin: 0.35rem 0 0;
		padding: 0;
	}

	.entry {
		padding: 0.35rem 0;
	}

	.entry + .entry {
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

	.panel-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}

	/* A badge, so the number reads as a count and not as part of the heading. */
	.count {
		display: inline-block;
		margin-left: 0.5rem;
		padding: 0.05rem 0.55rem;
		border-radius: 999px;
		background: var(--surface-2);
		color: var(--text-muted);
		font-size: 0.8rem;
		font-weight: 600;
		vertical-align: middle;
		font-variant-numeric: tabular-nums;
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

	.add-btn.after-paste {
		margin-left: 0;
	}

	.page.copying {
		/* Room for the copy bar, so it never covers the last slot. */
		padding-bottom: calc(var(--nav-space, 0px) + var(--tray-space, 0px) + 5rem);
	}

	.copy-bar {
		position: fixed;
		z-index: 60;
		left: 50%;
		bottom: calc(var(--nav-space, 0px) + var(--tray-space, 0px) + 1rem);
		transform: translateX(-50%);
		display: flex;
		align-items: center;
		gap: 0.75rem;
		box-sizing: border-box;
		width: max-content;
		max-width: calc(100vw - 2rem);
		min-height: var(--control-h);
		padding: 0.25rem 0.5rem 0.25rem 1rem;
		border: 1px solid var(--border-strong);
		border-radius: var(--control-radius);
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-l);
	}

	.copy-bar span {
		min-width: 0;
		overflow-wrap: anywhere;
		font-weight: 550;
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
