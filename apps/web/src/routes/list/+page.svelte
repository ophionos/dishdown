<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidate } from '$app/navigation';
	import {
		capitalizeFirst,
		exportGroceryList,
		formatGroceryAmount,
		formatPlanDate,
		groupGroceryItems
	} from '@dishdown/core';
	import type { GroceryListData, ListAnswer, ListOp, PantryChoice } from '#lib/grocery-types.ts';
	import {
		GROUPING_STORAGE_KEY,
		isPantryCovered,
		itemsToBuy,
		ListRequestError,
		parseGrouping,
		postListOp,
		uncheckedFirst,
		type ListGrouping
	} from '#lib/client/grocery-client.ts';
	import {
		QUEUE_STORAGE_KEY,
		applyPending,
		enqueueCheck,
		flushQueue,
		readQueue,
		removeSent,
		singleFlight,
		writeQueue,
		type PendingCheck
	} from '#lib/client/list-queue.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { formatScaleLabel } from '#lib/client/scale.ts';
	import { newestOf } from '#lib/client/newest.ts';
	import { groupHref, sourceParts } from '#lib/client/list-sources.ts';
	import { matchItems } from '#lib/client/item-match.ts';
	import { retryKey, type RetryKey } from '#lib/client/retry-key.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import { UNDO_VISIBLE_MS, isRemoval, removedWhat, type Removed } from '#lib/client/list-undo.ts';
	import Icon from '#lib/components/Icon.svelte';
	import Toast from '#lib/components/Toast.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// The load data (SSR, invalidate, or the service worker's cache when
	// offline), or the list the last POST answered with while that is newer: a
	// load started by an SSE event can finish after the POST (newestOf).
	let posted = $state<GroceryListData | null>(null);
	const serverList = $derived(newestOf(data.list, posted));
	// Check-offs not on the server yet. They load after mount (hydration).
	let pending = $state<PendingCheck[]>([]);
	// What the page shows: the server's list with the pending check-offs on top.
	const list = $derived(applyPending(serverList, pending));

	let grouping = $state<ListGrouping>('category');
	let errorMessage = $state('');
	let newItem = $state('');
	let adding = $state(false);
	let confirmClear = $state(false);
	let copied = $state(false);
	let live = $state<'connecting' | 'live' | 'offline'>('connecting');
	// False after a request failed for lack of a connection, until one succeeds.
	let reachable = $state(true);
	let flushing = $state(false);

	const status = $derived(reachable ? live : 'offline');
	// The pantry (#33): covered items leave the aisles for their own group; a
	// partly covered item stays with the amount left to buy.
	const toBuy = $derived(itemsToBuy(list.items));
	const inPantry = $derived(list.items.filter(isPantryCovered));
	const remaining = $derived(toBuy.filter((i) => !i.checked).length);
	const checkedCount = $derived(toBuy.length - remaining);
	const groups = $derived(
		groupGroceryItems(toBuy, grouping, list.locale).map((g) => ({ ...g, items: uncheckedFirst(g.items) }))
	);
	// A "Remove from pantry" that matched several pantry.md lines: the page asks which.
	let pantryAsk = $state<{ key: string; name: string; choices: PantryChoice[] } | null>(null);

	// Requests can finish out of order. Only the newest one's answer replaces the
	// server list; an older answer would undo a newer change.
	let requestSeq = 0;

	function storage(): Storage | null {
		try {
			return localStorage;
		} catch {
			return null;
		}
	}

	function setPending(next: PendingCheck[]): void {
		pending = next;
		writeQueue(storage(), next);
	}

	// Sends the queued check-offs. One flush at a time; a second call waits for
	// the running one. Checks queued during a flush go in the next round.
	const flush = singleFlight(async () => {
		flushing = true;
		try {
			while (pending.length > 0) {
				const seq = ++requestSeq;
				const result = await flushQueue(pending, (c) =>
					postListOp({ op: 'check', key: c.key, checked: c.checked })
				);
				if (result.list && seq === requestSeq) posted = result.list;
				setPending(removeSent(pending, result.done));
				if (result.refused > 0) errorMessage = t().list.refusedCheck;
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
	});

	// One request id per manual add, kept for its retries (#lib/request-id.ts).
	const addKey = retryKey();

	// The last removal that can be undone, on this device. Not stored: a reload drops it.
	let undoable = $state<{ id: string; removed: Removed } | null>(null);
	let undoTimer: ReturnType<typeof setTimeout> | undefined;

	function closeUndo(): void {
		clearTimeout(undoTimer);
		undoable = null;
	}

	function offerUndo(id: string, removed: Removed): void {
		clearTimeout(undoTimer);
		undoable = { id, removed };
		undoTimer = setTimeout(() => (undoable = null), UNDO_VISIBLE_MS);
	}

	function removedText(r: Removed): string {
		switch (r.kind) {
			case 'item':
				return t().list.removedItem(r.name);
			case 'items':
				return t().list.removedItems(r.count);
			case 'recipe':
				return t().list.removedRecipe(r.title);
			case 'plan':
				return t().list.removedPlan(r.meals);
		}
	}

	async function undoRemoval(): Promise<void> {
		const current = undoable;
		if (!current) return;
		const ok = await run({ op: 'undo', id: current.id });
		// Offline: the button stays for another try until the time is up.
		if (ok || reachable) closeUndo();
	}

	/** `key`: the retry key of an add; settled once the server answered. The answer, or null when it failed. */
	async function run(op: ListOp, key?: RetryKey): Promise<ListAnswer | null> {
		errorMessage = '';
		// Send saved check-offs first, so "Remove checked" and "Uncheck all" see them.
		await flush();
		// What a removal takes away, read before the answer replaces the list.
		const removed = isRemoval(op) ? removedWhat(op, list) : null;
		const seq = ++requestSeq;
		try {
			const next = await postListOp(op);
			key?.settle();
			if (seq === requestSeq) posted = next;
			reachable = true;
			if (next.undo && removed) offerUndo(next.undo, removed);
			return next;
		} catch (e) {
			if (e instanceof ListRequestError && e.status === 0) {
				// No answer: the server may have applied it. A retry keeps the id.
				reachable = false;
				errorMessage = t().list.offlineAction;
				return null;
			}
			key?.settle();
			errorMessage = errorText(currentLanguage(), e);
			await invalidate('dishdown:list');
			return null;
		}
	}

	/** "Remove from pantry". Several matching pantry.md lines: the answer lists them and the page asks. */
	async function removeFromPantry(key: string, name: string, line?: PantryChoice): Promise<void> {
		pantryAsk = null;
		const answer = await run(line ? { op: 'pantryRemove', key, line } : { op: 'pantryRemove', key });
		if (answer?.pantryChoices?.length) pantryAsk = { key, name, choices: answer.pantryChoices };
	}

	function setChecked(key: string, checked: boolean): void {
		errorMessage = '';
		setPending(enqueueCheck(pending, key, checked));
		void flush();
	}

	async function addItem(event?: SubmitEvent): Promise<void> {
		event?.preventDefault();
		const text = newItem.trim();
		if (!text || adding) return;
		closeSuggestions();
		adding = true;
		try {
			if (await run({ op: 'add', text, requestId: addKey.idFor(text) }, addKey)) newItem = '';
		} finally {
			adding = false;
		}
	}

	// Suggestions of the add field (#35): names typed before, most often first
	// (ARIA combobox, list popup, as in TagInput.svelte). A pick adds the item at
	// once, after the amount typed in front of it.
	let suggestOpen = $state(false);
	let suggestActive = $state(-1);
	const suggestions = $derived(matchItems(data.frequent ?? [], newItem));
	const suggestShown = $derived(suggestOpen && !adding && suggestions.names.length > 0);

	function closeSuggestions(): void {
		suggestOpen = false;
		suggestActive = -1;
	}

	function pickSuggestion(name: string): void {
		newItem = suggestions.prefix + name;
		void addItem();
	}

	function addKeydown(event: KeyboardEvent): void {
		if (event.isComposing) return;
		const count = suggestions.names.length;
		if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && count > 0) {
			event.preventDefault();
			if (!suggestShown) {
				suggestOpen = true;
				suggestActive = event.key === 'ArrowDown' ? 0 : count - 1;
				return;
			}
			suggestActive = (suggestActive + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
		} else if (event.key === 'Enter' && suggestShown && suggestActive >= 0) {
			event.preventDefault();
			pickSuggestion(suggestions.names[suggestActive]!);
		} else if (event.key === 'Escape' && suggestShown) {
			event.preventDefault();
			closeSuggestions();
		}
	}

	async function clearAll(): Promise<void> {
		if (!confirmClear) {
			confirmClear = true;
			return;
		}
		confirmClear = false;
		await run({ op: 'clear' });
	}

	async function copyList(): Promise<void> {
		const text = exportGroceryList(toBuy, 'grouped', { locale: list.locale, includeChecked: false });
		try {
			await navigator.clipboard.writeText(text);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			errorMessage = t().list.copyBlocked;
		}
	}

	function setGrouping(next: ListGrouping): void {
		grouping = next;
		try {
			localStorage.setItem(GROUPING_STORAGE_KEY, next);
		} catch {
			// Storage blocked: the choice lasts for this page only.
		}
	}

	function itemSourceParts(item: GroceryListData['items'][number]) {
		return sourceParts(item.sources, t().list.addedByHandLower, list.recipeSlugs);
	}

	onMount(() => {
		// Stored state loads after mount, so the server HTML matches the first render.
		try {
			grouping = parseGrouping(localStorage.getItem(GROUPING_STORAGE_KEY));
		} catch {
			// Storage blocked: keep the default.
		}
		pending = readQueue(storage());
		void flush();

		// Another tab changed the queue.
		const onStorage = (event: StorageEvent) => {
			if (event.key === QUEUE_STORAGE_KEY) pending = readQueue(storage());
		};
		const onOnline = () => void flush();
		const onOffline = () => (reachable = false);
		window.addEventListener('storage', onStorage);
		window.addEventListener('online', onOnline);
		window.addEventListener('offline', onOffline);

		// Live updates from other devices (SSE). EventSource reconnects by itself.
		const source = new EventSource('/api/list/events');
		const onRevision = async (event: MessageEvent<string>) => {
			live = 'live';
			reachable = true;
			// Saved check-offs go first, so the reloaded list already has them.
			await flush();
			try {
				const { revision } = JSON.parse(event.data) as { revision: number };
				if (revision !== serverList.revision) void invalidate('dishdown:list');
			} catch {
				void invalidate('dishdown:list');
			}
		};
		source.addEventListener('hello', onRevision);
		source.addEventListener('change', onRevision);
		// An error means the connection is down now. EventSource keeps retrying,
		// and the next `hello` sets the badge back to Live.
		source.onerror = () => {
			live = 'offline';
		};
		return () => {
			source.close();
			window.removeEventListener('storage', onStorage);
			window.removeEventListener('online', onOnline);
			window.removeEventListener('offline', onOffline);
			clearTimeout(undoTimer);
		};
	});
</script>

<svelte:head>
	<title>{t().list.pageTitle} · Dishdown: Redom Kitchen</title>
</svelte:head>

<div class="page">
	<header class="head">
		<div>
			<h1>{t().list.pageTitle}</h1>
			<p class="summary" aria-live="polite">
				{#if list.items.length === 0}
					{t().list.empty}
				{:else}
					{t().list.summary(remaining, checkedCount)}
				{/if}
				<span class="live" data-state={status} title={t().list.liveHint}>
					{status === 'live' ? t().list.live : status === 'connecting' ? t().list.connecting : t().list.offline}
				</span>
			</p>
		</div>
		{#if list.items.length > 0}
			<div class="head-actions">
				<button type="button" class="btn" onclick={copyList}>
					<Icon name={copied ? 'check' : 'copy'} />
					{copied ? t().list.copied : t().list.copy}
				</button>
			</div>
		{/if}
	</header>

	<form class="add" onsubmit={addItem}>
		<label class="visually-hidden" for="new-item">{t().list.addItem}</label>
		<div class="combo">
			<input
				id="new-item"
				type="text"
				role="combobox"
				aria-autocomplete="list"
				aria-expanded={suggestShown}
				aria-controls="new-item-list"
				aria-activedescendant={suggestShown && suggestActive >= 0 ? `new-item-opt-${suggestActive}` : undefined}
				lang={list.locale}
				placeholder={t().list.addItemPlaceholder}
				autocomplete="off"
				maxlength="500"
				bind:value={newItem}
				oninput={() => {
					suggestOpen = true;
					suggestActive = -1;
				}}
				onfocus={() => (suggestOpen = true)}
				onblur={closeSuggestions}
				onkeydown={addKeydown}
			/>
			{#if suggestShown}
				<ul class="suggestions" id="new-item-list" role="listbox" aria-label={t().list.itemSuggestions} lang={list.locale}>
					{#each suggestions.names as name, i (name)}
						<!-- mousedown, not click: a click would blur the input first and close the list. -->
						<li
							id={`new-item-opt-${i}`}
							role="option"
							aria-selected={i === suggestActive}
							class:active={i === suggestActive}
							onmousedown={(event) => {
								event.preventDefault();
								pickSuggestion(name);
							}}
						>
							{#if suggestions.prefix}<span class="muted">{suggestions.prefix.trim()}</span>{/if}
							{name}
						</li>
					{/each}
				</ul>
			{/if}
		</div>
		<button type="submit" class="btn primary" disabled={adding || newItem.trim() === ''}>
			<Icon name="plus" /> {t().list.add}
		</button>
	</form>

	{#if errorMessage}
		<p class="error" role="alert">{errorMessage}</p>
	{/if}
	{#if pending.length > 0 && !flushing}
		<p class="pending" role="status">{t().list.pending(pending.length)}</p>
	{/if}

	{#if list.items.length > 0}
		<div class="toolbar">
			<div class="segmented" role="group" aria-label={t().list.groupBy}>
				<button type="button" class="btn" aria-pressed={grouping === 'category'} onclick={() => setGrouping('category')}>
					{t().list.byAisle}
				</button>
				<button type="button" class="btn" aria-pressed={grouping === 'recipe'} onclick={() => setGrouping('recipe')}>
					{t().list.byRecipe}
				</button>
			</div>
			<div class="bulk">
				{#if checkedCount > 0}
					<button type="button" class="link-btn" onclick={() => run({ op: 'removeChecked' })}>{t().list.removeChecked}</button>
					<button type="button" class="link-btn" onclick={() => run({ op: 'checkAll', checked: false })}>{t().list.uncheckAll}</button>
				{/if}
				<button type="button" class="link-btn danger" onclick={clearAll} onblur={() => (confirmClear = false)}>
					{confirmClear ? t().list.clearConfirm : t().list.clear}
				</button>
			</div>
		</div>

		{#each groups as group (group.name)}
			<section class="group" aria-label={group.name || t().list.addedByHand}>
				<h2 lang={grouping === 'category' ? list.locale : undefined}>
					{#if grouping === 'recipe' && group.name === ''}
						<span lang={currentLanguage()}>{t().list.addedByHand}</span>
					{:else}
						{@const href = grouping === 'recipe' ? groupHref(group.name, group.items, list.recipeSlugs) : null}
						{#if href}
							<a {href} target="_blank" rel="noopener" lang={list.locale} title={t().list.opensInNewTab}>{group.name}</a>
						{:else}
							{group.name}
						{/if}
					{/if}
					<span class="count">{group.items.filter((i) => !i.checked).length}</span>
				</h2>
				<ul>
					{#each group.items as item (item.key)}
						{@const amount = formatGroceryAmount(item.quantity, item.unit, list.locale)}
						<li class:checked={item.checked}>
							<label>
								<input
									type="checkbox"
									checked={item.checked}
									onchange={(e) => setChecked(item.key, e.currentTarget.checked)}
								/>
								<span class="text">
									<span class="name" lang={list.locale}>{capitalizeFirst(item.name)}</span>
									{#if amount}<span class="amount" lang={list.locale}>{amount}</span>{/if}
									{#if item.pantry?.buyAnyway}
										<span class="badge">{t().list.inPantry}</span>
									{:else if item.pantry?.state === 'partial'}
										<span class="badge">{t().list.partInPantry}</span>
									{/if}
									{#if item.pantry?.unitWarning && !item.pantry.buyAnyway}
										<span class="badge warn">{t().list.unitsDiffer}</span>
									{/if}
									{#if grouping === 'category'}
										<span class="sources">
											{#each itemSourceParts(item) as part, i}
												{#if i > 0}{' · '}{/if}
												{#if part.href}
													<a
														href={part.href}
														target="_blank"
														rel="noopener"
														lang={list.locale}
														title={t().list.opensInNewTab}>{part.label}</a
													>
												{:else}
													{part.label}
												{/if}
											{/each}
										</span>
									{/if}
								</span>
							</label>
							{#if !item.pantry}
								<button
									type="button"
									class="icon-btn row-action"
									aria-label={t().list.addToPantryItem(item.name)}
									title={t().list.addToPantry}
									onclick={() => run({ op: 'pantryAdd', key: item.key })}
								>
									<Icon name="jar" />
								</button>
							{:else if item.pantry.buyAnyway}
								<button
									type="button"
									class="icon-btn row-action"
									aria-label={t().list.backToPantryItem(item.name)}
									title={t().list.backToPantry}
									onclick={() => run({ op: 'buyAnyway', key: item.key, on: false })}
								>
									<Icon name="jar" />
								</button>
							{/if}
							<button
								type="button"
								class="icon-btn remove"
								aria-label={t().list.removeItem(item.name)}
								title={t().list.removeFromList}
								onclick={() => run({ op: 'remove', key: item.key })}
							>
								<Icon name="close" />
							</button>
						</li>
					{/each}
				</ul>
			</section>
		{/each}

		{#if inPantry.length > 0}
			<details class="group pantry">
				<summary>{t().list.inPantryGroup(inPantry.length)}</summary>
				{#if pantryAsk}
					{@const ask = pantryAsk}
					<div class="pantry-ask" role="group" aria-labelledby="pantry-ask-title">
						<p id="pantry-ask-title">{t().list.pantryWhich(capitalizeFirst(ask.name))}</p>
						<ul>
							{#each ask.choices as choice (choice.index)}
								<li>
									<button type="button" class="btn choice" lang={list.locale} onclick={() => removeFromPantry(ask.key, ask.name, choice)}>
										{choice.text}
									</button>
								</li>
							{/each}
						</ul>
						<button type="button" class="link-btn" onclick={() => (pantryAsk = null)}>{t().common.cancel}</button>
					</div>
				{/if}
				<ul>
					{#each inPantry as item (item.key)}
						{@const amount = formatGroceryAmount(item.quantity, item.unit, list.locale)}
						<li class="pantry-row">
							<span class="text">
								<span class="name" lang={list.locale}>{capitalizeFirst(item.name)}</span>
								{#if amount}<span class="amount" lang={list.locale}>{amount}</span>{/if}
								{#if item.pantry?.unitWarning}<span class="badge warn">{t().list.unitsDiffer}</span>{/if}
							</span>
							<span class="pantry-actions">
								<button type="button" class="link-btn" onclick={() => run({ op: 'buyAnyway', key: item.key, on: true })}>
									{t().list.buyAnyway}
								</button>
								<button type="button" class="link-btn" onclick={() => removeFromPantry(item.key, item.name)}>
									{t().list.removeFromPantry}
								</button>
							</span>
						</li>
					{/each}
				</ul>
			</details>
		{/if}
	{:else}
		<div class="empty">
			<Icon name="cart" />
			<p>{@html t().list.emptyHelpHtml}</p>
			<a class="btn" href="/">{t().list.browse}</a>
		</div>
	{/if}

	{#if list.plan.meals > 0}
		<section class="recipes" aria-labelledby="plan-title">
			<h2 id="plan-title">{t().list.fromPlan}</h2>
			<p class="plan-line">
				<a href={list.plan.from ? `/plan?week=${list.plan.from}` : '/plan'}>{t().list.plannedMeals(list.plan.meals)}</a>
				{#if list.plan.from && list.plan.to}
					<span class="muted"
						>· {formatPlanDate(list.plan.from, currentLanguage())}{#if list.plan.to !== list.plan.from}&nbsp;– {formatPlanDate(
								list.plan.to,
								currentLanguage()
							)}{/if}</span
					>
				{/if}
				<button type="button" class="link-btn" onclick={() => run({ op: 'removePlan' })}>{t().list.remove}</button>
			</p>
		</section>
	{/if}

	{#if list.recipes.length > 0}
		<section class="recipes" aria-labelledby="recipes-title">
			<h2 id="recipes-title">{t().list.recipesOnList}</h2>
			<ul>
				{#each list.recipes as r (r.path)}
					<li>
						{#if r.slug}
							<a
								href={r.scale === 1 ? `/recipes/${r.slug}` : `/recipes/${r.slug}?scale=${r.scale}`}
								target="_blank"
								rel="noopener"
								lang={list.locale}
								title={t().list.opensInNewTab}>{r.title}</a
							>
						{:else}
							<span lang={list.locale}>{r.title}</span> <span class="muted">{t().list.missingNote}</span>
						{/if}
						{#if r.scale !== 1}<span class="muted">{formatScaleLabel(r.scale, currentLanguage())}</span>{/if}
						<span class="muted">· {t().list.items(r.keys.length)}</span>
						<button
							type="button"
							class="link-btn"
							aria-label={t().list.removeRecipe(r.title)}
							onclick={() => run({ op: 'removeRecipe', path: r.path })}
						>
							{t().list.remove}
						</button>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</div>

{#if undoable}
	<Toast message={removedText(undoable.removed)} actionLabel={t().list.undo} onaction={undoRemoval} />
{/if}

<style>
	.page {
		max-width: 44rem;
		margin: 0 auto;
		padding: 1.5rem var(--gutter) 2rem;
	}

	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 1rem;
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

	.add {
		display: flex;
		gap: 0.5rem;
		margin: 1.25rem 0 0.75rem;
	}

	.add .combo {
		position: relative;
		flex: 1;
		min-width: 0;
	}

	.add input {
		width: 100%;
	}

	.suggestions {
		position: absolute;
		z-index: 30;
		top: calc(100% + 0.25rem);
		left: 0;
		right: 0;
		margin: 0;
		padding: 0.25rem;
		list-style: none;
		max-height: 18rem;
		overflow-y: auto;
		background: var(--surface);
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
		box-shadow: var(--shadow-l);
	}

	.suggestions li {
		padding: 0.5rem 0.6rem;
		border-radius: var(--radius-s);
		cursor: pointer;
	}

	.suggestions li:hover,
	.suggestions li.active {
		background: var(--accent-soft);
	}

	/* eInk: --accent-soft is white, so the highlighted row needs another mark. */
	.suggestions li.active {
		outline: 1px solid var(--border-strong);
		text-decoration: underline;
	}

	.suggestions .muted {
		color: var(--text-muted);
	}

	.pending {
		margin: 0 0 0.75rem;
		padding: 0.6rem 0.9rem;
		border-radius: var(--radius);
		background: var(--warn-soft);
		color: var(--warn);
		font-weight: 550;
	}

	.error {
		margin: 0 0 0.75rem;
		padding: 0.6rem 0.9rem;
		border-radius: var(--radius);
		background: var(--done-soft);
		color: var(--done);
		font-weight: 550;
	}

	.toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
		margin: 0.5rem 0 1rem;
	}

	.segmented {
		display: inline-flex;
		gap: 0.25rem;
	}

	.segmented .btn {
		min-height: 2.25rem;
		padding: 0.3rem 0.85rem;
		font-size: 0.9rem;
	}

	.bulk {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 0.75rem;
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

	.link-btn.danger {
		color: var(--done);
	}

	.group {
		margin-bottom: 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
		overflow: hidden;
	}

	.group h2 {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		margin: 0;
		padding: 0.7rem 1rem 0.5rem;
		font-size: 0.8rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-muted);
		background: var(--surface-2);
	}

	.count {
		font-variant-numeric: tabular-nums;
		letter-spacing: 0;
	}

	.group ul,
	.recipes ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.group li {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding-right: 0.5rem;
		border-top: 1px solid var(--border);
	}

	.group li:first-child {
		border-top: 0;
	}

	.group label {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 0.85rem;
		padding: 0.7rem 0 0.7rem 1rem;
		cursor: pointer;
	}

	.group input[type='checkbox'] {
		width: 1.4rem;
		height: 1.4rem;
		flex: none;
		accent-color: var(--herb);
	}

	.text {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.1rem 0.6rem;
		min-width: 0;
	}

	.name {
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.amount {
		color: var(--accent);
		font-weight: 650;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.sources {
		flex-basis: 100%;
		font-size: 0.8rem;
		color: var(--text-muted);
		overflow-wrap: anywhere;
	}

	.sources a,
	.group h2 a {
		color: inherit;
		text-decoration: underline;
		text-decoration-color: color-mix(in srgb, currentColor 40%, transparent);
		text-underline-offset: 0.15em;
	}

	.sources a:hover,
	.group h2 a:hover {
		color: var(--text);
		text-decoration-color: currentColor;
	}

	.checked .name,
	.checked .amount {
		color: var(--text-muted);
		text-decoration: line-through;
		font-weight: 500;
	}

	.remove {
		width: 2.25rem;
		height: 2.25rem;
		border-color: transparent;
		background: none;
		color: var(--text-muted);
	}

	.remove:hover {
		color: var(--done);
		background: var(--done-soft);
	}

	/* The pantry (#33). */
	.row-action {
		width: 2.25rem;
		height: 2.25rem;
		flex: none;
		border-color: transparent;
		background: none;
		color: var(--text-muted);
	}

	.row-action:hover {
		color: var(--accent);
		background: var(--accent-soft);
	}

	.badge {
		padding: 0.05rem 0.5rem;
		border-radius: 999px;
		font-size: 0.75rem;
		font-weight: 600;
		background: var(--herb-soft);
		color: var(--herb);
		white-space: nowrap;
	}

	.badge.warn {
		background: var(--warn-soft);
		color: var(--warn);
	}

	.pantry summary {
		padding: 0.7rem 1rem 0.5rem;
		font-size: 0.8rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-muted);
		background: var(--surface-2);
		cursor: pointer;
	}

	.pantry-row {
		flex-wrap: wrap;
		padding: 0.6rem 0.5rem 0.6rem 1rem;
	}

	.pantry-row .text {
		flex: 1 1 12rem;
	}

	.pantry-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 0.75rem;
	}

	.pantry-ask {
		padding: 0.75rem 1rem;
		border-top: 1px solid var(--border);
		background: var(--warn-soft);
	}

	.pantry-ask p {
		margin: 0 0 0.5rem;
		font-weight: 550;
	}

	.pantry-ask ul {
		display: grid;
		gap: 0.4rem;
		margin-bottom: 0.4rem;
	}

	.pantry-ask li {
		border-top: 0;
		padding: 0;
	}

	.choice {
		max-width: 100%;
		font-family: var(--font-mono);
		font-size: 0.875rem;
		text-align: left;
		white-space: normal;
		overflow-wrap: anywhere;
	}

	.empty {
		display: grid;
		justify-items: center;
		gap: 0.75rem;
		margin-top: 2.5rem;
		padding: 2rem 1rem;
		text-align: center;
		color: var(--text-muted);
		border: 1px dashed var(--border-strong);
		border-radius: var(--radius-l);
	}

	.empty :global(svg) {
		width: 2.5rem;
		height: 2.5rem;
		color: var(--accent);
	}

	.empty p {
		margin: 0;
		max-width: 26rem;
	}

	.recipes {
		margin-top: 1.75rem;
	}

	.recipes h2 {
		font-size: 1.05rem;
		margin: 0 0 0.5rem;
	}

	.recipes li {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.35rem;
		padding: 0.35rem 0;
	}

	.plan-line {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.35rem;
		margin: 0;
	}

	.muted {
		color: var(--text-muted);
		font-size: 0.9rem;
	}

	@media (max-width: 30rem) {
		.head-actions .btn {
			padding: 0.4rem 0.7rem;
		}
	}
</style>
