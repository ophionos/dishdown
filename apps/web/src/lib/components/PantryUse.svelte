<script lang="ts">
	import { onDestroy } from 'svelte';
	import { capitalizeFirst } from '@dishdown/core';
	import { parseErrorBody } from '#lib/error-codes.ts';
	import type { PantryUseAnswer, PantryUseOp, PantryUsePlan } from '#lib/pantry-types.ts';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { UNDO_VISIBLE_MS } from '#lib/client/list-undo.ts';
	import { amountChange, defaultChecked, keptPicks } from '#lib/client/pantry-use.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import Toast from './Toast.svelte';

	let { slug, scale }: { slug: string; scale: number } = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let plan = $state<PantryUsePlan | null>(null);
	let checked = $state<boolean[]>([]);
	let sending = $state(false);
	let errorMessage = $state('');
	// The undo id of the last take, while the toast shows.
	let undoId = $state<string | null>(null);
	let undoError = $state('');
	let timer: ReturnType<typeof setTimeout> | undefined;

	const pickCount = $derived(plan ? keptPicks(plan.rows, checked).length : 0);

	onDestroy(() => clearTimeout(timer));

	async function fetchPlan(): Promise<PantryUsePlan> {
		const url = `/api/pantry/use?slug=${encodeURIComponent(slug)}&scale=${encodeURIComponent(String(scale))}`;
		let res: Response;
		try {
			res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
		} catch {
			throw new ListRequestError('No answer from the server.', 0, 'noAnswer');
		}
		if (!res.ok) {
			const body = parseErrorBody(await res.json().catch(() => null));
			if (body) throw new ListRequestError(body.message, res.status, body.code, body.params);
			throw new ListRequestError(`The server refused the request (HTTP ${res.status}).`, res.status, 'refused', { status: res.status });
		}
		return (await res.json()) as PantryUsePlan;
	}

	function show(next: PantryUsePlan): void {
		plan = next;
		checked = defaultChecked(next.rows);
	}

	/** Asks the server for the plan; opens the dialog only when it has rows. A failure opens nothing: the cook entry is saved already. */
	export async function offer(): Promise<void> {
		try {
			const next = await fetchPlan();
			if (next.rows.length === 0) return;
			show(next);
			errorMessage = '';
			dialog?.showModal();
		} catch {
			// Nothing to offer.
		}
	}

	async function take(): Promise<void> {
		if (sending || !plan) return;
		sending = true;
		errorMessage = '';
		try {
			const op: PantryUseOp = { op: 'take', slug, scale, kept: keptPicks(plan.rows, checked) };
			const answer = await postOp<PantryUseAnswer>('/api/pantry/use', op);
			dialog?.close();
			if (answer.undo) showUndo(answer.undo);
		} catch (e) {
			errorMessage = errorText(currentLanguage(), e);
			// The pantry changed since the plan: read it again, keep the dialog open.
			if (e instanceof ListRequestError && e.code === 'conflict') {
				try {
					show(await fetchPlan());
					if (plan && plan.rows.length === 0) dialog?.close();
				} catch {
					// The message above stays.
				}
			}
		} finally {
			sending = false;
		}
	}

	function showUndo(id: string): void {
		clearTimeout(timer);
		undoError = '';
		undoId = id;
		timer = setTimeout(() => (undoId = null), UNDO_VISIBLE_MS);
	}

	async function undo(): Promise<void> {
		const id = undoId;
		if (id === null) return;
		clearTimeout(timer);
		undoId = null;
		try {
			await postOp<PantryUseAnswer>('/api/pantry/use', { op: 'undo', id } satisfies PantryUseOp);
		} catch (e) {
			undoError = errorText(currentLanguage(), e);
			timer = setTimeout(() => (undoError = ''), UNDO_VISIBLE_MS);
		}
	}
</script>

<dialog bind:this={dialog} aria-labelledby="pantry-use-title" onclose={() => (errorMessage = '')}>
	<form
		method="dialog"
		onsubmit={(e) => {
			e.preventDefault();
			void take();
		}}
	>
		<header>
			<h2 id="pantry-use-title">{t().pantryUse.title}</h2>
			<p class="sub">{t().pantryUse.intro}</p>
		</header>

		{#if plan}
			<ul>
				{#each plan.rows as row, i (i)}
					{const matches = $derived(row.take !== null)}
					<li>
						<label class={{ disabled: !matches }}>
							<input type="checkbox" bind:checked={checked[i]} disabled={!matches} />
							<span class="name" lang={plan.locale}>{capitalizeFirst(row.name)}</span>
							<span class="amount" lang={plan.locale}>{amountChange(row, plan.locale, t().pantryUse.removed)}</span>
							{#if !matches}<span class="badge" lang={currentLanguage()}>{t().pantryUse.unitsDiffer}</span>{/if}
						</label>
					</li>
				{/each}
			</ul>
		{/if}

		{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}

		<footer>
			<span class="spacer"></span>
			<button type="button" class="btn" onclick={() => dialog?.close()}>{t().pantryUse.skip}</button>
			<button type="submit" class="btn primary" disabled={sending || pickCount === 0}>{t().pantryUse.take}</button>
		</footer>
	</form>
</dialog>

{#if undoId}
	<Toast message={t().pantryUse.taken} actionLabel={t().list.undo} onaction={undo} />
{:else if undoError}
	<p class="undo-error" role="alert">{undoError}</p>
{/if}

<style>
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

	ul {
		list-style: none;
		margin: 0;
		padding: 0 0.5rem;
		overflow-y: auto;
		flex: 1;
		/* A flex child keeps its content height without this, and the dialog scrolls too. */
		min-height: 0;
	}

	li label {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.25rem 0.75rem;
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
		cursor: pointer;
	}

	li label:hover {
		background: var(--surface-2);
	}

	li label.disabled {
		cursor: default;
		color: var(--text-muted);
	}

	li input {
		width: 1.2rem;
		height: 1.2rem;
		flex: none;
		align-self: center;
		accent-color: var(--accent);
	}

	.name {
		/* At least 8rem: on a phone the amount and the badge wrap below the name. */
		flex: 1 1 8rem;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.amount {
		color: var(--accent);
		font-weight: 650;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.disabled .amount {
		color: var(--text-muted);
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

	.undo-error {
		position: fixed;
		z-index: 60;
		left: 50%;
		bottom: calc(var(--nav-space, 0px) + var(--tray-space, 0px) + 1rem);
		transform: translateX(-50%);
		box-sizing: border-box;
		max-width: calc(100vw - 2rem);
		margin: 0;
		padding: 0.5rem 0.9rem;
		border-radius: var(--radius);
		background: var(--done-soft);
		color: var(--done);
		font-weight: 550;
		box-shadow: var(--shadow-l);
	}

	@media print {
		dialog,
		.undo-error {
			display: none;
		}
	}
</style>
