<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { invalidate } from '$app/navigation';
	import {
		addDays,
		fitTimeWindow,
		formatPlanDate,
		formatTimeWindow,
		makeTimeWindow,
		parseClock,
		todayPlanDate,
		toTimeInput,
		type TimeWindow
	} from '@dishdown/core';
	import type { PlanAnswer, PlanData, PlanDay, PlanEntryView, PlanOp, PlanSkippedMeal } from '#lib/plan-types.ts';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { formatScaleLabel } from '#lib/client/scale.ts';
	import { newestOf } from '#lib/client/newest.ts';
	import { retryKey, type RetryKey } from '#lib/client/retry-key.ts';
	import { isScaleInRange, MAX_SCALE, MIN_SCALE } from '#lib/scale-range.ts';
	import Icon from '#lib/components/Icon.svelte';
	import SuggestPanel from '#lib/components/SuggestPanel.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// The load data, or the week the last POST answered with while that is newer
	// and the same week: a load started by an SSE event can finish after the
	// POST (newestOf).
	let posted = $state<PlanData | null>(null);
	const plan = $derived(newestOf(data.plan, posted, (a, b) => a.from === b.from));
	// Set after mount: the server's "today" can differ from the device's, and
	// the HTML must match the first render.
	let today = $state<string | null>(null);
	let errorMessage = $state('');
	let notice = $state('');
	let live = $state<'connecting' | 'live' | 'offline'>('connecting');

	// Open editors. One of each at a time; the key names the slot or the entry.
	let windowSlot = $state<string | null>(null);
	let windowStart = $state('');
	let windowEnd = $state('');
	let windowAway = $state(false);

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

	// "Add days to list": defaults to the week shown. A derived string notifies
	// only when it changes, so a plan change keeps a range the reader typed,
	// and another week resets it.
	const weekFrom = $derived(plan.from);
	const weekTo = $derived(plan.to);
	let listFrom = $derived(weekFrom);
	let listTo = $derived(weekTo);

	const typeIds = $derived(new Set(plan.mealTypes.map((t) => t.id)));
	const weekLabel = $derived(`${formatPlanDate(plan.from, plan.locale)} – ${formatPlanDate(plan.to, plan.locale)}`);
	const isThisWeek = $derived(today !== null && today >= plan.from && today <= plan.to);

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
				errorMessage = 'You are offline, or the server did not answer. Changes to the plan need a connection.';
				return false;
			}
			key?.settle();
			errorMessage = e instanceof Error ? e.message : String(e);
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

	function entriesOf(day: PlanDay, mealTypeId: number): PlanEntryView[] {
		return day.entries.filter((e) => e.mealTypeId === mealTypeId);
	}

	/** Entries without a meal type, or with one that no longer exists. */
	function otherEntries(day: PlanDay): PlanEntryView[] {
		return day.entries.filter((e) => e.mealTypeId === null || !typeIds.has(e.mealTypeId));
	}

	function typeName(id: number | null): string {
		return plan.mealTypes.find((t) => t.id === id)?.name ?? 'Other';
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
		windowStart = current?.kind === 'home' ? toTimeInput(current.start) : '';
		windowEnd = current?.kind === 'home' ? toTimeInput(current.end) : '';
	}

	async function saveWindow(event: SubmitEvent, date: string, mealTypeId: number): Promise<void> {
		event.preventDefault();
		let window: TimeWindow | null;
		if (windowAway) {
			window = { kind: 'away' };
		} else {
			const start = parseClock(windowStart);
			const end = parseClock(windowEnd);
			window = start === null || end === null ? null : makeTimeWindow(start, end);
			if (window === null) {
				errorMessage = 'Give a start and an end time. The end must be after the start.';
				return;
			}
		}
		if (await run({ op: 'setWindow', date, mealTypeId, window })) windowSlot = null;
	}

	async function clearWindow(date: string, mealTypeId: number): Promise<void> {
		if (await run({ op: 'setWindow', date, mealTypeId, window: null })) windowSlot = null;
	}

	// --- Adding a meal ---

	/** The `autofocus` attribute does nothing on an element added after the page loaded. */
	function focusOnMount(node: HTMLElement): void {
		node.focus();
	}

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
		// A recipe title picks the recipe; any other text is a custom meal.
		const folded = text.toLocaleLowerCase(plan.locale);
		const recipe = data.recipes.find((r) => r.title.toLocaleLowerCase(plan.locale) === folded);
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
			errorMessage = `The scale must be from ${MIN_SCALE} to ${MAX_SCALE}.`;
			return;
		}
		if (editScale !== e.scale) await run({ op: 'setScale', id: e.id, scale: editScale });
	}

	async function saveRedom(e: PlanEntryView): Promise<void> {
		if (editRedom && !(editPortions > 0 && editPortions <= 100)) {
			errorMessage = 'The extra portions must be above 0 and at most 100.';
			return;
		}
		await run({ op: 'setRedom', id: e.id, portions: editRedom ? editPortions : null });
	}

	async function move(e: PlanEntryView, toQueue: boolean): Promise<void> {
		const mealTypeId = moveType === '' ? null : Number(moveType);
		if (!toQueue && moveDate === '') {
			errorMessage = 'Choose a date, or move the meal to the queue.';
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
			errorMessage = 'The last day must not be before the first day.';
			return;
		}
		if (await run({ op: 'addToList', from: listFrom, to: listTo })) {
			const skipped = lastSkipped;
			const range = `${formatPlanDate(listFrom, plan.locale)} to ${formatPlanDate(listTo, plan.locale)}`;
			if (skipped.length === 0) {
				notice = `The meals from ${range} are on the shopping list.`;
			} else {
				const names = skipped.map((m) => `${m.title} (${formatPlanDate(m.date, plan.locale)})`).join(', ');
				notice = `The meals from ${range} are on the shopping list, except ${names}. The recipe note is missing for ${skipped.length === 1 ? 'this meal' : 'these meals'}.`;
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
		const current = plan.mealTypes.find((t) => t.id === id)?.name;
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
	<title>Meal plan · Dishdown: Redom Kitchen</title>
</svelte:head>

<datalist id="plan-recipes">
	{#each data.recipes as r (r.slug)}
		<option value={r.title}></option>
	{/each}
</datalist>

{#snippet entryRow(e: PlanEntryView, window: TimeWindow | null)}
	{@const href = recipeHref(e)}
	{@const fit = e.leftoversOf === null ? fitTimeWindow(e.recipe?.totalTime ?? null, window) : 'unknown'}
	<li class="entry" class:leftovers={e.leftoversOf !== null}>
		<div class="entry-main">
			<span class="entry-title" lang={plan.locale}>
				{#if href}<a {href}>{entryTitle(e)}</a>{:else}{entryTitle(e)}{/if}
			</span>
			{#if e.recipe && e.recipe.slug === null}
				<span class="muted">(no longer in the recipes folder)</span>
			{/if}
			<span class="tags">
				{#if e.leftoversOf}
					<span class="tag leftovers-tag"
						>Leftovers{#if e.leftoversOf.date}&nbsp;from {formatPlanDate(e.leftoversOf.date, plan.locale)}{/if}</span
					>
				{/if}
				{#if e.leftoversOf === null && e.scale !== 1}
					<span class="tag">{formatScaleLabel(e.scale, plan.locale)}</span>
				{/if}
				{#if e.redomPortions !== null}
					<span class="tag redom" title="Extra portions for leftovers">Redom +{e.redomPortions}</span>
				{/if}
				{#if e.onList}<span class="tag on-list">On the list</span>{/if}
				{#if e.leftoversOf === null && e.recipe?.totalTime}
					<span class="tag time" class:too-long={fit === 'too-long'}>
						<Icon name="clock" />
						{formatMinutes(e.recipe.totalTime)}
					</span>
				{/if}
			</span>
			<button
				type="button"
				class="icon-btn edit"
				aria-expanded={editId === e.id}
				aria-label={`Change ${entryTitle(e)}`}
				title="Change"
				onclick={() => openEdit(e)}
			>
				<Icon name={editId === e.id ? 'close' : 'pencil'} />
			</button>
		</div>
		{#if fit === 'too-long' && window?.kind === 'home'}
			<p class="warn">
				This recipe takes {formatMinutes(e.recipe!.totalTime!)}. The window is {formatMinutes(window.end - window.start)}.
			</p>
		{:else if fit === 'away'}
			<p class="warn">Nobody is at home for this meal.</p>
		{/if}

		{#if editId === e.id}
			<div class="editor">
				{#if e.recipe && e.leftoversOf === null}
					<div class="field-row">
						<label>
							Scale
							<input type="number" min={MIN_SCALE} max={MAX_SCALE} step="0.05" bind:value={editScale} />
						</label>
						<button type="button" class="btn small" disabled={busy} onclick={() => saveScale(e)}>Set scale</button>
					</div>
					<div class="field-row">
						<label class="check">
							<input type="checkbox" bind:checked={editRedom} />
							Redom: make extra for leftovers
						</label>
						{#if editRedom}
							<label>
								Extra portions
								<input type="number" min="1" max="100" step="1" bind:value={editPortions} />
							</label>
						{/if}
						<button type="button" class="btn small" disabled={busy} onclick={() => saveRedom(e)}>Save</button>
					</div>
				{/if}
				<div class="field-row">
					<label>
						Date
						<input type="date" bind:value={moveDate} />
					</label>
					<label>
						Meal
						<select bind:value={moveType}>
							{#each plan.mealTypes as t (t.id)}
								<option value={String(t.id)}>{t.name}</option>
							{/each}
						</select>
					</label>
					<button type="button" class="btn small" disabled={busy} onclick={() => move(e, false)}>Move</button>
					{#if e.date !== null}
						<button type="button" class="btn small" disabled={busy} onclick={() => move(e, true)}>To the queue</button>
					{/if}
				</div>
				<div class="field-row">
					<button type="button" class="link-btn danger" disabled={busy} onclick={() => remove(e)}>
						Remove from the plan{#if e.redomPortions !== null}&nbsp;(and its leftovers){/if}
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
			<label class="visually-hidden" for={`add-${slotKey(date, mealTypeId)}`}>Recipe or meal</label>
			<input
				id={`add-${slotKey(date, mealTypeId)}`}
				type="text"
				list="plan-recipes"
				lang={plan.locale}
				placeholder="A recipe, or any meal"
				autocomplete="off"
				maxlength="200"
				use:focusOnMount
				bind:value={addText}
			/>
			<button type="submit" class="btn small primary" disabled={busy || addText.trim() === ''}>Add</button>
			<button
				type="button"
				class="btn small"
				aria-expanded={suggestSlot === slotKey(date, mealTypeId)}
				onclick={() => (suggestSlot = suggestSlot === slotKey(date, mealTypeId) ? null : slotKey(date, mealTypeId))}
			>
				Suggest
			</button>
			<button type="button" class="btn small" onclick={closeAdd}>Cancel</button>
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

<div class="page">
	<header class="head">
		<div>
			<h1>Meal plan</h1>
			<p class="summary">
				{weekLabel}
				<span class="live" data-state={live} title="Changes from other devices appear here automatically.">
					{live === 'live' ? 'Live' : live === 'connecting' ? 'Connecting…' : 'Offline'}
				</span>
			</p>
		</div>
		<nav class="week-nav" aria-label="Weeks">
			<a class="btn small" href={`/plan?week=${addDays(plan.from, -7)}`} aria-label="Previous week">
				<Icon name="back" />
			</a>
			{#if !isThisWeek}
				<a class="btn small" href="/plan">This week</a>
			{/if}
			<a class="btn small next" href={`/plan?week=${addDays(plan.from, 7)}`} aria-label="Next week">
				<Icon name="back" />
			</a>
		</nav>
	</header>

	{#if errorMessage}
		<p class="error" role="alert">{errorMessage}</p>
	{/if}
	{#if notice}
		<p class="notice" role="status">{notice} <a href="/list">Open the list</a></p>
	{/if}

	{#if plan.mealTypes.length === 0}
		<p class="empty">There are no meal types. Add one under <strong>Meal types</strong> below.</p>
	{/if}

	<ol class="days">
		{#each plan.days as day (day.date)}
			<li class="day" class:today={day.date === today} aria-current={day.date === today ? 'date' : undefined}>
				<h2>
					{formatPlanDate(day.date, plan.locale, 'long')}
					{#if day.date === today}<span class="today-tag">Today</span>{/if}
				</h2>
				{#each plan.mealTypes as t (t.id)}
					{@const window = windowOf(day, t.id)}
					{@const key = slotKey(day.date, t.id)}
					<section class="slot" class:away={window?.kind === 'away'} aria-label={`${t.name}, ${formatPlanDate(day.date, plan.locale)}`}>
						<div class="slot-head">
							<h3>{t.name}</h3>
							<button
								type="button"
								class="window"
								class:set={window !== null}
								aria-expanded={windowSlot === key}
								title="Time at home for this meal"
								onclick={() => (windowSlot === key ? (windowSlot = null) : openWindow(day.date, t.id, window))}
							>
								{#if window?.kind === 'away'}Not at home{:else if window}{formatTimeWindow(window)}{:else}Set time{/if}
							</button>
							<button
								type="button"
								class="icon-btn add-btn"
								aria-label={`Add a meal: ${t.name}, ${formatPlanDate(day.date, plan.locale)}`}
								title="Add a meal"
								onclick={() => openAdd(day.date, t.id)}
							>
								<Icon name="plus" />
							</button>
						</div>
						{#if windowSlot === key}
							<form class="window-form" onsubmit={(event) => saveWindow(event, day.date, t.id)}>
								<label class="check">
									<input type="checkbox" bind:checked={windowAway} />
									Not at home
								</label>
								{#if !windowAway}
									<label>From <input type="time" bind:value={windowStart} required /></label>
									<label>to <input type="time" bind:value={windowEnd} required /></label>
								{/if}
								<button type="submit" class="btn small primary" disabled={busy}>Save</button>
								{#if window}
									<button type="button" class="btn small" disabled={busy} onclick={() => clearWindow(day.date, t.id)}>
										Clear
									</button>
								{/if}
							</form>
						{/if}
						{#if entriesOf(day, t.id).length > 0}
							<ul class="entries">
								{#each entriesOf(day, t.id) as e (e.id)}
									{@render entryRow(e, window)}
								{/each}
							</ul>
						{/if}
						{@render addForm(day.date, t.id)}
					</section>
				{/each}
				{#if otherEntries(day).length > 0}
					<section class="slot" aria-label={`Other meals, ${formatPlanDate(day.date, plan.locale)}`}>
						<div class="slot-head"><h3>Other</h3></div>
						<ul class="entries">
							{#each otherEntries(day) as e (e.id)}
								{@render entryRow(e, null)}
							{/each}
						</ul>
					</section>
				{/if}
			</li>
		{/each}
	</ol>

	<section class="panel" aria-labelledby="queue-title">
		<div class="panel-head">
			<h2 id="queue-title">Queue <span class="count">{plan.queue.length}</span></h2>
			<button type="button" class="btn small" onclick={() => openAdd(null, plan.leftoversMealTypeId)}>
				<Icon name="plus" /> Add
			</button>
		</div>
		<p class="muted">Meals without a date. Leftovers go here when nobody is at home for their meal.</p>
		{#if plan.queue.length > 0}
			<ul class="entries">
				{#each plan.queue as e (e.id)}
					{@render entryRow(e, null)}
				{/each}
			</ul>
		{/if}
		{@render addForm(null, plan.leftoversMealTypeId)}
	</section>

	<section class="panel" aria-labelledby="to-list-title">
		<h2 id="to-list-title">Add days to the shopping list</h2>
		<p class="muted">
			Puts the ingredients of every planned recipe in these days on the list, with Redom portions included. Leftovers add
			nothing. Meals already on the list are updated, not doubled.
		</p>
		<form class="field-row" onsubmit={addDaysToList}>
			<label>From <input type="date" bind:value={listFrom} required /></label>
			<label>to <input type="date" bind:value={listTo} required /></label>
			<button type="submit" class="btn primary" disabled={busy}><Icon name="cart" /> Add to list</button>
		</form>
	</section>

	<details class="panel types">
		<summary><h2>Meal types</h2></summary>
		<ul class="type-list">
			{#each plan.mealTypes as t, i (t.id)}
				<li>
					<label class="visually-hidden" for={`type-${t.id}`}>Name</label>
					<input
						id={`type-${t.id}`}
						type="text"
						value={t.name}
						maxlength="60"
						onchange={(event) => renameMealType(t.id, event.currentTarget)}
					/>
					<button
						type="button"
						class="icon-btn"
						aria-label={`Move ${t.name} up`}
						disabled={i === 0 || busy}
						onclick={() => run({ op: 'moveMealType', id: t.id, offset: -1 })}
					>
						<span class="arrow up"><Icon name="back" /></span>
					</button>
					<button
						type="button"
						class="icon-btn"
						aria-label={`Move ${t.name} down`}
						disabled={i === plan.mealTypes.length - 1 || busy}
						onclick={() => run({ op: 'moveMealType', id: t.id, offset: 1 })}
					>
						<span class="arrow down"><Icon name="back" /></span>
					</button>
					<label class="check">
						<input
							type="radio"
							name="leftovers-type"
							checked={plan.leftoversMealTypeId === t.id}
							onchange={() => run({ op: 'setLeftoversMealType', id: t.id })}
						/>
						Leftovers
					</label>
					<button
						type="button"
						class="icon-btn remove"
						aria-label={`Remove ${t.name}`}
						title="Remove"
						disabled={busy}
						onclick={() => run({ op: 'removeMealType', id: t.id })}
					>
						<Icon name="trash" />
					</button>
				</li>
			{/each}
		</ul>
		<p class="muted">Redom leftovers go to the next day, in the meal type marked “Leftovers”.</p>
		<form class="field-row" onsubmit={addMealType}>
			<label class="visually-hidden" for="new-type">New meal type</label>
			<input id="new-type" type="text" placeholder="New meal type" maxlength="60" bind:value={newTypeName} />
			<button type="submit" class="btn small" disabled={busy || newTypeName.trim() === ''}>
				<Icon name="plus" /> Add
			</button>
		</form>
	</details>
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

	.day {
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
		overflow: hidden;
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

	.add-wrap {
		display: contents;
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

	.add input {
		flex: 1;
		min-width: 12rem;
	}

	input[type='text'],
	input[type='date'],
	input[type='time'],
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

	.edit {
		margin-left: auto;
		width: var(--control-h-s);
		height: var(--control-h-s);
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

	.count {
		color: var(--text-muted);
		font-weight: 500;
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

	.link-btn.danger {
		color: var(--done);
	}

	.link-btn:hover {
		text-decoration: underline;
	}
</style>
