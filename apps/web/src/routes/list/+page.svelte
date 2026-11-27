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
	import type { GroceryListData, ListOp } from '#lib/grocery-types.ts';
	import {
		GROUPING_STORAGE_KEY,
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
	import { formatScaleLabel } from '#lib/client/scale.ts';
	import { newestOf } from '#lib/client/newest.ts';
	import { retryKey, type RetryKey } from '#lib/client/retry-key.ts';
	import Icon from '#lib/components/Icon.svelte';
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
	const remaining = $derived(list.items.filter((i) => !i.checked).length);
	const checkedCount = $derived(list.items.length - remaining);
	const groups = $derived(
		groupGroceryItems(list.items, grouping, list.locale).map((g) => ({ ...g, items: uncheckedFirst(g.items) }))
	);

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
				if (result.refused > 0) errorMessage = 'The server refused a saved check-off. It was dropped.';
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

	/** `key`: the retry key of an add; settled once the server answered. */
	async function run(op: ListOp, key?: RetryKey): Promise<boolean> {
		errorMessage = '';
		// Send saved check-offs first, so "Remove checked" and "Uncheck all" see them.
		await flush();
		const seq = ++requestSeq;
		try {
			const next = await postListOp(op);
			key?.settle();
			if (seq === requestSeq) posted = next;
			reachable = true;
			return true;
		} catch (e) {
			if (e instanceof ListRequestError && e.status === 0) {
				// No answer: the server may have applied it. A retry keeps the id.
				reachable = false;
				errorMessage = 'You are offline, or the server did not answer. Check-offs are saved on this device; other changes need a connection.';
				return false;
			}
			key?.settle();
			errorMessage = e instanceof Error ? e.message : String(e);
			await invalidate('dishdown:list');
			return false;
		}
	}

	function setChecked(key: string, checked: boolean): void {
		errorMessage = '';
		setPending(enqueueCheck(pending, key, checked));
		void flush();
	}

	async function addItem(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const text = newItem.trim();
		if (!text || adding) return;
		adding = true;
		try {
			if (await run({ op: 'add', text, requestId: addKey.idFor(text) }, addKey)) newItem = '';
		} finally {
			adding = false;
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
		const text = exportGroceryList(list.items, 'grouped', { locale: list.locale, includeChecked: false });
		try {
			await navigator.clipboard.writeText(text);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			errorMessage = 'The browser did not allow copying. Copying needs HTTPS or localhost.';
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

	function sourceText(item: GroceryListData['items'][number]): string {
		return item.sources.map((s) => (s.kind === 'recipe' ? s.label : 'added by hand')).join(' · ');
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
		};
	});
</script>

<svelte:head>
	<title>Shopping list · Dishdown: Redom Kitchen</title>
</svelte:head>

<div class="page">
	<header class="head">
		<div>
			<h1>Shopping list</h1>
			<p class="summary" aria-live="polite">
				{#if list.items.length === 0}
					The list is empty.
				{:else}
					{remaining} to buy{#if checkedCount > 0}, {checkedCount} in the basket{/if}.
				{/if}
				<span class="live" data-state={status} title="Changes from other devices appear here automatically.">
					{status === 'live' ? 'Live' : status === 'connecting' ? 'Connecting…' : 'Offline'}
				</span>
			</p>
		</div>
		{#if list.items.length > 0}
			<div class="head-actions">
				<button type="button" class="btn" onclick={copyList}>
					<Icon name={copied ? 'check' : 'copy'} />
					{copied ? 'Copied' : 'Copy'}
				</button>
			</div>
		{/if}
	</header>

	<form class="add" onsubmit={addItem}>
		<label class="visually-hidden" for="new-item">Add an item</label>
		<input
			id="new-item"
			type="text"
			lang={list.locale}
			placeholder="Add an item, for example “2 kg batatas”"
			autocomplete="off"
			maxlength="500"
			bind:value={newItem}
		/>
		<button type="submit" class="btn primary" disabled={adding || newItem.trim() === ''}>
			<Icon name="plus" /> Add
		</button>
	</form>

	{#if errorMessage}
		<p class="error" role="alert">{errorMessage}</p>
	{/if}
	{#if pending.length > 0 && !flushing}
		<p class="pending" role="status">
			{pending.length === 1 ? '1 check-off is' : `${pending.length} check-offs are`} saved on this device. They are
			sent when the connection returns.
		</p>
	{/if}

	{#if list.items.length > 0}
		<div class="toolbar">
			<div class="segmented" role="group" aria-label="Group by">
				<button type="button" class="btn" aria-pressed={grouping === 'category'} onclick={() => setGrouping('category')}>
					By aisle
				</button>
				<button type="button" class="btn" aria-pressed={grouping === 'recipe'} onclick={() => setGrouping('recipe')}>
					By recipe
				</button>
			</div>
			<div class="bulk">
				{#if checkedCount > 0}
					<button type="button" class="link-btn" onclick={() => run({ op: 'removeChecked' })}>Remove checked</button>
					<button type="button" class="link-btn" onclick={() => run({ op: 'checkAll', checked: false })}>Uncheck all</button>
				{/if}
				<button type="button" class="link-btn danger" onclick={clearAll} onblur={() => (confirmClear = false)}>
					{confirmClear ? 'Click again to clear the list' : 'Clear list'}
				</button>
			</div>
		</div>

		{#each groups as group (group.name)}
			<section class="group" aria-label={group.name || 'Added by hand'}>
				<h2 lang={grouping === 'category' ? list.locale : undefined}>
					{#if grouping === 'recipe' && group.name === ''}
						Added by hand
					{:else}
						{group.name}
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
									{#if grouping === 'category'}
										<span class="sources">{sourceText(item)}</span>
									{/if}
								</span>
							</label>
							<button
								type="button"
								class="icon-btn remove"
								aria-label={`Remove ${item.name}`}
								title="Remove from the list"
								onclick={() => run({ op: 'remove', key: item.key })}
							>
								<Icon name="close" />
							</button>
						</li>
					{/each}
				</ul>
			</section>
		{/each}
	{:else}
		<div class="empty">
			<Icon name="cart" />
			<p>Add items above, or open a recipe and choose <strong>Add to list</strong>.</p>
			<a class="btn" href="/">Browse recipes</a>
		</div>
	{/if}

	{#if list.plan.meals > 0}
		<section class="recipes" aria-labelledby="plan-title">
			<h2 id="plan-title">From the meal plan</h2>
			<p class="plan-line">
				<a href={list.plan.from ? `/plan?week=${list.plan.from}` : '/plan'}
					>{list.plan.meals === 1 ? '1 planned meal' : `${list.plan.meals} planned meals`}</a
				>
				{#if list.plan.from && list.plan.to}
					<span class="muted"
						>· {formatPlanDate(list.plan.from, list.locale)}{#if list.plan.to !== list.plan.from}&nbsp;– {formatPlanDate(
								list.plan.to,
								list.locale
							)}{/if}</span
					>
				{/if}
				<button type="button" class="link-btn" onclick={() => run({ op: 'removePlan' })}>Remove</button>
			</p>
		</section>
	{/if}

	{#if list.recipes.length > 0}
		<section class="recipes" aria-labelledby="recipes-title">
			<h2 id="recipes-title">Recipes on this list</h2>
			<ul>
				{#each list.recipes as r (r.path)}
					<li>
						{#if r.slug}
							<a href={r.scale === 1 ? `/recipes/${r.slug}` : `/recipes/${r.slug}?scale=${r.scale}`} lang={list.locale}
								>{r.title}</a
							>
						{:else}
							<span lang={list.locale}>{r.title}</span> <span class="muted">(no longer in the recipes folder)</span>
						{/if}
						{#if r.scale !== 1}<span class="muted">{formatScaleLabel(r.scale, list.locale)}</span>{/if}
						<span class="muted">· {r.keys.length} {r.keys.length === 1 ? 'item' : 'items'}</span>
						<button
							type="button"
							class="link-btn"
							aria-label={`Remove ${r.title} from the list`}
							onclick={() => run({ op: 'removeRecipe', path: r.path })}
						>
							Remove
						</button>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</div>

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

	.add input {
		flex: 1;
		min-width: 0;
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
