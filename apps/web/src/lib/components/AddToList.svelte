<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { capitalizeFirst, expandedContributionLines, formatGroceryAmount, ingredientKey, stapleKeys } from '@dishdown/core';
	import type { Density } from '@dishdown/core';
	import type { RecipeView } from '#lib/recipe-types.ts';
	import type { ListRecipe } from '#lib/grocery-types.ts';
	import { ListRequestError, postListOp } from '#lib/client/grocery-client.ts';
	import { enqueueRecipe, readQueue, writeQueue } from '#lib/client/list-queue.ts';
	import { newRequestId } from '#lib/client/retry-key.ts';
	import { formatScaleLabel } from '#lib/client/scale.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { currentUnits } from '#lib/client/units.svelte.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';

	let {
		recipe,
		scale,
		onList,
		densities
	}: {
		recipe: RecipeView;
		scale: number;
		onList: ListRecipe | null;
		/** The density of each ingredient name that has one (#130), for the device's units. */
		densities: Record<string, Density>;
	} = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let selected = $state<Record<string, boolean>>({});
	let saving = $state(false);
	let errorMessage = $state('');
	// The last save went into the device's queue (#135); the notice shows next to the button.
	let savedOffline = $state(false);

	// The same lines the server will store: core's expandedContributionLines at
	// the effective factor (the note's multiplier times the reader's scale). The
	// server expanded the recipe references (#36) into recipe.listLines.
	const lines = $derived(expandedContributionLines(recipe.listLines, recipe.multiplier * scale, { locale: recipe.locale }));
	// Salt, pepper, water and "q.b." lines start not selected.
	const staples = $derived(stapleKeys(recipe.listLines.map((e) => e.parsed), recipe.locale));
	// The linked recipe a row comes from, when every line of the row comes from it.
	const viaByKey = $derived.by(() => {
		const vias = new Map<string, Set<string | null>>();
		for (const e of recipe.listLines) {
			if (!e.parsed.name) continue;
			const key = ingredientKey(e.parsed.name, e.parsed.unit);
			vias.set(key, (vias.get(key) ?? new Set()).add(e.via));
		}
		const only = new Map<string, string>();
		for (const [key, set] of vias) {
			const [via] = set;
			if (set.size === 1 && via) only.set(key, via);
		}
		return only;
	});
	// The density of each row, by its key, from the lines the row was made of.
	const densityByKey = $derived.by(() => {
		const out = new Map<string, Density>();
		for (const e of recipe.listLines) {
			const density = densities[e.parsed.name];
			if (e.parsed.name && density) out.set(ingredientKey(e.parsed.name, e.parsed.unit), density);
		}
		return out;
	});
	const selectedCount = $derived(lines.filter((l) => selected[l.key]).length);
	const scaleChanged = $derived(onList !== null && onList.scale !== scale);

	function open(): void {
		// On the list already: preselect what is there. Otherwise everything but
		// the staples.
		const onListKeys = new Set(onList?.keys ?? []);
		selected = Object.fromEntries(lines.map((l) => [l.key, onList ? onListKeys.has(l.key) : !staples.has(l.key)]));
		errorMessage = '';
		dialog?.showModal();
	}

	function setAll(value: boolean): void {
		selected = Object.fromEntries(lines.map((l) => [l.key, value]));
	}

	/** Writes the add into the device's list queue (#135). False when storage is blocked. */
	function saveOnDevice(keys: string[]): boolean {
		let storage: Storage | null = null;
		try {
			storage = localStorage;
		} catch {
			return false;
		}
		const entry = { kind: 'recipe' as const, id: newRequestId(), slug: recipe.slug, title: recipe.title, scale, keys };
		return writeQueue(storage, enqueueRecipe(readQueue(storage), entry));
	}

	async function save(keys: string[]): Promise<void> {
		saving = true;
		errorMessage = '';
		savedOffline = false;
		try {
			await postListOp({ op: 'setRecipe', slug: recipe.slug, scale, keys });
			await invalidate('dishdown:list');
			dialog?.close();
		} catch (e) {
			// No connection or no answer: an add waits on the device. A removal
			// (no keys) is not queued; it needs a connection.
			if (e instanceof ListRequestError && e.status === 0 && keys.length > 0 && saveOnDevice(keys)) {
				dialog?.close();
				savedOffline = true;
				return;
			}
			errorMessage = errorText(currentLanguage(), e);
		} finally {
			saving = false;
		}
	}
</script>

{#if lines.length > 0}
	<div class="add-to-list">
		<button type="button" class={['btn', { 'on-list': onList !== null }]} onclick={open}>
			<Icon name={onList ? 'check' : 'cart'} />
			{onList ? t().addToList.onList : t().addToList.add}
		</button>
		{#if onList}
			<a class="view" href="/list">{t().addToList.viewList}</a>
		{/if}
		{#if savedOffline}
			<p class="saved-offline" role="status">{t().addToList.savedOffline}</p>
		{/if}
	</div>

	<dialog bind:this={dialog} aria-labelledby="add-to-list-title" onclose={() => (errorMessage = '')}>
		<form
			method="dialog"
			onsubmit={(e) => {
				e.preventDefault();
				void save(lines.filter((l) => selected[l.key]).map((l) => l.key));
			}}
		>
			<header>
				<h2 id="add-to-list-title">{onList ? t().addToList.updateTitle : t().addToList.addTitle}</h2>
				<p class="sub">
					<span lang={recipe.locale}>{recipe.title}</span>
					{#if scale !== 1}· {formatScaleLabel(scale, recipe.locale)}{/if}
				</p>
				{#if scaleChanged && onList}
					<p class="note">
						{t().addToList.scaleNote(formatScaleLabel(onList.scale, recipe.locale))}
					</p>
				{/if}
			</header>

			<div class="controls">
				<button type="button" class="link-btn" onclick={() => setAll(true)}>{t().addToList.selectAll}</button>
				<button type="button" class="link-btn" onclick={() => setAll(false)}>{t().addToList.selectNone}</button>
			</div>

			<ul>
				{#each lines as line (line.key)}
					{const amount = $derived(formatGroceryAmount(line.quantity, line.unit, recipe.locale, {
						system: currentUnits(),
						density: densityByKey.get(line.key) ?? null
					}))}
					<li>
						<label>
							<input type="checkbox" bind:checked={selected[line.key]} />
							<span class="name" lang={recipe.locale}>{capitalizeFirst(line.name)}</span>
							{#if amount}<span class="amount" lang={recipe.locale}>{amount}</span>{/if}
							{#if viaByKey.has(line.key)}<span class="badge" lang={currentLanguage()}>{t().addToList.fromRecipe(viaByKey.get(line.key)!)}</span>{/if}
							{#if staples.has(line.key)}<span class="badge" lang={currentLanguage()}>{t().addToList.staple}</span>{/if}
						</label>
					</li>
				{/each}
			</ul>

			{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}

			<footer>
				{#if onList}
					<button type="button" class="link-btn danger" disabled={saving} onclick={() => save([])}>
						{t().addToList.removeFromList}
					</button>
				{/if}
				<span class="spacer"></span>
				<button type="button" class="btn" onclick={() => dialog?.close()}>{t().common.cancel}</button>
				<button type="submit" class="btn primary" disabled={saving || (selectedCount === 0 && !onList)}>
					{#if selectedCount === 0 && onList}
						{t().addToList.removeFromList}
					{:else}
						{onList ? t().common.save : t().addToList.addCount(selectedCount)}
					{/if}
				</button>
			</footer>
		</form>
	</dialog>
{/if}

<style>
	.add-to-list {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
	}

	.on-list {
		border-color: var(--herb);
		color: var(--herb);
		background: var(--herb-soft);
	}

	.view {
		font-size: 0.9rem;
		font-weight: 600;
	}

	.saved-offline {
		margin: 0;
		font-size: 0.85rem;
		color: var(--text-muted);
	}

	dialog {
		width: min(32rem, calc(100vw - 2rem));
		max-height: min(42rem, calc(100dvh - 2rem));
		padding: 0;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-l);
	}

	dialog::backdrop {
		background: rgb(20 12 6 / 0.45);
	}

	form {
		display: flex;
		flex-direction: column;
		max-height: inherit;
	}

	header {
		padding: 1.1rem 1.25rem 0.5rem;
	}

	h2 {
		margin: 0;
		font-size: 1.2rem;
	}

	.sub {
		margin: 0.2rem 0 0;
		color: var(--text-muted);
	}

	.note {
		margin: 0.6rem 0 0;
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
		background: var(--warn-soft);
		color: var(--warn);
		font-size: 0.9rem;
	}

	.controls {
		display: flex;
		gap: 0.75rem;
		padding: 0 1.25rem 0.25rem;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0 0.5rem;
		overflow-y: auto;
		flex: 1;
	}

	li label {
		display: flex;
		align-items: baseline;
		gap: 0.75rem;
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
		cursor: pointer;
	}

	li label:hover {
		background: var(--surface-2);
	}

	li input {
		width: 1.2rem;
		height: 1.2rem;
		flex: none;
		align-self: center;
		accent-color: var(--accent);
	}

	.name {
		flex: 1;
		min-width: 0;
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
		border: 1px solid var(--border);
		border-radius: 999px;
		color: var(--text-muted);
		font-size: 0.78rem;
		white-space: nowrap;
	}

	.error {
		margin: 0.5rem 1.25rem 0;
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
		background: var(--done-soft);
		color: var(--done);
	}

	footer {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		padding: 0.85rem 1.25rem 1.1rem;
		border-top: 1px solid var(--border);
	}

	.spacer {
		flex: 1;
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
</style>
