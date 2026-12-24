<script lang="ts">
	import { page } from '$app/state';
	import { capitalizeFirst, formatGroceryAmount } from '@dishdown/core';
	import type { Density } from '@dishdown/core';
	import { MAX_AISLE_NAME, type GroceryItem, type ListOp } from '#lib/grocery-types.ts';
	import type { ListGrouping } from '#lib/client/grocery-client.ts';
	import { groupHref, sourceParts } from '#lib/client/list-sources.ts';
	import { can } from '#lib/client/role.svelte.ts';
	import { currentUnits } from '#lib/client/units.svelte.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';

	/** A list item; `shop` is there on the list page's items (#138, `ListItem`). */
	type ListItem = GroceryItem & { shop?: string | null };

	/** One aisle (or one recipe) of the shopping list, with its items. */
	let {
		name,
		items,
		grouping,
		locale,
		recipeSlugs,
		aisles = [],
		shops = [],
		densities,
		onchecked,
		run
	}: {
		/** The aisle or the recipe title; empty for "Added by hand" when grouped by recipe. */
		name: string;
		items: ListItem[];
		grouping: ListGrouping;
		/** The list's language. */
		locale: string;
		/** Recipe path -> slug (`GroceryListData.recipeSlugs`). */
		recipeSlugs: Record<string, string>;
		/** The aisles "Move to aisle" offers (#137, `GroceryListData.aisles`). */
		aisles?: string[];
		/** The household's shops (#138); the move form offers them when there are two or more. */
		shops?: string[];
		/** The density of each item that has one, by item key (#130). */
		densities: Record<string, Density>;
		onchecked: (key: string, checked: boolean) => void;
		/** Sends a list change. */
		run: (op: ListOp) => unknown;
	} = $props();

	// "Move to aisle" (#137): one item's form at a time.
	const NEW_AISLE = '\u0000new';
	let moving = $state<string | null>(null);
	let choice = $state('');
	let newAisle = $state('');
	let shopChoice = $state('');

	function openMove(item: ListItem): void {
		moving = moving === item.key ? null : item.key;
		choice = item.category;
		newAisle = '';
		shopChoice = item.shop ?? '';
	}

	async function move(event: SubmitEvent, item: ListItem): Promise<void> {
		event.preventDefault();
		const aisle = (choice === NEW_AISLE ? newAisle : choice).trim();
		if (!aisle) return;
		moving = null;
		// The aisle first: the shop is then compared with the new aisle's shop (#138).
		if (aisle !== item.category && !(await run({ op: 'setAisle', key: item.key, aisle }))) return;
		if (shops.length > 1 && shopChoice && shopChoice !== item.shop) await run({ op: 'setShop', key: item.key, shop: shopChoice });
	}

	function itemSourceParts(item: ListItem) {
		return sourceParts(item.sources, t().list.addedByHandLower, recipeSlugs);
	}
</script>

<section class="group" aria-label={name || t().list.addedByHand}>
	<h2 lang={grouping === 'category' ? locale : undefined}>
		{#if grouping === 'recipe' && name === ''}
			<span lang={currentLanguage()}>{t().list.addedByHand}</span>
		{:else}
			{const href = $derived(grouping === 'recipe' ? groupHref(name, items, recipeSlugs) : null)}
			{#if href}
				<a {href} target="_blank" rel="noopener" lang={locale} title={t().list.opensInNewTab}>{name}</a>
			{:else}
				{name}
			{/if}
		{/if}
		<span class="count">{items.filter((i) => !i.checked).length}</span>
	</h2>
	<ul>
		{#each items as item (item.key)}
			{const amount = $derived(formatGroceryAmount(item.quantity, item.unit, locale, {
				system: currentUnits(),
				density: densities[item.key] ?? null
			}))}
			<li class={{ checked: item.checked }}>
				<label>
					<input
						type="checkbox"
						checked={item.checked}
						onchange={(e) => onchecked(item.key, e.currentTarget.checked)}
					/>
					<span class="text">
						<span class="name" lang={locale}>{capitalizeFirst(item.name)}</span>
						{#if amount}<span class="amount" lang={locale}>{amount}</span>{/if}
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
											lang={locale}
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
				{#if can.change}
				{#if page.data.features.pantry}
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
				{/if}
				<button
					type="button"
					class="icon-btn row-action"
					aria-label={t().list.moveToAisleItem(item.name)}
					aria-expanded={moving === item.key}
					title={t().list.moveToAisle}
					onclick={() => openMove(item)}
				>
					<Icon name="move" />
				</button>
				<button
					type="button"
					class="icon-btn remove"
					aria-label={t().list.removeItem(item.name)}
					title={t().list.removeFromList}
					onclick={() => run({ op: 'remove', key: item.key })}
				>
					<Icon name="close" />
				</button>
				{/if}
				{#if moving === item.key}
					<form class="move" onsubmit={(e) => move(e, item)}>
						<label>
							<span>{t().list.aisle}</span>
							<select bind:value={choice} lang={locale}>
								{#each aisles.includes(item.category) ? aisles : [item.category, ...aisles] as aisle (aisle)}
									<option value={aisle}>{aisle}</option>
								{/each}
								<option value={NEW_AISLE} lang={currentLanguage()}>{t().list.newAisle}</option>
							</select>
						</label>
						{#if choice === NEW_AISLE}
							<label>
								<span>{t().list.newAisleName}</span>
								<!-- svelte-ignore a11y_autofocus -->
								<input type="text" maxlength={MAX_AISLE_NAME} bind:value={newAisle} lang={locale} autofocus />
							</label>
						{/if}
						{#if shops.length > 1}
							<label>
								<span>{t().list.shop}</span>
								<select bind:value={shopChoice}>
									{#each shops as shop (shop)}
										<option value={shop}>{shop}</option>
									{/each}
								</select>
							</label>
						{/if}
						<div class="move-actions">
							<button type="submit" class="btn small primary" disabled={choice === NEW_AISLE && newAisle.trim() === ''}>{t().list.move}</button>
							<button type="button" class="btn small" onclick={() => (moving = null)}>{t().common.cancel}</button>
						</div>
						<p class="hint">{t().list.moveHint}{shops.length > 1 ? ` ${t().list.moveShopHint}` : ''}</p>
					</form>
				{/if}
			</li>
		{/each}
	</ul>
</section>

<style>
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

	.group ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.group li {
		display: flex;
		flex-wrap: wrap;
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

	/* "Move to aisle" (#137). */
	.move {
		flex-basis: 100%;
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.5rem 0.75rem;
		padding: 0 0.5rem 0.75rem 1rem;
	}

	.move label {
		display: grid;
		gap: 0.2rem;
		flex: 1 1 12rem;
		min-width: 0;
		padding: 0;
		font-size: 0.85rem;
		font-weight: 600;
		cursor: default;
	}

	.move select,
	.move input {
		width: 100%;
	}

	.move-actions {
		display: flex;
		gap: 0.4rem;
	}

	.move .hint {
		flex-basis: 100%;
		margin: 0;
		color: var(--text-muted);
		font-size: 0.8rem;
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
</style>
