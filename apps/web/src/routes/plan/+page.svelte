<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { goto, invalidate } from '$app/navigation';
	import { addDays, formatPlanDate, formatTimeWindow, isPlanDate, mondayOf, todayPlanDate, type TimeWindow } from '@dishdown/core';
	import type { PlanAnswer, PlanData, PlanDay, PlanEntryView, PlanOp, PlanSkippedMeal } from '#lib/plan-types.ts';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { newestOf } from '#lib/client/newest.ts';
	import { weekNutrition } from '#lib/plan-nutrition.ts';
	import { slotKey } from '#lib/client/plan-view.ts';
	import {
		QUEUE_STORAGE_KEYS,
		currentQueue,
		enqueuePlanRange,
		exclusive,
		flushQueue,
		isPlanRange,
		readQueue,
		removeSent,
		sendPendingOp,
		sendPlanOp,
		sendableOps,
		singleFlight,
		writeQueue,
		type PendingOp
	} from '#lib/client/list-queue.ts';
	import {
		applyPlanQueue,
		enqueuePlanOp,
		isPlanOpEntry,
		isQueuedPlanOp,
		pendingMealIds,
		pendingPlanOps,
		queuedMealIds,
		refsPendingMeal,
		removePlanOp
	} from '#lib/client/plan-queue.ts';
	import { QUEUE_DROP } from '#lib/client/plan-drag.ts';
	import { createPlanDrag } from '#lib/client/plan-drag-dom.ts';
	import { newRequestId, retryKey, type RetryKey } from '#lib/client/retry-key.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import { can } from '#lib/client/role.svelte.ts';
	import Icon from '#lib/components/Icon.svelte';
	import PlanAddForm from '#lib/components/PlanAddForm.svelte';
	import PlanDayCard from '#lib/components/PlanDayCard.svelte';
	import PlanEntry from '#lib/components/PlanEntry.svelte';
	import PlanMealTypes from '#lib/components/PlanMealTypes.svelte';
	import PlanQueued from '#lib/components/PlanQueued.svelte';
	import ShareLinks from '#lib/components/ShareLinks.svelte';
	import { findByTitle } from '#lib/client/recipe-match.ts';
	import { page } from '$app/state';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// The load data, or the week the last POST answered with while that is newer
	// and the same week: a load started by an SSE event can finish after the
	// POST (newestOf).
	let posted = $state<PlanData | null>(null);
	const serverPlan = $derived(newestOf(data.plan, posted, (a, b) => a.from === b.from));
	// Changes made without a connection (#136) wait in the device's queue. They load after
	// mount (hydration); the page shows the server's plan with them applied on top.
	let pending = $state<PendingOp[]>([]);
	const plan = $derived(applyPlanQueue(serverPlan, pending, data.recipes));
	const queuedPlanOps = $derived(pendingPlanOps(pending));
	const markedIds = $derived(queuedMealIds(pending));
	const pendingIds = $derived(pendingMealIds(pending));
	// False after a request got no answer, until one does.
	let reachable = $state(true);
	let flushing = $state(false);
	// The server's date for the first render (the HTML must match it), then the
	// device's after mount: the two can differ, and a page from the worker cache
	// carries the date it was saved on.
	// svelte-ignore state_referenced_locally
	let today = $state<string>(data.today);
	let errorMessage = $state('');
	let notice = $state('');
	let live = $state<'connecting' | 'live' | 'offline'>('connecting');

	// Open editors. One of each at a time; the key names the slot or the entry.
	// The editors' fields live in PlanDayCard (window) and PlanEntry (meal).
	let windowSlot = $state<string | null>(null);
	const clockFormat = $derived(page.data.clockFormat);
	// A copied window (client state only; it survives a change of week).
	let copied = $state<TimeWindow | null>(null);

	let addSlot = $state<string | null>(null);
	let addText = $state('');
	// The add form whose suggestions are open (the same key as addSlot).
	let suggestSlot = $state<string | null>(null);

	let editId = $state<number | null>(null);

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
	const average = $derived(data.features.nutrition ? weekNutrition(plan.days) : null);
	const numberFormat = $derived(new Intl.NumberFormat(currentLanguage(), { maximumFractionDigits: 0 }));
	const weekDates = $derived(plan.days.map((d) => d.date));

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
	// True when the last run got no answer (status 0): "Add to list" then queues the range (#135).
	let lastOffline = false;

	// One request id per add action, kept for its retries (#lib/request-id.ts).
	const addKey = retryKey();

	function storage(): Storage | null {
		try {
			return localStorage;
		} catch {
			return null;
		}
	}

	function setPending(next: PendingOp[]): void {
		pending = next;
		writeQueue(storage(), next);
	}

	// True when the last run put its change in the queue (see run).
	let lastQueued = false;

	/** Puts a plan change in the device's queue (#136). False, with the reason shown, when it cannot be queued. */
	function queueOp(op: PlanOp, key?: RetryKey): boolean {
		// From storage, not from `pending`: a range saved since (or the layout's send)
		// is not in the copy, and writing the copy back would drop it (#186).
		const queue = currentQueue(storage(), pending);
		if (flushing && refsPendingMeal(queue, op)) {
			// The queued add may be on its way: a change now could be lost.
			errorMessage = t().plan.sendingWait;
			return false;
		}
		const next = enqueuePlanOp(queue, op);
		if (next === null) {
			errorMessage = refsPendingMeal(queue, op) ? t().plan.redomAfterSend : t().plan.offlineAction;
			return false;
		}
		setPending(next);
		key?.settle();
		lastQueued = true;
		return true;
	}

	/**
	 * `key`: the retry key of an add; settled once the server answered or the
	 * change is queued. Sends the change; without an answer, or with changes
	 * already waiting, a queueable change goes into the queue instead (#136).
	 * The change of a meal added offline always does: the server has no such meal yet.
	 */
	async function run(op: PlanOp, key?: RetryKey): Promise<boolean> {
		errorMessage = '';
		notice = '';
		lastOffline = false;
		lastQueued = false;
		const queueable = isQueuedPlanOp(op);
		if (queueable && (!reachable || queuedPlanOps.length > 0 || refsPendingMeal(pending, op))) {
			const ok = queueOp(op, key);
			if (ok) void flush();
			return ok;
		}
		inFlight++;
		const seq = ++requestSeq;
		try {
			const { skipped, ...next } = await postOp<PlanAnswer>(`/api/plan?week=${plan.from}`, op);
			key?.settle();
			reachable = true;
			lastSkipped = skipped ?? [];
			if (seq === requestSeq) posted = next;
			return true;
		} catch (e) {
			if (e instanceof ListRequestError && e.status === 0) {
				// No answer: the server may have applied it. A retry keeps the id.
				reachable = false;
				lastOffline = true;
				if (queueable) return queueOp(op, key);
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

	// Sends the queue, in order. One flush at a time (also across the layout's and the
	// other pages': `exclusive`). The queue is read from storage when the turn starts.
	const flush = singleFlight(() =>
		exclusive(async () => {
			flushing = true;
			try {
				while (true) {
					const store = storage();
					if (store) pending = readQueue(store);
					const queue = sendableOps(pending, data.features);
					if (queue.length === 0) break;
					let answer: PlanData | null = null;
					const seq = ++requestSeq;
					const result = await flushQueue(queue, async (op) => {
						if (!isPlanOpEntry(op)) return sendPendingOp(op);
						const { skipped: _, ...next } = await sendPlanOp(op.op, serverPlan.from);
						answer = next;
						return null;
					});
					setPending(removeSent(readQueue(storage()), result.done));
					if (answer && seq === requestSeq) posted = answer;
					if (result.done.length > 0) {
						void invalidate('dishdown:plan');
						if (result.done.some((p) => !isPlanOpEntry(p))) void invalidate('dishdown:list');
					}
					const refused = result.refused.filter(isPlanOpEntry).length;
					// A refused range is dropped too; say so, as the list page does (#186).
					const refusedRanges = result.refused.filter(isPlanRange).length;
					const refusedText = [
						refused > 0 ? t().plan.refusedChanges(refused) : '',
						refusedRanges > 0 ? t().list.refusedAdd(refusedRanges) : ''
					].filter(Boolean);
					if (refusedText.length > 0) errorMessage = refusedText.join(' ');
					if (result.offline) {
						reachable = false;
						break;
					}
					reachable = true;
					if (result.done.length === 0) break;
				}
			} finally {
				flushing = false;
			}
		})
	);

	/** Remove in "Not sent yet": takes the change out of the queue. */
	function cancelQueued(id: string): void {
		setPending(removePlanOp(currentQueue(storage(), pending), id));
	}

	// Drag and drop of meals (#134): the same moveEntry op as the editor's move
	// form, so a Redom meal places its leftovers again. As the form, a move that
	// the server applied closes the meal's editor.
	const drag = createPlanDrag((op) => {
		void run(op).then((ok) => {
			if (ok && editId === op.id) editId = null;
		});
	});

	function showError(message: string): void {
		errorMessage = message;
	}

	// --- Windows ---

	/** "Copy" in a window editor (PlanDayCard): the form's window, already checked. */
	function copyWindow(window: TimeWindow): void {
		errorMessage = '';
		copied = window;
		windowSlot = null;
	}

	// Escape ends a copy, unless a form or an editor is open: they take it first.
	function pageKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || event.defaultPrevented || copied === null) return;
		if (windowSlot !== null || addSlot !== null || editId !== null) return;
		copied = null;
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

	// --- Shopping list ---

	/** Writes the range into the device's list queue (#135). False when storage is blocked. */
	function saveRangeOnDevice(from: string, to: string): boolean {
		const store = storage();
		if (!store) return false;
		const next = enqueuePlanRange(currentQueue(store, pending), { kind: 'plan', id: newRequestId(), from, to });
		if (!writeQueue(store, next)) return false;
		// The page's copy too, so the page and a later queued change see the range (#186).
		pending = next;
		return true;
	}

	async function addDaysToList(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (listTo < listFrom) {
			errorMessage = t().plan.listRangeInvalid;
			return;
		}
		const from = listFrom;
		const to = listTo;
		const ok = await run({ op: 'addToList', from, to });
		const lang = currentLanguage();
		const range = t().plan.rangeText(formatPlanDate(from, lang), formatPlanDate(to, lang));
		if (!ok && lastOffline && saveRangeOnDevice(from, to)) {
			// No connection or no answer: the range waits on the device and is
			// sent later with the meals planned then. A resend rewrites the same rows.
			errorMessage = '';
			notice = t().plan.savedOffline(range);
			return;
		}
		if (ok) {
			const skipped = lastSkipped;
			if (skipped.length === 0) {
				notice = t().plan.addedToList(range);
			} else {
				const names = skipped.map((m) => `${m.title} (${formatPlanDate(m.date, lang)})`).join(', ');
				notice = t().plan.addedToListExcept(range, names, skipped.length);
			}
		}
	}

	// --- Copy this week to another week (#111) ---

	let copyOpen = $state(false);
	// Defaults to the next week; another week shown resets it (as listFrom does).
	let copyDate = $derived(addDays(plan.from, 7));
	const copyTarget = $derived(isPlanDate(copyDate) ? mondayOf(copyDate) : null);
	const copyTargetValid = $derived(copyTarget !== null && copyTarget !== plan.from);
	const copyKey = retryKey();

	async function copyWeek(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (copyTarget === null || !copyTargetValid) return;
		const to = copyTarget;
		const requestId = copyKey.idFor(JSON.stringify(['copyWeek', plan.from, to]));
		if (await run({ op: 'copyWeek', from: plan.from, to, requestId }, copyKey)) {
			copyOpen = false;
			// Queued: the other week is not saved on this device, so stay here ("Not sent yet" lists the copy).
			if (!lastQueued) await goto(`/plan?week=${to}`);
		}
	}

	// --- Meal types ---

	/** The name is trimmed and not empty (PlanMealTypes). */
	function addMealType(name: string): Promise<boolean> {
		const requestId = addKey.idFor(JSON.stringify(['mealType', name]));
		return run({ op: 'addMealType', name, requestId }, addKey);
	}

	onMount(() => {
		today = todayPlanDate();
		pending = readQueue(storage());
		void flush();

		// Another tab changed the queue.
		const onStorage = (event: StorageEvent) => {
			if (event.key !== null && QUEUE_STORAGE_KEYS.includes(event.key)) pending = readQueue(storage());
		};
		const onOnline = () => void flush();
		const onOffline = () => (reachable = false);
		window.addEventListener('storage', onStorage);
		window.addEventListener('online', onOnline);
		window.addEventListener('offline', onOffline);

		// Live updates from other devices (SSE). EventSource reconnects by itself.
		const source = new EventSource('/api/plan/events');
		const onRevision = (event: MessageEvent<string>) => {
			live = 'live';
			reachable = true;
			void flush();
			try {
				const { revision } = JSON.parse(event.data) as { revision: number };
				if (revision !== serverPlan.revision) void invalidate('dishdown:plan');
			} catch {
				void invalidate('dishdown:plan');
			}
		};
		source.addEventListener('hello', onRevision);
		source.addEventListener('change', onRevision);
		source.onerror = () => {
			live = 'offline';
		};
		return () => {
			source.close();
			window.removeEventListener('storage', onStorage);
			window.removeEventListener('online', onOnline);
			window.removeEventListener('offline', onOffline);
		};
	});
</script>

<svelte:head>
	<title>{t().plan.pageTitle} · Dishdown: Redom Kitchen</title>
</svelte:head>


{#snippet entryRow(e: PlanEntryView, window: TimeWindow | null)}
	<PlanEntry
		entry={e}
		{window}
		locale={plan.locale}
		mealTypes={plan.mealTypes}
		{busy}
		queued={markedIds.has(e.id)}
		editing={editId === e.id}
		onedit={(id) => (editId = id)}
		{run}
		onerror={showError}
		{drag}
	/>
{/snippet}

{#snippet addForm(date: string | null, mealTypeId: number | null)}
	{const key = $derived(slotKey(date, mealTypeId))}
	{#if addSlot === key}
		<PlanAddForm
			{date}
			{mealTypeId}
			recipes={data.recipes}
			locale={plan.locale}
			{busy}
			bind:text={addText}
			suggesting={suggestSlot === key}
			onsuggest={(open) => (suggestSlot = open ? key : null)}
			onsubmit={(event) => addMeal(event, date, mealTypeId)}
			onpick={(slug) => addSuggested(slug, date, mealTypeId)}
			onclose={closeAdd}
		/>
	{/if}
{/snippet}

{#snippet dayCard(day: PlanDay)}
	<PlanDayCard
		{day}
		showNutrition={data.features.nutrition}
		mealTypes={plan.mealTypes}
		{today}
		{clockFormat}
		{busy}
		{copied}
		{windowSlot}
		{weekDates}
		{run}
		onerror={showError}
		onwindowslot={(key) => (windowSlot = key)}
		oncopy={copyWindow}
		onadd={openAdd}
		{entryRow}
		{addForm}
	/>
{/snippet}

<svelte:window onkeydown={pageKeydown} />

<div class={['page', { copying: copied !== null }]}>
	<header class="head">
		<div>
			<h1>{t().plan.pageTitle}</h1>
			<p class="summary">
				{weekLabel}
				<span class="live" data-state={live} title={t().plan.liveHint}>
					{live === 'live' ? t().plan.live : live === 'connecting' ? t().plan.connecting : t().plan.offline}
				</span>
			</p>
			{#if average}
				<p class="summary">
					{#if average.days === 0}
						{t().plan.nutritionAverageNone(average.missing)}
					{:else}
						{t().plan.nutritionAverage(
							average.days,
							t().plan.nutritionLine(numberFormat.format(average.calories), numberFormat.format(average.protein), numberFormat.format(average.fat), numberFormat.format(average.carbs)) +
								(average.missing > 0 ? ' · ' + t().plan.nutritionIncomplete(average.missing) : '')
						)}
					{/if}
				</p>
			{/if}
		</div>
		<div class="head-side">
			{#if data.features.share && can.change}<ShareLinks kind="plan" links={data.shares} />{/if}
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
		</div>
	</header>

	{#if can.change}
	<div class="copy-week">
		{#if !copyOpen}
			<button type="button" class="btn small" onclick={() => (copyOpen = true)}>{t().plan.copyWeek}</button>
		{:else}
			<form class="field-row" onsubmit={copyWeek}>
				<label>{t().plan.copyWeekTarget} <input type="date" bind:value={copyDate} required /></label>
				<span class="muted-inline" aria-live="polite">
					{#if copyTarget !== null}
						{copyTargetValid ? t().plan.weekOf(formatPlanDate(copyTarget, currentLanguage())) : t().plan.copyWeekSame}
					{/if}
				</span>
				<button type="submit" class="btn small primary" disabled={busy || !copyTargetValid}>{t().plan.copyWeekGo}</button>
				<button type="button" class="btn small" onclick={() => (copyOpen = false)}>{t().common.cancel}</button>
			</form>
		{/if}
	</div>
	{/if}

	{#if errorMessage}
		<p class="error" role="alert">{errorMessage}</p>
	{/if}

	{#if queuedPlanOps.length > 0}
		<PlanQueued ops={queuedPlanOps} base={serverPlan} {plan} ids={pendingIds} sending={flushing} oncancel={cancelQueued} />
	{/if}

	{#if plan.mealTypes.length === 0 && can.change}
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

	<section class="panel" aria-labelledby="queue-title" data-plan-drop={QUEUE_DROP}>
		<div class="panel-head">
			<h2 id="queue-title">{t().plan.queue} <span class="count">{plan.queue.length}</span></h2>
			{#if can.change}
				<button type="button" class="btn small" onclick={() => openAdd(null, null)}>
					<Icon name="plus" /> {t().plan.add}
				</button>
			{/if}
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

	{#if data.features.list && can.change}
		<section class="panel" aria-labelledby="to-list-title">
			<h2 id="to-list-title">{t().plan.toListTitle}</h2>
			<p class="muted">{t().plan.toListHelp}</p>
			<form class="field-row" onsubmit={addDaysToList}>
				<label>{t().plan.dateFrom} <input type="date" bind:value={listFrom} required /></label>
				<label>{t().plan.dateTo} <input type="date" bind:value={listTo} required /></label>
				<button type="submit" class="btn primary" disabled={busy}><Icon name="cart" /> {t().plan.addToList}</button>
			</form>
			<!-- Next to the form, not at the top of the page: the form is at the bottom (#91).
			     The region stays in the DOM so a screen reader announces the new text. -->
			<div role="status">
				{#if notice}
					<p class="notice">{notice} <a href="/list">{t().plan.openList}</a></p>
				{/if}
			</div>
		</section>
	{/if}

	{#if can.change}<PlanMealTypes mealTypes={plan.mealTypes} {clockFormat} {busy} {run} onerror={showError} onadd={addMealType} />{/if}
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

	.head-side {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: 0.4rem 0.6rem;
	}

	.week-nav {
		display: flex;
		gap: 0.4rem;
	}

	.week-nav .next :global(svg) {
		transform: rotate(180deg);
	}

	.copy-week {
		margin-top: 0.75rem;
	}

	.copy-week .field-row {
		margin: 0;
	}

	.muted-inline {
		color: var(--text-muted);
		font-size: 0.9rem;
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

	.field-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.75rem;
		margin: 0.5rem 0 0;
	}

	input[type='date'] {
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

	.entries {
		list-style: none;
		margin: 0.35rem 0 0;
		padding: 0;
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
	/* Flex centres the pill on the heading and the digit in the pill; `vertical-align:
	   middle` on an inline-block put both low (#109). */
	.panel-head h2 {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
	}

	.count {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 1.6em;
		height: 1.6em;
		padding: 0 0.5em;
		box-sizing: border-box;
		border-radius: 999px;
		background: var(--surface-2);
		color: var(--text-muted);
		font-size: 0.8rem;
		font-weight: 600;
		line-height: 1;
		font-variant-numeric: tabular-nums;
	}

	.muted {
		margin: 0.35rem 0 0;
		color: var(--text-muted);
		font-size: 0.9rem;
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

	/* Drag and drop of meals (#134). lib/client/plan-drag-dom.ts sets these
	   attributes; global, because the rows are in other components and the
	   floating title is on <body>. */
	:global([data-plan-drag-pending]) {
		-webkit-user-select: none;
		user-select: none;
		-webkit-touch-callout: none;
	}

	:global([data-plan-drag-source]) {
		opacity: 0.4;
	}

	/* A dashed outline, not only a colour: the eInk theme has no colours. */
	:global([data-plan-drop-target]) {
		outline: 2px dashed var(--accent);
		outline-offset: -4px;
	}

	:global(.plan-drag-ghost) {
		position: fixed;
		z-index: 70;
		top: 0;
		left: 0;
		max-width: min(18rem, 70vw);
		padding: 0.35rem 0.75rem;
		overflow: hidden;
		border: 1px solid var(--border-strong);
		border-radius: var(--control-radius);
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-l);
		font-weight: 600;
		white-space: nowrap;
		text-overflow: ellipsis;
		pointer-events: none;
	}
</style>
