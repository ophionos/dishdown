<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { capitalizeFirst, formatGroceryAmount } from '@dishdown/core';
	import type { SharedListData } from '#lib/share-types.ts';
	import { postOp } from '#lib/client/grocery-client.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { newestOf } from '#lib/client/newest.ts';
	import { groupByAisle, withOverrides, type CheckOverrides } from '#lib/client/shared-list.ts';
	import { currentUnits } from '#lib/client/units.svelte.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';

	/**
	 * The shopping list of a list link (#140): the items by aisle, a check box
	 * each, live. No add field, no remove, no link to the app. A check-off is sent
	 * at once and never queued: offline it fails with a message.
	 */
	let { data, token }: { data: SharedListData; token: string } = $props();

	// The load data, or the answer of the last check-off while that is newer (newestOf).
	let posted = $state<SharedListData | null>(null);
	const list = $derived(newestOf(data, posted));
	// Check-offs sent and not answered yet, shown at once.
	let overrides = $state<CheckOverrides>({});
	let errorMessage = $state('');
	let live = $state<'connecting' | 'live' | 'offline'>('connecting');
	let requestSeq = 0;

	const items = $derived(withOverrides(list.items, overrides));
	const groups = $derived(groupByAisle(items, list.aisles));
	const remaining = $derived(items.filter((i) => !i.checked).length);

	async function setChecked(key: string, checked: boolean): Promise<void> {
		errorMessage = '';
		overrides = { ...overrides, [key]: checked };
		const seq = ++requestSeq;
		try {
			const next = await postOp<SharedListData>(`/s/${token}/list`, { key, checked });
			if (seq === requestSeq) posted = next;
		} catch (e) {
			errorMessage = errorText(currentLanguage(), e);
			// The list as it is now, not as this page guessed.
			void invalidate('dishdown:shared-list');
		} finally {
			const { [key]: _done, ...rest } = overrides;
			overrides = rest;
		}
	}

	onMount(() => {
		// Live updates (SSE). EventSource reconnects by itself.
		const source = new EventSource(`/s/${token}/list/events`);
		const onRevision = (event: MessageEvent<string>) => {
			live = 'live';
			try {
				const { revision } = JSON.parse(event.data) as { revision: number };
				if (revision !== list.revision) void invalidate('dishdown:shared-list');
			} catch {
				void invalidate('dishdown:shared-list');
			}
		};
		source.addEventListener('hello', onRevision);
		source.addEventListener('change', onRevision);
		source.onerror = () => (live = 'offline');
		return () => source.close();
	});
</script>

<div class="page">
	<header>
		<h1>{list.shop === null ? t().sharedPage.listTitle : t().sharedPage.listShopTitle(list.shop)}</h1>
		<p class="summary" aria-live="polite">
			{list.items.length === 0 ? t().sharedPage.listEmpty : t().sharedPage.listLeft(remaining)}
			<span class="live" data-state={live}>
				{live === 'live' ? t().sharedPage.listLive : live === 'connecting' ? t().sharedPage.listConnecting : t().sharedPage.listOffline}
			</span>
		</p>
	</header>

	{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}

	{#each groups as group (group.name)}
		<section class="group" aria-label={group.name}>
			<h2 lang={list.locale}>
				{group.name}
				<span class="count">{group.items.filter((i) => !i.checked).length}</span>
			</h2>
			<ul>
				{#each group.items as item (item.key)}
					{const amount = $derived(formatGroceryAmount(item.quantity, item.unit, list.locale, {
						system: currentUnits(),
						density: list.densities[item.key] ?? null
					}))}
					<li class={{ checked: item.checked }}>
						<label>
							<input type="checkbox" checked={item.checked} onchange={(e) => setChecked(item.key, e.currentTarget.checked)} />
							<span class="text">
								<span class="name" lang={list.locale}>{capitalizeFirst(item.name)}</span>
								{#if amount}<span class="amount" lang={list.locale}>{amount}</span>{/if}
							</span>
						</label>
					</li>
				{/each}
			</ul>
		</section>
	{/each}
</div>

<style>
	.page {
		max-width: 40rem;
		margin: 0 auto;
		padding: 1rem;
	}

	h1 {
		margin: 0;
	}

	.summary {
		margin: 0.25rem 0 1rem;
		color: var(--text-muted);
	}

	.live {
		margin-left: 0.5rem;
		font-size: 0.8rem;
	}

	.live[data-state='live'] {
		color: var(--herb);
	}

	.error {
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
		background: var(--done-soft);
		color: var(--done);
	}

	.group {
		margin-bottom: 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
		overflow: hidden;
	}

	h2 {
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

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li {
		border-top: 1px solid var(--border);
	}

	li:first-child {
		border-top: 0;
	}

	label {
		display: flex;
		align-items: center;
		gap: 0.85rem;
		padding: 0.7rem 1rem;
		cursor: pointer;
	}

	input[type='checkbox'] {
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

	.checked .name,
	.checked .amount {
		color: var(--text-muted);
		text-decoration: line-through;
		font-weight: 500;
	}
</style>
