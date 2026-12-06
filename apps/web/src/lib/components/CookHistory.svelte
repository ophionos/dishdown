<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import { newCookHistoryId, todayPlanDate } from '@dishdown/core';
	import { retryKey } from '#lib/client/retry-key.ts';
	import type { CookHistoryView, HistoryOp } from '#lib/history-types.ts';
	import { CodedError, parseErrorBody } from '#lib/error-codes.ts';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { formatHistoryDate } from '#lib/client/history-date.ts';
	import { can } from '#lib/client/role.svelte.ts';
	import { resizePhoto } from '#lib/client/photo-resize.ts';
	import { t, currentLanguage } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';
	import FilePicker from './FilePicker.svelte';
	import PantryUse from './PantryUse.svelte';

	let { slug, scale, history: initial }: { slug: string; scale: number; history: CookHistoryView[] } = $props();

	let pantryUse: PantryUse | undefined = $state();

	// Follows the page data, and takes the history each POST answers with.
	let history = $derived(initial);
	let busy = $state(false);
	let errorMessage = $state('');

	// The open form: 'new', an entry id, or null.
	let editing = $state<string | null>(null);
	let date = $state('');
	let note = $state('');
	let photoFile = $state<File | null>(null);
	let removePhoto = $state(false);
	let confirmDelete = $state<string | null>(null);

	const dateFormat = $derived(
		new Intl.DateTimeFormat(currentLanguage(), { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })
	);

	function formatDate(value: string): string {
		return formatHistoryDate(value, dateFormat);
	}

	function open(entry: CookHistoryView | null): void {
		errorMessage = '';
		confirmDelete = null;
		editing = entry?.id ?? 'new';
		// "Today" is the device's date: the form opens only after a click, so
		// this never runs during server rendering.
		date = entry?.date ?? todayPlanDate();
		note = entry?.note ?? '';
		photoFile = null;
		removePhoto = false;
	}

	async function uploadPhoto(file: File): Promise<string> {
		let blob: Blob;
		try {
			blob = await resizePhoto(file);
		} catch (e) {
			// A coded error has its own text; any other means the browser cannot read the file.
			if (e instanceof CodedError) throw e;
			throw new Error(t().history.unreadableImage);
		}
		let res: Response;
		try {
			res = await fetch('/api/photos', { method: 'POST', headers: { 'content-type': blob.type }, body: blob });
		} catch {
			throw new ListRequestError(t().history.noConnectionPhoto, 0);
		}
		if (!res.ok) {
			const body = parseErrorBody(await res.json().catch(() => null));
			if (body) throw new ListRequestError(body.message, res.status, body.code, body.params);
			throw new Error(t().history.photoRefused(res.status));
		}
		return ((await res.json()) as { path: string }).path;
	}

	// The entry id of an add, made here and kept for its retries: the server
	// skips an add whose id the note already holds (#lib/history-types.ts).
	const addKey = retryKey(() => newCookHistoryId());

	async function run(op: HistoryOp): Promise<boolean> {
		busy = true;
		errorMessage = '';
		try {
			const result = await postOp<{ history: CookHistoryView[] }>(`/api/recipes/${encodeURIComponent(slug)}/history`, op);
			if (op.op === 'add') addKey.settle();
			history = result.history;
			// The header badges (cooked count, last made) come from the page data.
			void invalidate('dishdown:recipe');
			return true;
		} catch (e) {
			// With no answer the server may have saved it, so a retry keeps the id.
			if (op.op === 'add' && !(e instanceof ListRequestError && e.status === 0)) addKey.settle();
			errorMessage = e instanceof ListRequestError && e.status === 0 ? t().history.offlineSave : errorText(currentLanguage(), e);
			return false;
		} finally {
			busy = false;
		}
	}

	async function save(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy || editing === null) return;
		busy = true;
		let photo: string | null | undefined = undefined;
		try {
			if (photoFile) photo = await uploadPhoto(photoFile);
			else if (removePhoto) photo = null;
		} catch (e) {
			busy = false;
			errorMessage = e instanceof ListRequestError && e.status === 0 ? t().history.offlinePhoto : errorText(currentLanguage(), e);
			return;
		}
		const op: HistoryOp =
			editing === 'new'
				? {
						op: 'add',
						// The photo's upload path changes per try, so the action is keyed by the file.
						id: addKey.idFor(JSON.stringify([date, note, photoFile?.name, photoFile?.size, photoFile?.lastModified])),
						date,
						note,
						photo: photo ?? null
					}
				: photo === undefined
					? { op: 'edit', id: editing, date, note }
					: { op: 'edit', id: editing, date, note, photo };
		if (await run(op)) {
			const added = editing === 'new';
			editing = null;
			// A new entry: offer to take the ingredients from the pantry (#132).
			if (added && page.data.features.pantry) void pantryUse?.offer();
		}
	}

	async function remove(id: string): Promise<void> {
		if (confirmDelete !== id) {
			confirmDelete = id;
			return;
		}
		confirmDelete = null;
		if (await run({ op: 'delete', id })) editing = null;
	}
</script>

{#snippet form(entry: CookHistoryView | null)}
	<form class="entry-form" onsubmit={save}>
		<div class="row">
			<label>
				<span lang={currentLanguage()}>{t().history.date}</span>
				<input type="date" bind:value={date} required />
			</label>
			<div class="photo">
				<FilePicker
					accept="image/*"
					label={entry?.photo ? t().history.replacePhoto : t().history.photo}
					onfiles={(files) => (photoFile = files[0] ?? null)}
				/>
			</div>
		</div>
		<label class="note">
			<span lang={currentLanguage()}>{t().history.note}</span>
			<textarea rows="2" maxlength="2000" bind:value={note} placeholder={t().history.notePlaceholder}></textarea>
		</label>
		{#if entry?.photo && !photoFile}
			<label class="check" lang={currentLanguage()}><input type="checkbox" bind:checked={removePhoto} /> {t().history.removePhoto}</label>
		{/if}
		<div class="row actions" lang={currentLanguage()}>
			<button type="submit" class="btn primary" disabled={busy || date === ''}>
				{busy ? t().common.saving : entry ? t().common.save : t().history.addToHistory}
			</button>
			<button type="button" class="btn" onclick={() => (editing = null)}>{t().common.cancel}</button>
		</div>
	</form>
{/snippet}

{#if can.change}<PantryUse bind:this={pantryUse} {slug} {scale} />{/if}

<section id="history" class="history" aria-labelledby="history-title">
	<div class="head">
		<h2 id="history-title" lang={currentLanguage()}>{t().history.title}</h2>
		{#if editing !== 'new' && can.change}
			<button type="button" class="btn" lang={currentLanguage()} onclick={() => open(null)}>
				<Icon name="chef" /> {t().history.markCooked}
			</button>
		{/if}
	</div>

	{#if errorMessage}
		<p class="error" role="alert" lang={currentLanguage()}>{errorMessage}</p>
	{/if}

	{#if editing === 'new'}
		{@render form(null)}
	{/if}

	{#if history.length === 0}
		{#if editing !== 'new'}<p class="muted" lang={currentLanguage()}>{t().history.notCooked}</p>{/if}
	{:else}
		<ol class="entries">
			{#each history as entry (entry.id)}
				<li>
					{#if editing === entry.id}
						{@render form(entry)}
					{:else}
						<div class="entry">
							{#if entry.photoUrl}
								<a class="thumb" href={entry.photoUrl} target="_blank" rel="noopener">
									<img src={entry.photoUrl} alt={t().history.photoFrom(formatDate(entry.date))} loading="lazy" />
								</a>
							{/if}
							<div class="text">
								<time datetime={entry.date}>{formatDate(entry.date)}</time>
								{#if entry.note}<p class="note-text">{entry.note}</p>{/if}
							</div>
							{#if can.change}
							<div class="entry-actions" lang={currentLanguage()}>
								<button type="button" class="link-btn" disabled={busy} onclick={() => open(entry)}>{t().common.edit}</button>
								<button
									type="button"
									class="link-btn danger"
									disabled={busy}
									onclick={() => remove(entry.id)}
									onblur={() => (confirmDelete = null)}
								>
									{confirmDelete === entry.id ? t().history.confirmDelete : t().common.delete}
								</button>
							</div>
							{/if}
						</div>
					{/if}
				</li>
			{/each}
		</ol>
	{/if}
</section>

<style>
	.history {
		margin-top: 2rem;
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
	}

	h2 {
		margin: 0;
	}

	.muted {
		color: var(--text-muted);
	}

	.error {
		margin: 0.75rem 0 0;
		padding: 0.6rem 0.9rem;
		border-radius: var(--radius);
		background: var(--done-soft);
		color: var(--done);
		font-weight: 550;
	}

	.entries {
		list-style: none;
		margin: 0.75rem 0 0;
		padding: 0;
		display: grid;
		gap: 0.6rem;
	}

	.entry {
		display: flex;
		align-items: flex-start;
		gap: 0.85rem;
		padding: 0.7rem 0.85rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.thumb img {
		display: block;
		width: 4.5rem;
		height: 4.5rem;
		object-fit: cover;
		border-radius: var(--radius-s);
	}

	.text {
		flex: 1;
		min-width: 0;
	}

	time {
		font-weight: 650;
	}

	.note-text {
		margin: 0.2rem 0 0;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}

	.entry-actions {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 0.15rem;
	}

	.entry-form {
		display: grid;
		gap: 0.6rem;
		margin-top: 0.75rem;
		padding: 0.85rem;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
		background: var(--surface-2);
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.6rem 1rem;
	}

	label {
		display: grid;
		gap: 0.25rem;
		font-size: 0.9rem;
		font-weight: 550;
	}

	label.check {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-weight: 500;
	}

	.photo {
		min-width: 0;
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

	@media (max-width: 30rem) {
		.entry {
			flex-wrap: wrap;
		}

		.entry-actions {
			flex-direction: row;
			width: 100%;
			justify-content: flex-end;
		}
	}

	@media print {
		.history {
			display: none;
		}
	}
</style>
