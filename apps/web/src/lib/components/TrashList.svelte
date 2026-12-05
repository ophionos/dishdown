<script lang="ts">
	// The trash on /settings (#129): restore a deleted recipe to its folder, delete one
	// for good, or empty the trash. Both erasing actions take a second click to confirm.
	import { invalidate } from '$app/navigation';
	import type { TrashEntry, TrashOp, TrashRestored, TrashResult } from '#lib/trash-types.ts';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';

	let { entries: loaded }: { entries: TrashEntry[] } = $props();

	// Writable derived: follows the load data and takes what each POST answers with.
	let entries = $derived<TrashEntry[]>(loaded);
	let busy = $state(false);
	// The error itself, not its text: the text follows a language switch on this page.
	let failure = $state<unknown>(null);
	let restored = $state<TrashRestored | null>(null);
	let erased = $state<{ kind: 'one' | 'all'; images: number } | null>(null);
	let confirm = $state<string | null>(null);

	const errorMessage = $derived(
		failure === null ? '' : failure instanceof ListRequestError && failure.status === 0 ? t().trash.offline : errorText(currentLanguage(), failure)
	);

	async function run(op: TrashOp): Promise<void> {
		busy = true;
		failure = null;
		restored = null;
		erased = null;
		try {
			const answer = await postOp<TrashResult>('/api/trash', op);
			entries = answer.entries;
			restored = answer.restored;
			if (op.op !== 'restore') erased = { kind: op.op === 'empty' ? 'all' : 'one', images: answer.deletedImages.length };
		} catch (e) {
			failure = e;
		} finally {
			busy = false;
		}
		// The gallery, the plan and the list show the recipe again (or never will).
		await invalidate('dishdown:trash');
	}

	function twice(key: string, op: TrashOp): void {
		if (confirm !== key) {
			confirm = key;
			return;
		}
		confirm = null;
		void run(op);
	}

	// UTC on the server and on the device, so the server HTML and the hydration agree.
	function day(iso: string): string {
		return new Intl.DateTimeFormat(currentLanguage(), { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso));
	}
</script>

<div class="trash" lang={currentLanguage()}>
	{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}
	{#if restored}
		<p class="done" role="status">
			{restored.renamed ? t().trash.restoredAs : t().trash.restored}
			<a href={`/recipes/${encodeURIComponent(restored.slug)}`}>{restored.title}</a>
		</p>
	{:else if erased}
		<p class="done" role="status">{erased.kind === 'all' ? t().trash.emptied(erased.images) : t().trash.erased(erased.images)}</p>
	{/if}

	{#if entries.length === 0}
		<p class="empty">{t().trash.none}</p>
	{:else}
		<ul class="entries">
			{#each entries as entry (entry.id)}
				<li class="entry">
					<div class="info">
						<p class="name">{entry.title}</p>
						<p class="meta">
							{entry.folder || t().trash.topFolder}{#if entry.deletedAt}{` · ${t().trash.deleted(day(entry.deletedAt))}`}{/if}
						</p>
					</div>
					<div class="actions">
						<button
							type="button"
							class="btn small"
							disabled={busy}
							aria-label={t().trash.restoreLabel(entry.title)}
							onclick={() => run({ op: 'restore', id: entry.id })}
						>
							{t().trash.restore}
						</button>
						<button
							type="button"
							class="btn small danger"
							disabled={busy}
							aria-label={confirm === `delete:${entry.id}` ? t().trash.confirmDelete : t().trash.deleteForeverLabel(entry.title)}
							onclick={() => twice(`delete:${entry.id}`, { op: 'delete', id: entry.id })}
							onblur={() => (confirm = null)}
						>
							{confirm === `delete:${entry.id}` ? t().trash.confirmDelete : t().trash.deleteForever}
						</button>
					</div>
				</li>
			{/each}
		</ul>
		<div>
			<button
				type="button"
				class="btn danger"
				disabled={busy}
				onclick={() => twice('empty', { op: 'empty' })}
				onblur={() => (confirm = null)}
			>
				{confirm === 'empty' ? t().trash.confirmEmpty(entries.length) : t().trash.empty}
			</button>
		</div>
	{/if}
</div>

<style>
	.trash {
		display: grid;
		gap: 0.75rem;
		min-width: 0;
	}

	.error {
		margin: 0;
		padding: 0.6rem 0.9rem;
		border-radius: var(--radius);
		background: var(--done-soft);
		color: var(--done);
		font-weight: 550;
	}

	.done {
		margin: 0;
		padding: 0.6rem 0.9rem;
		border: 1px solid var(--accent);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.done a {
		font-weight: 650;
	}

	.empty {
		margin: 0;
		color: var(--text-muted);
	}

	.entries {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.6rem;
	}

	.entry {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem 0.75rem;
		padding: 0.6rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.info {
		flex: 1 1 12rem;
		min-width: 0;
	}

	.name {
		margin: 0;
		font-weight: 650;
		overflow-wrap: anywhere;
	}

	.meta {
		margin: 0.15rem 0 0;
		color: var(--text-muted);
		font-size: 0.85rem;
		overflow-wrap: anywhere;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}

	.danger {
		color: var(--done);
	}
</style>
