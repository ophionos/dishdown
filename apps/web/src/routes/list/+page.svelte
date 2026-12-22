<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { capitalizeFirst, exportGroceryList, groupGroceryItems } from '@dishdown/core';
	import type { ArrangeShops, GroceryListData, ListAnswer, ListOp, PantryChoice } from '#lib/grocery-types.ts';
	import {
		GROUPING_STORAGE_KEY,
		isPantryCovered,
		itemsAtShop,
		itemsToBuy,
		ListRequestError,
		parseGrouping,
		postListOp,
		SHOP_STORAGE_KEY,
		shopView,
		uncheckedFirst,
		type ListGrouping
	} from '#lib/client/grocery-client.ts';
	import {
		QUEUE_STORAGE_KEYS,
		applyPending,
		currentQueue,
		enqueueAdd,
		enqueueCheck,
		exclusive,
		flushQueue,
		isCheck,
		isPlanRange,
		pendingAdds,
		pendingChecks,
		pendingPlanRanges,
		pendingRecipes,
		readQueue,
		removePending,
		removeSent,
		sendPendingOp,
		singleFlight,
		writeQueue,
		type PendingOp
	} from '#lib/client/list-queue.ts';
	import { enqueuePantryAdd, isPantryOpEntry, pendingPantryAdds, removePantryEntry } from '#lib/client/pantry-queue.ts';
	import { isPlanOpEntry } from '#lib/client/plan-queue.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { newestOf } from '#lib/client/newest.ts';
	import { retryKey, type RetryKey } from '#lib/client/retry-key.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import { UNDO_VISIBLE_MS, isRemoval, removedWhat, type Removed } from '#lib/client/list-undo.ts';
	import { can } from '#lib/client/role.svelte.ts';
	import Icon from '#lib/components/Icon.svelte';
	import ListAddField from '#lib/components/ListAddField.svelte';
	import ListAddedOffline from '#lib/components/ListAddedOffline.svelte';
	import ListArrange from '#lib/components/ListArrange.svelte';
	import ListGroup from '#lib/components/ListGroup.svelte';
	import ListPantry from '#lib/components/ListPantry.svelte';
	import ShareLinks from '#lib/components/ShareLinks.svelte';
	import ListRecipes from '#lib/components/ListRecipes.svelte';
	import Toast from '#lib/components/Toast.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// The load data (SSR, invalidate, or the service worker's cache when
	// offline), or the list the last POST answered with while that is newer: a
	// load started by an SSE event can finish after the POST (newestOf).
	let posted = $state<GroceryListData | null>(null);
	const serverList = $derived(newestOf(data.list, posted));
	// Check-offs and offline adds (typed items #112, recipes and planned days #135)
	// not on the server yet. They load after mount (hydration).
	let pending = $state<PendingOp[]>([]);
	// What the page shows: the server's list with the pending check-offs on top.
	const list = $derived(applyPending(serverList, pending));
	const queuedAdds = $derived(pendingAdds(pending));
	const queuedRecipes = $derived(pendingRecipes(pending));
	const queuedRanges = $derived(pendingPlanRanges(pending));
	const queuedPantry = $derived(pendingPantryAdds(pending));
	const queuedChecks = $derived(pendingChecks(pending).length);

	let grouping = $state<ListGrouping>('category');
	let errorMessage = $state('');
	let confirmClear = $state(false);
	// "Arrange aisles" (#145): the groups give way to the arrange form.
	let arranging = $state(false);
	let arrangeBusy = $state(false);

	async function saveOrder(order: string[], shops: ArrangeShops | null): Promise<void> {
		arrangeBusy = true;
		const answer = await run(shops ? { op: 'arrangeAisles', order, ...shops } : { op: 'arrangeAisles', order });
		arrangeBusy = false;
		if (answer) arranging = false;
	}
	let copied = $state(false);
	let live = $state<'connecting' | 'live' | 'offline'>('connecting');
	// False after a request failed for lack of a connection, until one succeeds.
	let reachable = $state(true);
	let flushing = $state(false);

	const status = $derived(reachable ? live : 'offline');

	// The offline error goes when the connection returns; the typed text stays (#96).
	$effect(() => {
		if (status === 'live' && errorMessage === t().list.offlineAction) errorMessage = '';
	});
	// The pantry (#33): covered items leave the aisles for their own group; a
	// partly covered item stays with the amount left to buy.
	// Shops (#138): the page shows one shop's items, or all; the choice is kept per device.
	let storedShop = $state<string | null>(null);
	const shops = $derived(list.shops ?? []);
	const shop = $derived(shopView(shops, storedShop));
	const shown = $derived(itemsAtShop(list.items, shop));
	const toBuy = $derived(itemsToBuy(shown));
	const inPantry = $derived(shown.filter(isPantryCovered));
	const remaining = $derived(toBuy.filter((i) => !i.checked).length);
	const checkedCount = $derived(toBuy.length - remaining);
	// "Add checked to pantry" (#113): only for checked items that the pantry does not match yet.
	const checkedNotInPantry = $derived(shown.some((i) => i.checked && !i.pantry));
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

	/** The queue as stored now: every change starts from it, never from `pending` (#186, `currentQueue`). */
	function queued(): PendingOp[] {
		return currentQueue(storage(), pending);
	}

	function setPending(next: PendingOp[]): void {
		pending = next;
		writeQueue(storage(), next);
	}

	// Sends the queue. One flush at a time; a second call waits for the running
	// one. Ops queued during a flush go in the next round.
	const flush = singleFlight(() =>
		exclusive(async () => {
		flushing = true;
		try {
			while (true) {
				// Another page or tab may have sent some already.
				const store = storage();
				if (store) pending = readQueue(store);
				if (pending.length === 0) break;
				const seq = ++requestSeq;
				const result = await flushQueue(pending, (p) => sendPendingOp(p));
				if (result.list && seq === requestSeq) posted = result.list;
				setPending(removeSent(queued(), result.done));
				// A planned range or a plan change answers no list: load the list again.
				if (result.done.some((p) => isPlanRange(p) || isPlanOpEntry(p) || isPantryOpEntry(p))) void invalidate('dishdown:list');
				const refusedPlan = result.refused.filter(isPlanOpEntry).length;
				const refusedPantry = result.refused.filter(isPantryOpEntry).length;
				const refusedAdds = result.refused.filter((p) => !isCheck(p) && !isPlanOpEntry(p) && !isPantryOpEntry(p)).length;
				const messages = [
					refusedAdds > 0 ? t().list.refusedAdd(refusedAdds) : '',
					refusedPlan > 0 ? t().plan.refusedChanges(refusedPlan) : '',
					refusedPantry > 0 ? t().pantry.refusedChanges(refusedPantry) : '',
					refusedAdds + refusedPlan + refusedPantry === 0 && result.refused.length > 0 ? t().list.refusedCheck : ''
				].filter(Boolean);
				if (messages.length > 0) errorMessage = messages.join(' ');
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

	// One request id per manual add, kept for its retries (#lib/request-id.ts).
	const addKey = retryKey();

	// The last removal that can be undone, on this device. Not stored: a reload drops it.
	let undoable = $state<{ id: string; removed: Removed } | null>(null);
	let undoTimer: ReturnType<typeof setTimeout> | undefined;

	// After "Add checked to pantry" (#113): the keys it added, which the toast offers to remove.
	let pantryOffer = $state<string[] | null>(null);

	function closeUndo(): void {
		clearTimeout(undoTimer);
		undoable = null;
	}

	function offerUndo(id: string, removed: Removed): void {
		clearTimeout(undoTimer);
		pantryOffer = null;
		undoable = { id, removed };
		undoTimer = setTimeout(() => (undoable = null), UNDO_VISIBLE_MS);
	}

	async function addCheckedToPantry(): Promise<void> {
		const answer = await run({ op: 'pantryAddChecked' });
		if (!answer?.pantryAdded?.length) return;
		closeUndo();
		pantryOffer = answer.pantryAdded;
		undoTimer = setTimeout(() => (pantryOffer = null), UNDO_VISIBLE_MS);
	}

	async function removeAddedToPantry(): Promise<void> {
		const keys = pantryOffer;
		if (!keys) return;
		clearTimeout(undoTimer);
		pantryOffer = null;
		// The normal removal: its answer offers Undo.
		await run({ op: 'removeChecked', keys });
	}

	function removedText(r: Removed): string {
		switch (r.kind) {
			case 'item':
				// As the row shows it (#96).
				return t().list.removedItem(capitalizeFirst(r.name));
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
		// "Add to pantry" waits on the device when the server does not answer (#136).
		if (op.op === 'pantryAdd' && !reachable && queuePantryAdd(op.key)) return null;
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
				if (op.op === 'pantryAdd' && queuePantryAdd(op.key)) return null;
				errorMessage = t().list.offlineAction;
				return null;
			}
			key?.settle();
			errorMessage = errorText(currentLanguage(), e);
			await invalidate('dishdown:list');
			return null;
		}
	}

	/** Queues the list's "Add to pantry" of an item (#136); false when the item is not on the page. */
	function queuePantryAdd(key: string): boolean {
		const item = list.items.find((i) => i.key === key);
		if (!item) return false;
		setPending(enqueuePantryAdd(queued(), key, item.name));
		void flush();
		return true;
	}

	/** "Remove from pantry". Several matching pantry.md lines: the answer lists them and the page asks. */
	async function removeFromPantry(key: string, name: string, line?: PantryChoice): Promise<void> {
		pantryAsk = null;
		const answer = await run(line ? { op: 'pantryRemove', key, line } : { op: 'pantryRemove', key });
		if (answer?.pantryChoices?.length) pantryAsk = { key, name, choices: answer.pantryChoices };
	}

	function setChecked(key: string, checked: boolean): void {
		errorMessage = '';
		setPending(enqueueCheck(queued(), key, checked));
		void flush();
	}

	/**
	 * The add field (ListAddField): the text is trimmed and not empty. True when
	 * the server took it or the add went into the queue (#112); false keeps the text.
	 */
	async function addItem(text: string): Promise<boolean> {
		const requestId = addKey.idFor(text);
		if (reachable) {
			if ((await run({ op: 'add', text, requestId }, addKey)) !== null) return true;
			// Refused (a reason is shown), not offline: the text stays to fix.
			if (reachable) return false;
		}
		// No connection, or no answer: the server may have applied it, and the
		// queue sends it again with the same id, which the server then skips.
		setPending(enqueueAdd(queued(), text, requestId));
		addKey.settle();
		if (errorMessage === t().list.offlineAction) errorMessage = '';
		void flush();
		return true;
	}

	/** Remove in "Added offline": the id of a typed item, a recipe or a planned range. */
	function cancelPending(id: string): void {
		setPending(removePantryEntry(removePending(queued(), id), id));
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

	function setShop(next: string): void {
		storedShop = next === '' ? null : next;
		try {
			if (storedShop === null) localStorage.removeItem(SHOP_STORAGE_KEY);
			else localStorage.setItem(SHOP_STORAGE_KEY, storedShop);
		} catch {
			// Storage blocked: the choice lasts for this page only.
		}
	}

	/** "Remove checked": with a shop shown, only that shop's checked items. */
	function removeChecked(): void {
		void run(shop === null ? { op: 'removeChecked' } : { op: 'removeChecked', keys: shown.filter((i) => i.checked).map((i) => i.key) });
	}

	function setGrouping(next: ListGrouping): void {
		grouping = next;
		try {
			localStorage.setItem(GROUPING_STORAGE_KEY, next);
		} catch {
			// Storage blocked: the choice lasts for this page only.
		}
	}

	onMount(() => {
		// Stored state loads after mount, so the server HTML matches the first render.
		try {
			grouping = parseGrouping(localStorage.getItem(GROUPING_STORAGE_KEY));
			storedShop = localStorage.getItem(SHOP_STORAGE_KEY);
		} catch {
			// Storage blocked: keep the default.
		}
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
		{#if list.items.length > 0 || (data.features.share && can.change)}
			<div class="head-actions">
				<!-- A list link can be made for an empty list: the household fills it later. -->
				{#if data.features.share && can.change}<ShareLinks kind="list" links={data.shares} {shops} />{/if}
				{#if list.items.length > 0}
					<button type="button" class="btn" onclick={copyList}>
						<Icon name={copied ? 'check' : 'copy'} />
						{copied ? t().list.copied : t().list.copy}
					</button>
				{/if}
			</div>
		{/if}
	</header>

	{#if can.change}<ListAddField frequent={data.frequent ?? []} locale={list.locale} onadd={addItem} />{/if}

	{#if errorMessage}
		<p class="error" role="alert">{errorMessage}</p>
	{/if}
	{#if queuedChecks > 0 && !flushing}
		<p class="pending" role="status">{t().list.pending(queuedChecks)}</p>
	{/if}

	{#if queuedAdds.length > 0 || queuedRecipes.length > 0 || queuedRanges.length > 0 || queuedPantry.length > 0}
		<ListAddedOffline
			adds={queuedAdds}
			pantry={queuedPantry}
			recipes={queuedRecipes}
			ranges={queuedRanges}
			locale={list.locale}
			sending={flushing}
			oncancel={cancelPending}
		/>
	{/if}

	{#if list.items.length > 0}
		{#if shops.length > 1}
			<label class="shop-filter">
				<span>{t().list.shopFilter}</span>
				<select value={shop ?? ''} onchange={(e) => setShop(e.currentTarget.value)}>
					<option value="">{t().list.allShops}</option>
					{#each shops as s (s)}
						<option value={s}>{s}</option>
					{/each}
				</select>
			</label>
		{/if}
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
				{#if can.change}
					{#if checkedCount > 0}
						<button type="button" class="link-btn" onclick={removeChecked}>{t().list.removeChecked}</button>
						{#if data.features.pantry && checkedNotInPantry}
							<button type="button" class="link-btn" onclick={addCheckedToPantry}>{t().list.addCheckedToPantry}</button>
						{/if}
						<button type="button" class="link-btn" onclick={() => run({ op: 'checkAll', checked: false })}>{t().list.uncheckAll}</button>
					{/if}
					{#if grouping === 'category' && !arranging}
						<button type="button" class="link-btn" onclick={() => (arranging = true)}>{t().list.arrangeAisles}</button>
					{/if}
					<button type="button" class="link-btn danger" onclick={clearAll} onblur={() => (confirmClear = false)}>
						{confirmClear ? t().list.clearConfirm : t().list.clear}
					</button>
				{/if}
			</div>
		</div>

		{#if arranging && grouping === 'category'}
			<ListArrange
				aisles={list.aisles ?? []}
				shops={list.shops ?? []}
				aisleShops={list.aisleShops ?? {}}
				locale={list.locale}
				busy={arrangeBusy}
				onsave={saveOrder}
				oncancel={() => (arranging = false)}
			/>
		{/if}

		{#each groups as group (group.name)}
			<ListGroup
				name={group.name}
				items={group.items}
				{grouping}
				locale={list.locale}
				recipeSlugs={list.recipeSlugs}
				aisles={list.aisles ?? []}
				{shops}
				densities={list.densities ?? {}}
				onchecked={setChecked}
				{run}
			/>
		{/each}

		{#if shop !== null && shown.length === 0}
			<p class="shop-empty">{t().list.noItemsInShop(shop)}</p>
		{/if}

		{#if data.features.pantry && inPantry.length > 0}
			<ListPantry
				items={inPantry}
				locale={list.locale}
				densities={list.densities ?? {}}
				ask={pantryAsk}
				oncancelask={() => (pantryAsk = null)}
				onremove={removeFromPantry}
				{run}
			/>
		{/if}
	{:else}
		<div class="empty">
			<Icon name="cart" />
			{#if can.change}<p>{@html t().list.emptyHelpHtml}</p>{:else}<p>{t().list.emptyReadOnly}</p>{/if}
			<a class="btn" href="/">{t().list.browse}</a>
		</div>
	{/if}

	<ListRecipes plan={list.plan} recipes={list.recipes} locale={list.locale} {run} />
</div>

{#if undoable}
	<Toast message={removedText(undoable.removed)} actionLabel={t().list.undo} onaction={undoRemoval} />
{:else if pantryOffer}
	<Toast
		message={t().list.addedToPantry(pantryOffer.length)}
		actionLabel={t().list.removeFromList}
		onaction={removeAddedToPantry}
	/>
{/if}

<style>
	/* Shops (#138). */
	.shop-filter {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.3rem 0.6rem;
		margin-bottom: 0.75rem;
		font-size: 0.9rem;
		font-weight: 600;
	}

	.shop-filter select {
		flex: 0 1 16rem;
		min-width: 0;
	}

	.shop-empty {
		color: var(--text-muted);
	}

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

	/* The groups, the pantry, the add field and the recipes on the list have
	   their own components (ListGroup, ListPantry, ListAddField, ListRecipes). */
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

	@media (max-width: 30rem) {
		.head-actions .btn {
			padding: 0.4rem 0.7rem;
		}
	}
</style>
