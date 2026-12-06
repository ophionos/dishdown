<script lang="ts">
	// "Arrange aisles" on the list (#145): put the aisles in the order of the shop.
	// "Other" is not offered: it stays last. Saving writes the order to aisles.md.
	// Shops (#138): the household's shops, the first the default, and a shop per
	// aisle once there are two. Removing a shop sends its aisles to the default.
	import { MAX_AISLE_NAME, MAX_SHOPS, shopName, type ArrangeShops } from '#lib/grocery-types.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';

	let {
		aisles,
		shops = [],
		aisleShops = {},
		locale,
		busy = false,
		onsave,
		oncancel
	}: {
		/** The aisles in list order, "Other" last (`GroceryListData.aisles`). */
		aisles: string[];
		/** The household's shops, the default first (`GroceryListData.shops`). */
		shops?: string[];
		/** Each aisle's shop (`GroceryListData.aisleShops`). */
		aisleShops?: Record<string, string>;
		/** The list's language. */
		locale: string;
		busy?: boolean;
		/** `shops` is null when the household has no shops and none was added. */
		onsave: (order: string[], shops: ArrangeShops | null) => unknown;
		oncancel: () => void;
	} = $props();

	// A copy the buttons reorder; the props stay as loaded. "Other" (the last) is left out.
	// svelte-ignore state_referenced_locally
	let order = $state<string[]>(aisles.slice(0, -1));
	const other = $derived(aisles.at(-1) ?? '');
	// Shops: the list as edited, and each aisle's shop, null for the default.
	// svelte-ignore state_referenced_locally
	let shopList = $state<string[]>([...shops]);
	// svelte-ignore state_referenced_locally
	let shopOf = $state<Record<string, string | null>>(
		Object.fromEntries(aisles.map((a) => [a, aisleShops[a] && aisleShops[a] !== shops[0] ? aisleShops[a]! : null]))
	);
	let newShop = $state('');
	let shopError = $state('');
	const shopsChanged = $derived(
		shopList.join('\n') !== shops.join('\n') ||
			aisles.some((a) => (shopOf[a] ?? null) !== (aisleShops[a] && aisleShops[a] !== shops[0] ? aisleShops[a] : null))
	);
	const changed = $derived(order.join('\n') !== aisles.slice(0, -1).join('\n') || shopsChanged);
	const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();

	function addShop(event: SubmitEvent): void {
		event.preventDefault();
		const name = shopName(newShop);
		shopError = '';
		if (name === null) {
			shopError = t().list.shopNameInvalid;
			return;
		}
		if (shopList.some((s) => fold(s) === fold(name))) {
			shopError = t().list.shopExists(name);
			return;
		}
		shopList = [...shopList, name];
		newShop = '';
	}

	function removeShop(shop: string): void {
		shopList = shopList.filter((s) => s !== shop);
		const fallback = shopList[0] ?? null;
		// Its aisles go to the default; aisles of a new default stop naming it.
		shopOf = Object.fromEntries(
			Object.entries(shopOf).map(([a, s]) => [a, s === shop || s === fallback ? null : s])
		);
	}

	function setAisleShop(aisle: string, shop: string): void {
		shopOf = { ...shopOf, [aisle]: shop === shopList[0] ? null : shop };
	}

	function save(): void {
		const plan = shopList.length > 0 || shops.length > 0 ? { shops: shopList, aisleShops: { ...shopOf } } : null;
		onsave(order, plan);
	}

	function move(i: number, offset: -1 | 1): void {
		const j = i + offset;
		if (j < 0 || j >= order.length) return;
		const next = [...order];
		[next[i], next[j]] = [next[j]!, next[i]!];
		order = next;
	}
</script>

<section class="arrange" aria-labelledby="arrange-title" lang={currentLanguage()}>
	<h2 id="arrange-title">{t().list.arrangeTitle}</h2>
	<p class="intro">{t().list.arrangeIntro}</p>
	<div class="shops">
		<h3>{t().list.shopsTitle}</h3>
		<p class="intro">{t().list.shopsIntro}</p>
		{#if shopList.length > 0}
			<ul class="shop-list">
				{#each shopList as shop, i (shop)}
					<li>
						<span class="name">{shop}</span>
						{#if i === 0}<span class="hint">{t().list.defaultShop}</span>{/if}
						<button
							type="button"
							class="icon-btn ghost small"
							aria-label={t().list.removeShop(shop)}
							title={t().list.removeShop(shop)}
							disabled={busy}
							onclick={() => removeShop(shop)}
						>
							<Icon name="close" />
						</button>
					</li>
				{/each}
			</ul>
		{/if}
		{#if shopList.length < MAX_SHOPS}
			<form class="add-shop" onsubmit={addShop}>
				<label>
					<span>{t().list.newShopName}</span>
					<input type="text" maxlength={MAX_AISLE_NAME} bind:value={newShop} oninput={() => (shopError = '')} />
				</label>
				<button type="submit" class="btn small" disabled={busy || newShop.trim() === ''}>{t().list.addShop}</button>
			</form>
		{/if}
		{#if shopError}<p class="error" role="alert">{shopError}</p>{/if}
	</div>
	<ol>
		{#each order as aisle, i (aisle)}
			<li>
				<span class="name" lang={locale}>{aisle}</span>
				{#if shopList.length > 1}
					<select
						class="shop"
						aria-label={t().list.aisleShop(aisle)}
						value={shopOf[aisle] ?? shopList[0]}
						disabled={busy}
						onchange={(e) => setAisleShop(aisle, e.currentTarget.value)}
					>
						{#each shopList as shop (shop)}
							<option value={shop}>{shop}</option>
						{/each}
					</select>
				{/if}
				<button
					type="button"
					class="icon-btn ghost small"
					aria-label={t().list.moveAisleUp(aisle)}
					title={t().common.moveUp}
					disabled={busy || i === 0}
					onclick={() => move(i, -1)}
				>
					<span class="arrow up"><Icon name="back" /></span>
				</button>
				<button
					type="button"
					class="icon-btn ghost small"
					aria-label={t().list.moveAisleDown(aisle)}
					title={t().common.moveDown}
					disabled={busy || i === order.length - 1}
					onclick={() => move(i, 1)}
				>
					<span class="arrow down"><Icon name="back" /></span>
				</button>
			</li>
		{/each}
		<li class="fixed">
			<span class="name" lang={locale}>{other}</span>
			<span class="hint">{t().list.otherStaysLast}</span>
			{#if shopList.length > 1}
				<select
					class="shop"
					aria-label={t().list.aisleShop(other)}
					value={shopOf[other] ?? shopList[0]}
					disabled={busy}
					onchange={(e) => setAisleShop(other, e.currentTarget.value)}
				>
					{#each shopList as shop (shop)}
						<option value={shop}>{shop}</option>
					{/each}
				</select>
			{/if}
		</li>
	</ol>
	<div class="actions">
		<button type="button" class="btn primary" disabled={busy || !changed} onclick={save}>{t().common.save}</button>
		<button type="button" class="btn" disabled={busy} onclick={oncancel}>{t().common.cancel}</button>
	</div>
</section>

<style>
	.arrange {
		margin-bottom: 1rem;
		padding: 0.9rem 1rem 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
	}

	h2 {
		margin: 0 0 0.25rem;
		font-size: 1.1rem;
	}

	.intro {
		margin: 0 0 0.75rem;
		color: var(--text-muted);
		font-size: 0.9rem;
	}

	.shops {
		margin-bottom: 0.9rem;
	}

	h3 {
		margin: 0 0 0.2rem;
		font-size: 0.95rem;
	}

	.shop-list {
		list-style: none;
		margin: 0 0 0.5rem;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}

	.shop-list li {
		min-height: var(--control-h-s);
	}

	.add-shop {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.4rem 0.5rem;
	}

	.add-shop label {
		display: grid;
		gap: 0.2rem;
		flex: 1 1 12rem;
		min-width: 0;
		font-size: 0.85rem;
		font-weight: 600;
	}

	.add-shop input {
		width: 100%;
	}

	.error {
		margin: 0.5rem 0 0;
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
		background: var(--done-soft);
		color: var(--done);
		font-size: 0.9rem;
	}

	select.shop {
		flex: 0 1 11.5rem;
		min-width: 0;
	}

	/* Narrow screens: the shop picker takes its own line, so the aisle name keeps its words. */
	@media (max-width: 34rem) {
		ol li {
			flex-wrap: wrap;
			padding-bottom: 0.4rem;
		}

		select.shop {
			order: 1;
			flex: 1 1 100%;
		}
	}

	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.3rem;
	}

	li {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		min-height: var(--control-h-s);
		padding: 0.2rem 0.3rem 0.2rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: var(--control-radius);
	}

	.name {
		flex: 1;
		min-width: 0;
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.fixed {
		border-style: dashed;
	}

	.hint {
		color: var(--text-muted);
		font-size: 0.8rem;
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

	.actions {
		display: flex;
		gap: 0.5rem;
		margin-top: 0.9rem;
	}
</style>
