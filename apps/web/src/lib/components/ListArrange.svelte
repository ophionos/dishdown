<script lang="ts">
	// "Arrange aisles" on the list (#145): put the aisles in the order of the shop.
	// "Other" is not offered: it stays last. Saving writes the order to aisles.md.
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';

	let {
		aisles,
		locale,
		busy = false,
		onsave,
		oncancel
	}: {
		/** The aisles in list order, "Other" last (`GroceryListData.aisles`). */
		aisles: string[];
		/** The list's language. */
		locale: string;
		busy?: boolean;
		onsave: (order: string[]) => unknown;
		oncancel: () => void;
	} = $props();

	// A copy the buttons reorder; the props stay as loaded. "Other" (the last) is left out.
	// svelte-ignore state_referenced_locally
	let order = $state<string[]>(aisles.slice(0, -1));
	const other = $derived(aisles.at(-1) ?? '');
	const changed = $derived(order.join('\n') !== aisles.slice(0, -1).join('\n'));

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
	<ol>
		{#each order as aisle, i (aisle)}
			<li>
				<span class="name" lang={locale}>{aisle}</span>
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
		</li>
	</ol>
	<div class="actions">
		<button type="button" class="btn primary" disabled={busy || !changed} onclick={() => onsave(order)}>{t().common.save}</button>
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
