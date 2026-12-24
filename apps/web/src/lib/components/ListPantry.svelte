<script lang="ts">
	import { capitalizeFirst, formatGroceryAmount } from '@dishdown/core';
	import type { Density } from '@dishdown/core';
	import type { GroceryItem, ListOp, PantryChoice } from '#lib/grocery-types.ts';
	import { can } from '#lib/client/role.svelte.ts';
	import { currentUnits } from '#lib/client/units.svelte.ts';
	import { t } from '#lib/i18n/use.svelte.ts';

	/** The items the pantry covers (#33), and the question which pantry.md line to remove. */
	let {
		items,
		locale,
		densities,
		ask,
		oncancelask,
		onremove,
		run
	}: {
		items: GroceryItem[];
		/** The list's language. */
		locale: string;
		/** The density of each item that has one, by item key (#130). */
		densities: Record<string, Density>;
		/** A "Remove from pantry" that matched several pantry.md lines, or null. */
		ask: { key: string; name: string; choices: PantryChoice[] } | null;
		oncancelask: () => void;
		/** "Remove from pantry"; `line` is the pantry.md line the reader picked. */
		onremove: (key: string, name: string, line?: PantryChoice) => void;
		/** Sends a list change. */
		run: (op: ListOp) => unknown;
	} = $props();
</script>

<details class="group pantry">
	<summary>{t().list.inPantryGroup(items.length)}</summary>
	{#if ask}
		{const current = $derived(ask)}
		<div class="pantry-ask" role="group" aria-labelledby="pantry-ask-title">
			<p id="pantry-ask-title">{t().list.pantryWhich(capitalizeFirst(current.name))}</p>
			<ul>
				{#each current.choices as choice (choice.index)}
					<li>
						<button type="button" class="btn choice" lang={locale} onclick={() => onremove(current.key, current.name, choice)}>
							{choice.text}
						</button>
					</li>
				{/each}
			</ul>
			<button type="button" class="link-btn" onclick={oncancelask}>{t().common.cancel}</button>
		</div>
	{/if}
	<ul>
		{#each items as item (item.key)}
			{const amount = $derived(formatGroceryAmount(item.quantity, item.unit, locale, {
				system: currentUnits(),
				density: densities[item.key] ?? null
			}))}
			<li class="pantry-row">
				<span class="text">
					<span class="name" lang={locale}>{capitalizeFirst(item.name)}</span>
					{#if amount}<span class="amount" lang={locale}>{amount}</span>{/if}
					{#if item.pantry?.unitWarning}<span class="badge warn">{t().list.unitsDiffer}</span>{/if}
				</span>
				{#if can.change}
				<span class="pantry-actions">
					<button type="button" class="link-btn" onclick={() => run({ op: 'buyAnyway', key: item.key, on: true })}>
						{t().list.buyAnyway}
					</button>
					<button type="button" class="link-btn" onclick={() => onremove(item.key, item.name)}>
						{t().list.removeFromPantry}
					</button>
				</span>
				{/if}
			</li>
		{/each}
	</ul>
</details>

<style>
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

	.group {
		margin-bottom: 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
		overflow: hidden;
	}

	.group ul {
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
</style>
